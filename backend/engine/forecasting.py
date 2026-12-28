"""Strictly causal demand forecasting and scenario generation module.

Provides empirical Bayes shrinkage, joint wave inference, residual diagnostics,
and discrete scenario generation for receding-horizon linehaul scheduling.

Public entry points:
- predict(snapshot: dict, mode: str, *, include_scenarios=False, scenario_config=None) -> dict
- build_scenarios(snapshot: dict, mode: str, point_result: dict, scenario_config=None) -> list[dict]
- identify_critical_shifts(point_forecast, route_meta, scenarios=None, ...) -> list[dict]
- compute_gated_risk_surrogate_params(snapshot, mode, vehicle_type, ...) -> dict
- compute_joint_residual_diagnostics(snapshot, mode, route_to_center=None) -> dict
- reconstruct_forecast_inputs(history_rows, published_forecasts, active_slots_by_day, as_of) -> list[dict]
- fit_adaptive_fusion_weights(snapshot: dict) -> tuple[float, float]
- compute_mape_metrics(predictions, actuals) -> dict
"""

from __future__ import annotations

import itertools
import math
import random
from collections import defaultdict
from statistics import NormalDist, mean, median
from typing import Any

import numpy as np

VALID_MODES = ("raw", "fused", "shrunk")
VALID_SURGE_GUARD_MODES = ("off", "raw_d1", "soft_d1", "hedged_d1")
DEFAULT_COLD_START_DAYS = 3
DEFAULT_DECISION_MINUTE = 1080  # 18:00


def _clock_tuple(day: int, minute: int) -> tuple[int, int]:
    if not isinstance(day, int) or isinstance(day, bool):
        raise ValueError(f"Day must be an int, got {day!r}")
    if not isinstance(minute, int) or isinstance(minute, bool):
        raise ValueError(f"Minute must be an int, got {minute!r}")
    return (day, minute)


def _validate_as_of_and_target(snapshot: dict[str, Any]) -> tuple[tuple[int, int], int, int]:
    if "as_of" not in snapshot or not isinstance(snapshot["as_of"], dict):
        raise ValueError("snapshot must contain dict field 'as_of' with 'day' and 'minute'.")
    as_of = snapshot["as_of"]
    if "day" not in as_of or "minute" not in as_of:
        raise ValueError("snapshot['as_of'] must contain 'day' and 'minute'.")
    as_of_clock = _clock_tuple(as_of["day"], as_of["minute"])

    if "target_day" not in snapshot:
        raise ValueError("snapshot must contain 'target_day'.")
    target_day = snapshot["target_day"]
    if not isinstance(target_day, int) or isinstance(target_day, bool):
        raise ValueError(f"target_day must be an int, got {target_day!r}")

    lead = target_day - as_of_clock[0]
    if lead not in (1, 2):
        raise ValueError(
            f"Unsupported lead={lead} (target_day={target_day}, as_of.day={as_of_clock[0]}). "
            "Expected target_day in {as_of.day + 1, as_of.day + 2}."
        )
    return as_of_clock, target_day, lead


def _validate_active_slots(snapshot: dict[str, Any]) -> list[dict[str, Any]]:
    active_slots = snapshot.get("active_slots")
    if not active_slots or not isinstance(active_slots, list):
        raise ValueError("snapshot['active_slots'] must be a non-empty list.")
    seen: set[tuple[str, int]] = set()
    normalized: list[dict[str, Any]] = []
    for row in active_slots:
        route = str(row["route"])
        slot = int(row["slot"])
        ref = float(row["reference_cages"])
        if slot not in (1, 2):
            raise ValueError(f"Invalid slot {slot!r} for route {route}; expected 1 or 2.")
        if ref <= 0:
            raise ValueError(f"reference_cages must be positive for ({route}, {slot}), got {ref}.")
        key = (route, slot)
        if key in seen:
            raise ValueError(f"Duplicate active slot entry for ({route}, {slot}).")
        seen.add(key)
        entry: dict[str, Any] = {"route": route, "slot": slot, "reference_cages": ref}
        if "center" in row and row["center"] is not None:
            entry["center"] = str(row["center"])
        if "vehicle_type" in row and row["vehicle_type"] is not None:
            entry["vehicle_type"] = str(row["vehicle_type"])
        normalized.append(entry)
    return normalized


def _validate_published_forecasts(
    published_forecasts: list[dict[str, Any]],
    as_of_clock: tuple[int, int],
) -> dict[tuple[int, int, str, int], float]:
    """Validate strictly non-anticipative published forecast clock and index rows."""
    if not isinstance(published_forecasts, list):
        raise ValueError("snapshot['published_forecasts'] must be a list.")

    indexed: dict[tuple[int, int, str, int], float] = {}
    for row in published_forecasts:
        pub_day = row["published_day"]
        pub_min = row["published_minute"]
        pub_clock = _clock_tuple(pub_day, pub_min)
        if pub_clock > as_of_clock:
            raise ValueError(
                f"Future published forecast leakage detected: "
                f"published=({pub_day}, {pub_min}) > as_of={as_of_clock} "
                f"for target_day={row.get('target_day')}, lead={row.get('lead')}, "
                f"route={row.get('route')}, slot={row.get('slot')}."
            )

        t_day = int(row["target_day"])
        lead = int(row["lead"])
        if lead not in (1, 2):
            raise ValueError(f"Forecast lead must be 1 or 2, got {lead}.")
        expected_pub_day = t_day - lead
        if pub_day != expected_pub_day:
            raise ValueError(
                f"Inconsistent forecast publication day: published_day={pub_day} "
                f"!= target_day - lead ({t_day} - {lead} = {expected_pub_day})."
            )
        if expected_pub_day > as_of_clock[0]:
            raise ValueError(
                f"Future lead forecast leakage detected: target_day={t_day}, lead={lead} "
                f"cannot be available at as_of.day={as_of_clock[0]}."
            )

        route = str(row["route"])
        slot = int(row["slot"])
        cages = float(row["cages"])
        if not math.isfinite(cages) or cages < 0:
            raise ValueError(f"Forecast cages must be non-negative, got {cages}.")

        key = (t_day, lead, route, slot)
        if key in indexed:
            raise ValueError(f"Duplicate published forecast entry for {key}.")
        indexed[key] = cages
    return indexed


def _validate_revealed_history(
    revealed_history: list[dict[str, Any]],
    as_of_clock: tuple[int, int],
) -> list[dict[str, Any]]:
    """Validate strictly causal revealed history clock."""
    if revealed_history is None:
        return []
    if not isinstance(revealed_history, list):
        raise ValueError("snapshot['revealed_history'] must be a list.")

    seen_keys: set[tuple[int, str, int]] = set()
    validated: list[dict[str, Any]] = []
    for row in revealed_history:
        day = row["day"]
        rev_min = row["revealed_minute"]
        rev_clock = _clock_tuple(day, rev_min)
        if rev_clock > as_of_clock:
            raise ValueError(
                f"Future actual demand leakage detected: "
                f"revealed=({day}, {rev_min}) > as_of={as_of_clock} "
                f"for route={row.get('route')}, slot={row.get('slot')}."
            )

        route = str(row["route"])
        slot = int(row["slot"])
        key = (day, route, slot)
        if key in seen_keys:
            raise ValueError(f"Duplicate revealed_history row for {key}.")
        seen_keys.add(key)

        actual = float(row["actual_cages"])
        if not math.isfinite(actual) or actual < 0:
            raise ValueError(f"actual_cages must be non-negative for {key}, got {actual}.")

        f_inputs = row.get("forecast_inputs") or []
        if not isinstance(f_inputs, list):
            raise ValueError(f"forecast_inputs must be a list for {key}.")
        for fi in f_inputs:
            fi_clock = _clock_tuple(fi["as_of_day"], fi["as_of_minute"])
            if fi_clock > as_of_clock:
                raise ValueError(
                    f"Future forecast_inputs snapshot leakage detected: "
                    f"as_of=({fi['as_of_day']}, {fi['as_of_minute']}) > current as_of={as_of_clock}."
                )
            fi_lead = int(fi["lead"])
            if fi_lead not in (1, 2):
                raise ValueError(f"forecast_inputs lead must be 1 or 2, got {fi_lead}.")
            for field in ("issued_cages", "p", "raw_p", "m", "raw_m"):
                if field not in fi:
                    continue
                try:
                    value = float(fi[field])
                except (TypeError, ValueError, OverflowError) as exc:
                    raise ValueError(f"Invalid {field} for {key}, lead={fi_lead}.") from exc
                if not math.isfinite(value) or value < 0:
                    raise ValueError(f"Invalid {field} for {key}, lead={fi_lead}.")

        validated.append(row)
    return validated


def _compute_p_and_m_for_day(
    active_slots: list[dict[str, Any]],
    target_day: int,
    lead: int,
    indexed_forecasts: dict[tuple[int, int, str, int], float],
) -> tuple[dict[tuple[str, int], float], dict[tuple[str, int], float], float, list[int], dict[tuple[str, int], float]]:
    """Compute starting forecast p (exact float), median reference m, median ratio, used leads, and raw forecast."""
    raw_map: dict[tuple[str, int], float] = {}
    p_map: dict[tuple[str, int], float] = {}

    if lead == 2:
        used_leads = [2]
        for row in active_slots:
            key = (row["route"], row["slot"])
            k2 = (target_day, 2, key[0], key[1])
            if k2 not in indexed_forecasts:
                raise ValueError(f"Missing lead=2 published forecast for target_day={target_day}, slot={key}.")
            val2 = indexed_forecasts[k2]
            raw_map[key] = val2
            p_map[key] = val2
    else:
        has_all_lead2 = all(
            (target_day, 2, row["route"], row["slot"]) in indexed_forecasts
            for row in active_slots
        )
        has_any_lead2 = any(
            (target_day, 2, row["route"], row["slot"]) in indexed_forecasts
            for row in active_slots
        )
        if has_any_lead2 and not has_all_lead2:
            raise ValueError(
                f"Incomplete lead=2 published forecasts for target_day={target_day}; "
                "either all active slots or none must have lead=2 forecasts."
            )
        used_leads = [1, 2] if has_all_lead2 else [1]
        for row in active_slots:
            key = (row["route"], row["slot"])
            k1 = (target_day, 1, key[0], key[1])
            if k1 not in indexed_forecasts:
                raise ValueError(f"Missing lead=1 published forecast for target_day={target_day}, slot={key}.")
            val1 = indexed_forecasts[k1]
            raw_map[key] = val1
            if has_all_lead2:
                val2 = indexed_forecasts[(target_day, 2, key[0], key[1])]
                p_map[key] = 0.5 * (val1 + val2)
            else:
                p_map[key] = val1

    ratios = [p_map[(row["route"], row["slot"])] / row["reference_cages"] for row in active_slots]
    med_ratio = float(median(ratios))
    m_map = {
        (row["route"], row["slot"]): med_ratio * row["reference_cages"]
        for row in active_slots
    }
    return p_map, m_map, med_ratio, used_leads, raw_map


def _issued_by_lead(row: dict[str, Any]) -> dict[int, float]:
    """Original provider values. Legacy D-1 snapshots stored the two-lead average in p."""
    inputs = {int(fi["lead"]): fi for fi in row.get("forecast_inputs") or []}
    values = {}
    for lead, fi in inputs.items():
        field = "issued_cages" if "issued_cages" in fi else "raw_p" if "raw_p" in fi else "p"
        values[lead] = float(fi[field])
    if 1 in inputs and 2 in inputs and "issued_cages" not in inputs[1]:
        values[1] = max(0.0, 2.0 * values[1] - values[2])
    return values


def _check_paired_shift_sign_gate(
    revealed_history: list[dict[str, Any]],
    *,
    min_pairs: int = 60,
    min_same_sign_rate: float = 0.75,
) -> dict[str, Any]:
    """Strictly causal gate checking whether shift-1 and shift-2 errors share sign per route-day.

    Prevents paired Bayesian inference from misfiring on regimes with independent shift errors.
    """
    by_day_route_lead: dict[tuple[int, str, int], dict[int, float]] = defaultdict(dict)
    for row in revealed_history:
        q = float(row["actual_cages"])
        if q <= 0.0:
            continue
        day = int(row["day"])
        route = str(row["route"])
        slot = int(row["slot"])
        for lead, issued in _issued_by_lead(row).items():
            by_day_route_lead[(day, route, lead)][slot] = (issued - q) / q

    same_sign = 0
    nonzero_pairs = 0
    for slot_map in by_day_route_lead.values():
        if 1 in slot_map and 2 in slot_map:
            e1, e2 = slot_map[1], slot_map[2]
            if abs(e1) > 1e-9 and abs(e2) > 1e-9:
                nonzero_pairs += 1
                if (e1 > 0.0 and e2 > 0.0) or (e1 < 0.0 and e2 < 0.0):
                    same_sign += 1

    if nonzero_pairs < min_pairs:
        return {
            "passed": False,
            "same_sign_rate": None if nonzero_pairs == 0 else round(same_sign / nonzero_pairs, 4),
            "pairs": nonzero_pairs,
            "reason": "cold_start_insufficient_pairs",
        }
    rate = same_sign / nonzero_pairs
    return {
        "passed": rate >= min_same_sign_rate,
        "same_sign_rate": round(rate, 4),
        "pairs": nonzero_pairs,
        "reason": "corroborated_same_sign" if rate >= min_same_sign_rate else "independent_shift_errors_fallback",
    }


def _paired_d1_likelihood(q: np.ndarray, f: float, e: float, sign: int) -> np.ndarray:
    a = 1.0 + min(sign * 0.5, sign * 1.5) * e
    b = a + e
    lo = np.maximum(f - 0.5, a * q)
    hi = np.minimum(f + 0.5, b * q)
    return np.maximum(hi - lo, 0.0) / (e * q)


def _infer_paired_route(
    base: np.ndarray,
    forecasts: tuple[tuple[float, float], tuple[float, float]],
    e: float,
    width: float,
) -> list[tuple[np.ndarray, np.ndarray]] | None:
    """Joint Bayesian integer posterior for a two-shift route under shared within-lead error sign."""
    axis = np.linspace(-width, width, 31)
    grids: list[np.ndarray] = []
    priors: list[np.ndarray] = []
    likes: list[np.ndarray] = []
    for ref, pair in zip(base, forecasts):
        q = np.arange(max(1, math.floor(ref * (1.0 - 3.0 * width))), math.ceil(ref * (1.0 + 3.0 * width)) + 1)
        means = ref * (1.0 + axis[:, None])
        lo = np.maximum(q - 0.5, means * (1.0 - width))
        hi = np.minimum(q + 0.5, means * (1.0 + width))
        prior = np.maximum(hi - lo, 0.0) / (2.0 * width * means)
        grids.append(q)
        priors.append(prior)
        likes.append(
            np.array([
                _paired_d1_likelihood(q, pair[0], e, s) * _paired_d1_likelihood(q, pair[1], e, t)
                for s, t in itertools.product((-1, 1), repeat=2)
            ])
        )
    post = (priors[0].T @ priors[1]) * (likes[0].T @ likes[1])
    norm = float(post.sum())
    if norm < 1e-14:
        return None
    return [(q, p / norm) for q, p in zip(grids, (post.sum(axis=1), post.sum(axis=0)))]


def infer_paired_d1_posteriors(
    snapshot: dict[str, Any],
    *,
    min_same_sign_rate: float = 0.75,
    min_coverage_rate: float = 0.85,
) -> tuple[dict[tuple[str, int], tuple[np.ndarray, np.ndarray]], dict[str, Any]]:
    """Compute strictly causal paired shift-1/shift-2 integer posteriors at D-1 with sign-consistency gate."""
    as_of_clock, target_day, lead = _validate_as_of_and_target(snapshot)
    if lead != 1:
        return {}, {"enabled": True, "gate_passed": False, "reason": "not_lead_1", "inferred": 0}
    active_slots = _validate_active_slots(snapshot)
    indexed = _validate_published_forecasts(snapshot.get("published_forecasts", []), as_of_clock)
    revealed_history = _validate_revealed_history(snapshot.get("revealed_history", []), as_of_clock)

    gate = _check_paired_shift_sign_gate(revealed_history, min_same_sign_rate=min_same_sign_rate)
    if not gate["passed"]:
        return {}, {
            "enabled": True,
            "gate_passed": False,
            "same_sign_rate": gate["same_sign_rate"],
            "same_sign_pairs": gate["pairs"],
            "reason": gate["reason"],
            "inferred": 0,
        }

    groups: dict[str, list[tuple[tuple[str, int], float, tuple[float, float]]]] = defaultdict(list)
    ratios_list: list[np.ndarray] = []
    for row in active_slots:
        key = (row["route"], row["slot"])
        k1 = (target_day, 1, key[0], key[1])
        k2 = (target_day, 2, key[0], key[1])
        if k1 not in indexed or k2 not in indexed:
            return {}, {
                "enabled": True, "gate_passed": False,
                "same_sign_rate": gate["same_sign_rate"], "same_sign_pairs": gate["pairs"],
                "reason": "missing_dual_lead_forecasts", "inferred": 0,
            }
        ref = float(row["reference_cages"])
        pair = (indexed[k1], indexed[k2])
        groups[key[0]].append((key, ref, pair))
        ratios_list.append(np.array(pair, dtype=float) / ref)

    ratios = np.array(ratios_list, dtype=float)
    scale = float(np.median(ratios.mean(axis=1)))
    if scale <= 0.0:
        return {}, {
            "enabled": True, "gate_passed": False,
            "same_sign_rate": gate["same_sign_rate"], "same_sign_pairs": gate["pairs"],
            "reason": "non_positive_scale", "inferred": 0,
        }

    by_day: dict[int, list[float]] = defaultdict(list)
    errors: list[float] = []
    for row in revealed_history:
        q = float(row["actual_cages"])
        if q <= 0.0:
            continue
        by_day[int(row["day"])].append(q / float(row["reference_cages"]))
        # Day 2 has a D-1 publication only. Each available lead contributes once.
        errors.extend(abs(value / q - 1.0) for value in _issued_by_lead(row).values())

    levels = [float(np.mean(vals)) for vals in by_day.values() if len(vals) >= 60]
    close = [v for v in levels if abs(v / scale - 1.0) < 0.05]
    if close:
        scale = float(np.mean(close))

    if errors:
        e = float(np.mean(errors))
    else:
        e = float(np.sqrt(np.mean(((ratios[:, 0] - ratios[:, 1]) / scale) ** 2) / (2.0 * (1.0 + 1.0 / 12.0))))
    if not (0.02 <= e <= 0.32):
        return {}, {
            "enabled": True, "gate_passed": False,
            "same_sign_rate": gate["same_sign_rate"], "same_sign_pairs": gate["pairs"],
            "estimated_e": round(e, 6), "reason": "error_scale_out_of_bounds", "inferred": 0,
        }

    widths = [float(np.std(vals) / np.mean(vals) * math.sqrt(1.5)) for vals in by_day.values() if len(vals) >= 60]
    if not widths:
        return {}, {
            "enabled": True, "gate_passed": False,
            "same_sign_rate": gate["same_sign_rate"], "same_sign_pairs": gate["pairs"],
            "estimated_e": round(e, 6), "reason": "no_revealed_day_width", "inferred": 0,
        }
    width = float(np.clip(median(widths), 0.025, 0.065))

    posteriors: dict[tuple[str, int], tuple[np.ndarray, np.ndarray]] = {}
    for group in groups.values():
        if len(group) != 2:
            continue
        keys, refs, pairs = zip(*group)
        pair_result = _infer_paired_route(np.array(refs, dtype=float) * scale, pairs, e, width)
        if pair_result is not None:
            posteriors.update(zip(keys, pair_result))

    coverage = len(posteriors) / max(1, len(active_slots))
    if coverage < min_coverage_rate:
        return {}, {
            "enabled": True,
            "gate_passed": False,
            "same_sign_rate": gate["same_sign_rate"],
            "same_sign_pairs": gate["pairs"],
            "coverage_rate": round(coverage, 4),
            "estimated_e": round(e, 6),
            "estimated_width": round(width, 6),
            "scale": round(scale, 6),
            "reason": "low_likelihood_coverage_fallback",
            "inferred": 0,
        }

    return posteriors, {
        "enabled": True,
        "gate_passed": True,
        "same_sign_rate": gate["same_sign_rate"],
        "same_sign_pairs": gate["pairs"],
        "coverage_rate": round(coverage, 4),
        "reason": gate["reason"],
        "estimated_e": round(e, 6),
        "estimated_width": round(width, 6),
        "scale": round(scale, 6),
        "inferred": len(posteriors),
    }


def _evaluate_causal_debias(
    revealed_history: list[dict[str, Any]],
    lead: int,
    *,
    window_days: int | None = 5,
) -> dict[str, Any]:
    """Day-level first-difference noise-gated causal multiplicative bias estimator (V4.1).

    Uses ONLY pre-debias `raw_p` from revealed history (preventing feedback self-erasure) and
    evaluates persistence at the day level (preventing false triggers from within-day cross-route
    correlation under high-noise unbiased tiers such as 20%).
    """
    by_dl_ratios: dict[tuple[int, int], list[float]] = defaultdict(list)
    for row in revealed_history:
        q = float(row["actual_cages"])
        if q <= 0:
            continue
        day = int(row["day"])
        for fi in row.get("forecast_inputs") or []:
            fi_lead = int(fi["lead"])
            rp = float(fi.get("raw_p", fi["p"]))
            if rp > 0.0:
                by_dl_ratios[(day, fi_lead)].append(q / rp)

    day_log: dict[tuple[int, int], float] = {
        k: math.log(float(median(vals)))
        for k, vals in by_dl_ratios.items()
        if len(vals) >= 60 and median(vals) > 0.0
    }
    lead_days = sorted(d for (d, l_i) in day_log if l_i == lead)
    if not lead_days:
        return {"applied": False, "factor": 1.0, "raw_beta": 1.0, "samples": 0, "run_days": [], "reason": "insufficient_history"}

    # First-difference day-level noise floor (invariant to constant multiplicative bias)
    diffs: list[float] = []
    for l_i in (1, 2):
        l_days = sorted(d for (d, l_k) in day_log if l_k == l_i)
        for d_prev, d_next in zip(l_days, l_days[1:]):
            diffs.append(abs(day_log[(d_next, l_i)] - day_log[(d_prev, l_i)]))
    sigma_diff = (float(median(diffs)) / (math.sqrt(2.0) * 0.6745)) if len(diffs) >= 3 else 0.0

    win_days = lead_days[-window_days:] if window_days is not None else lead_days
    last_y = day_log[(win_days[-1], lead)]
    last_ratio = math.exp(last_y)
    if abs(last_ratio - 1.0) <= 0.05:
        return {
            "applied": False, "factor": round(last_ratio, 6), "raw_beta": round(last_ratio, 6),
            "samples": len(by_dl_ratios[(win_days[-1], lead)]), "run_days": [],
            "sigma_diff": round(sigma_diff, 6), "reason": "latest_day_unbiased",
        }

    sgn = 1.0 if last_y > 0.0 else -1.0
    # Trailing consecutive same-sign run inside the window -> 1-day stop/switch on regime change
    run_days_rev: list[int] = []
    for d in reversed(win_days):
        if day_log[(d, lead)] * sgn > 0.045:
            run_days_rev.append(d)
        else:
            break
    run_days = list(reversed(run_days_rev))
    obs = [day_log[(d, lead)] for d in run_days]
    other_lead = 3 - lead
    other_obs = [day_log[(d, other_lead)] for d in run_days if (d, other_lead) in day_log]

    run_ratios = [r for d in run_days for r in by_dl_ratios[(d, lead)]]
    beta_hat = float(median(run_ratios))

    if len(run_days) == 1:
        # Cold-start or first day after regime flip: fire immediately only on unmistakable >14% shift
        corroborated = (not other_obs) or (other_obs[-1] * sgn > 0.10)
        triggered = (abs(last_ratio - 1.0) > 0.14) and corroborated
        se_day = sigma_diff
        reason = "cold_start_extreme_shift" if triggered else "single_day_below_extreme_gate"
    else:
        if other_obs and sum(1 for x in other_obs if x * sgn > 0.045) < math.ceil(0.75 * len(other_obs)):
            triggered = False
            se_day = sigma_diff / math.sqrt(max(1, len(obs)))
            reason = "cross_lead_disagreement"
        else:
            all_obs = obs + other_obs
            mu = float(mean(all_obs))
            sd_win = math.sqrt(sum((x - mu) ** 2 for x in all_obs) / max(1, len(all_obs) - 1))
            sigma_day = max(sd_win, sigma_diff, 0.01)
            se_day = sigma_day / math.sqrt(len(all_obs))
            triggered = (abs(math.exp(mu) - 1.0) > 0.08) and (abs(mu) > 3.2 * se_day)
            reason = "persistent_day_level_bias" if triggered else "within_day_level_noise_gate"

    beta_clamped = min(2.0, max(0.5, beta_hat)) if triggered else beta_hat
    return {
        "applied": triggered,
        "factor": round(beta_clamped, 6),
        "raw_beta": round(beta_hat, 6),
        "samples": len(run_ratios),
        "run_days": run_days,
        "window_days": window_days,
        "sigma_diff": round(sigma_diff, 6),
        "se_day": round(se_day, 6),
        "reason": reason,
    }


def _extract_matched_history(
    revealed_history: list[dict[str, Any]],
    lead: int,
    *,
    use_raw: bool = False,
) -> tuple[list[tuple[int, str, int, float, float, float]], int]:
    """Return matched (day, route, slot, actual_q, p, m) tuples with actual_q > 0 and unique valid days.

    When `use_raw=True`, reads pre-debias `raw_p`/`raw_m` (falling back to `p`/`m` for legacy inputs)
    so causal bias estimation never confuses already-debiased predictions with raw forecast bias.
    """
    matched: list[tuple[int, str, int, float, float, float]] = []
    valid_days: set[int] = set()
    for row in revealed_history:
        q = float(row["actual_cages"])
        if q <= 0:
            continue
        fi_match = None
        for fi in row.get("forecast_inputs") or []:
            if int(fi["lead"]) == lead:
                fi_match = fi
                break
        if fi_match is None:
            continue
        p_val = float(fi_match.get("raw_p", fi_match["p"])) if use_raw else float(fi_match["p"])
        m_val = float(fi_match.get("raw_m", fi_match["m"])) if use_raw else float(fi_match["m"])
        day = int(row["day"])
        matched.append((day, str(row["route"]), int(row["slot"]), q, p_val, m_val))
        valid_days.add(day)
    return matched, len(valid_days)


def _trimmed_mean_sq(vals: list[float], trim: float = 0.05) -> float:
    """Winsorized/trimmed mean of squared values for outlier-resistant variance estimation."""
    if not vals:
        return 0.0
    sq = sorted(v * v for v in vals)
    n = len(sq)
    k = int(n * trim)
    sub = sq[k : n - k] if (n - 2 * k) >= 1 else sq
    return float(mean(sub))


def _estimate_cold_start_eb_params(
    active_slots: list[dict[str, Any]],
    target_day: int,
    lead: int,
    p_map: dict[tuple[str, int], float],
    m_map: dict[tuple[str, int], float],
    indexed_forecasts: dict[tuple[int, int, str, int], float],
    revealed_history: list[dict[str, Any]],
    matched: list[tuple[int, str, int, float, float, float]],
    historical_days: int,
    cold_start_days: int = DEFAULT_COLD_START_DAYS,
) -> dict[str, Any]:
    """Strictly causal cross-sectional Empirical Bayes cold-start shrinkage & posterior sigma.

    Uses ONLY:
    1) Revealed historical actuals (`actual_cages`, `reference_cages`) in `revealed_history`
       to estimate idiosyncratic signal variance `tau2_true` around each day's median ratio.
    2) Published forecasts for `target_day` visible at `as_of`:
       - When paired `(lead=1, lead=2)` forecasts are available (`lead == 1`), estimates
         unbiased observation noise variance `tau2_obs = trimmed_ms((f1 - f2) / m) / 4`,
         canceling unknown actual demand `q` completely without any error-tier label.
       - Otherwise (`lead == 2` or unpaired `lead == 1`), uses the positive-part James-Stein
         identity `tau2_obs = max(0, trimmed_ms((p - m) / m) - tau2_true)`.
    3) Smoothly blends with matched OLS weight when `1 <= historical_days < cold_start_days`.
    """
    # 1. Estimate idiosyncratic signal variance tau2_true from revealed actual days
    by_hist_day: dict[int, list[tuple[float, float]]] = defaultdict(list)
    for row in revealed_history:
        q = float(row["actual_cages"])
        ref = float(row.get("reference_cages") or 0.0)
        if q > 0.0 and ref > 0.0:
            by_hist_day[int(row["day"])].append((q, ref))

    signal_devs: list[float] = []
    for _d, pairs in sorted(by_hist_day.items()):
        if len(pairs) < 4:
            continue
        day_med = float(median(q / ref for q, ref in pairs))
        if day_med <= 1e-12:
            continue
        for q, ref in pairs:
            signal_devs.append(q / (day_med * ref) - 1.0)

    if len(signal_devs) < 4:
        return {
            "applied": False,
            "method": "insufficient_revealed_actuals",
            "weight": 1.0,
            "tau2_true": None,
            "tau2_obs": None,
            "post_sigma": None,
        }

    tau2_true = _trimmed_mean_sq(signal_devs, trim=0.0)

    # 2. Estimate forecast noise variance tau2_obs strictly from visible target-day forecasts
    has_paired = (
        lead == 1
        and all(
            (target_day, 1, row["route"], row["slot"]) in indexed_forecasts
            and (target_day, 2, row["route"], row["slot"]) in indexed_forecasts
            for row in active_slots
        )
    )
    if has_paired:
        diffs: list[float] = []
        for row in active_slots:
            key = (row["route"], row["slot"])
            mv = m_map[key]
            if mv <= 1e-12:
                continue
            v1 = indexed_forecasts[(target_day, 1, key[0], key[1])]
            v2 = indexed_forecasts[(target_day, 2, key[0], key[1])]
            diffs.append((v1 - v2) / mv)
        if len(diffs) < 4:
            return {
                "applied": False,
                "method": "insufficient_paired_slots",
                "weight": 1.0,
                "tau2_true": tau2_true,
                "tau2_obs": None,
                "post_sigma": None,
            }
        # E[((v1 - v2)/m)^2] = 2 * sigma_single^2; fused p = 0.5*(v1+v2) has var = sigma_single^2 / 2 = diff_ms / 4
        tau2_obs = _trimmed_mean_sq(diffs, trim=0.05) / 4.0
        method = "paired_lead_diff_eb"
    else:
        rel_devs: list[float] = []
        for row in active_slots:
            key = (row["route"], row["slot"])
            mv = m_map[key]
            if mv <= 1e-12:
                continue
            rel_devs.append((p_map[key] - mv) / mv)
        if len(rel_devs) < 4:
            return {
                "applied": False,
                "method": "insufficient_target_slots",
                "weight": 1.0,
                "tau2_true": tau2_true,
                "tau2_obs": None,
                "post_sigma": None,
            }
        v_total = _trimmed_mean_sq(rel_devs, trim=0.05)
        tau2_obs = max(0.0, v_total - tau2_true)
        method = "james_stein_total_var_eb"

    denom = tau2_true + tau2_obs
    w_eb = 1.0 if denom <= 1e-15 else float(min(1.0, max(0.0, tau2_true / denom)))

    # 3. Smoothly incorporate partial matched history when 1 <= historical_days < cold_start_days
    w_final = w_eb
    if 0 < historical_days < cold_start_days and len(matched) >= 20:
        w_ols = _fit_shrink_weight(matched, historical_days, cold_start_days=1)
        alpha = float(historical_days) / float(cold_start_days)
        w_final = float(min(1.0, max(0.0, alpha * w_ols + (1.0 - alpha) * w_eb)))
        method = f"{method}_blended_{historical_days}d"

    post_var = max(0.0, ((1.0 - w_final) ** 2) * tau2_true + (w_final ** 2) * tau2_obs)
    return {
        "applied": True,
        "method": method,
        "weight": w_final,
        "tau2_true": tau2_true,
        "tau2_obs": tau2_obs,
        "post_sigma": math.sqrt(post_var),
    }


def _fit_shrink_weight(
    matched: list[tuple[int, str, int, float, float, float]],
    historical_days: int,
    cold_start_days: int = DEFAULT_COLD_START_DAYS,
) -> float:
    """Fit global shrinkage weight w in [0, 1] minimizing sum(((m + w*(p - m) - q)/q)^2)."""
    if historical_days < cold_start_days:
        return 1.0
    num = 0.0
    den = 0.0
    for _day, _route, _slot, q, p, m in matched:
        a = (m - q) / q
        b = (p - m) / q
        num += a * b
        den += b * b
    if den <= 1e-15:
        return 1.0
    w = -num / den
    return float(min(1.0, max(0.0, w)))


def reconstruct_forecast_inputs(
    history_rows: list[dict[str, Any]],
    published_forecasts: list[dict[str, Any]],
    active_slots_by_day: dict[int, list[dict[str, Any]]],
    as_of: dict[str, int],
    decision_minute: int = DEFAULT_DECISION_MINUTE,
) -> list[dict[str, Any]]:
    """Standalone legacy-compatibility helper to reconstruct historical `forecast_inputs`.

    Replays each historical decision clock `(d - lead, decision_minute)` using the exact
    same active slots and published forecasts visible at that historical moment so the
    resulting `(p, m)` values are identical to live saved snapshots.
    """
    as_of_clock = _clock_tuple(as_of["day"], as_of["minute"])
    indexed = _validate_published_forecasts(published_forecasts, as_of_clock)
    validated_hist = _validate_revealed_history(history_rows, as_of_clock)

    pm_cache: dict[tuple[int, int], tuple[dict[tuple[str, int], float], dict[tuple[str, int], float]]] = {}
    reconstructed: list[dict[str, Any]] = []

    for row in validated_hist:
        day = int(row["day"])
        key = (str(row["route"]), int(row["slot"]))
        existing_inputs = list(row.get("forecast_inputs") or [])
        existing_leads = {int(fi["lead"]) for fi in existing_inputs}

        day_slots = active_slots_by_day.get(day)
        new_inputs = list(existing_inputs)

        if day_slots:
            for lead in (2, 1):
                if lead in existing_leads:
                    continue
                hist_as_of_day = day - lead
                if (hist_as_of_day, decision_minute) > as_of_clock:
                    continue
                cache_key = (day, lead)
                if cache_key not in pm_cache:
                    # Only construct if all required forecasts for that day & lead exist
                    try:
                        p_map, m_map, _, _, _ = _compute_p_and_m_for_day(
                            day_slots, day, lead, indexed
                        )
                        pm_cache[cache_key] = (p_map, m_map)
                    except ValueError:
                        continue
                p_map, m_map = pm_cache[cache_key]
                if key in p_map:
                    new_inputs.append(
                        {
                            "lead": lead,
                            "as_of_day": hist_as_of_day,
                            "as_of_minute": decision_minute,
                            "issued_cages": indexed[day, lead, *key],
                            "p": p_map[key],
                            "m": m_map[key],
                        }
                    )

        copied = dict(row)
        copied["forecast_inputs"] = new_inputs
        reconstructed.append(copied)
    return reconstructed


def fit_adaptive_fusion_weights(
    snapshot: dict[str, Any],
    cold_start_days: int = DEFAULT_COLD_START_DAYS,
) -> tuple[float, float]:
    """Optional diagnostic/comparison helper: fit non-negative weights (w1, w2) with w1+w2=1
    for lead=1 and lead=2 forecasts using strictly revealed paired historical residuals.

    Falls back to (0.5, 0.5) during cold start (< cold_start_days) or degenerate denominator.
    """
    as_of_clock, _target_day, _lead = _validate_as_of_and_target(snapshot)
    indexed = _validate_published_forecasts(snapshot.get("published_forecasts", []), as_of_clock)
    hist = _validate_revealed_history(snapshot.get("revealed_history", []), as_of_clock)

    paired: list[tuple[int, float, float, float]] = []
    days_seen: set[int] = set()
    for row in hist:
        q = float(row["actual_cages"])
        if q <= 0:
            continue
        day = int(row["day"])
        route = str(row["route"])
        slot = int(row["slot"])
        k1 = (day, 1, route, slot)
        k2 = (day, 2, route, slot)
        if k1 in indexed and k2 in indexed:
            paired.append((day, q, indexed[k1], indexed[k2]))
            days_seen.add(day)

    if len(days_seen) < cold_start_days:
        return (0.5, 0.5)

    # Minimize sum(((w1*f1 + (1-w1)*f2 - q)/q)^2) = sum(((f2 - q)/q + w1*(f1 - f2)/q)^2)
    num = 0.0
    den = 0.0
    for _day, q, f1, f2 in paired:
        a = (f2 - q) / q
        b = (f1 - f2) / q
        num += a * b
        den += b * b
    if den <= 1e-15:
        return (0.5, 0.5)
    w1 = float(min(1.0, max(0.0, -num / den)))
    return (w1, 1.0 - w1)


def _infer_center(route: str, route_to_center: dict[str, str] | None = None) -> str:
    """Resolve center ID for a route using explicit mapping or R<cc><rr> naming convention."""
    if route_to_center and route in route_to_center:
        return str(route_to_center[route])
    if len(route) >= 3 and route[0] in ("R", "r") and route[1:3].isdigit():
        return f"C{route[1:3]}"
    return "ALL"


def _compute_causal_historical_residuals(
    revealed_history: list[dict[str, Any]],
    lead: int,
    mode: str,
    indexed_forecasts: dict[tuple[int, int, str, int], float],
    cold_start_days: int = DEFAULT_COLD_START_DAYS,
    *,
    use_published_cages: bool = False,
) -> dict[tuple[int, str], dict[int, float]]:
    """Build route-day residual blocks {(day, route): {slot: (actual - pred) / max(1, pred)}}.

    Uses strictly causal out-of-sample predictions for each historical day so the
    empirical residual pool reflects genuine live forecast error (zero lookahead bias).
    """
    # Group matched history rows by day for O(N) expanding-window causal residual calculation
    rows_by_day: dict[int, list[dict[str, Any]]] = defaultdict(list)
    for row in revealed_history:
        rows_by_day[int(row["day"])].append(row)

    sorted_days = sorted(rows_by_day.keys())
    blocks: dict[tuple[int, str], dict[int, float]] = defaultdict(dict)

    # Maintain per-day sufficient statistics (num_d, den_d) for O(1) prefix lookup
    day_stats: dict[int, tuple[float, float]] = {}

    for hist_day in sorted_days:
        cutoff_day = hist_day - lead
        if mode == "shrunk":
            past_days_list = [d for d in day_stats if d <= cutoff_day]
            if len(past_days_list) < cold_start_days:
                w_hist = 1.0
            else:
                tot_num = sum(day_stats[d][0] for d in past_days_list)
                tot_den = sum(day_stats[d][1] for d in past_days_list)
                w_hist = 1.0 if tot_den <= 1e-15 else float(min(1.0, max(0.0, -tot_num / tot_den)))
        else:
            w_hist = 1.0

        day_num = 0.0
        day_den = 0.0
        day_has_valid = False

        for row in rows_by_day[hist_day]:
            route = str(row["route"])
            slot = int(row["slot"])
            q = float(row["actual_cages"])

            fi_match = None
            for fi in row.get("forecast_inputs") or []:
                if int(fi["lead"]) == lead:
                    fi_match = fi
                    break

            pred_val: float | None = None
            if use_published_cages and fi_match is not None and fi_match.get("published_cages") is not None:
                pred_val = float(fi_match["published_cages"])
            elif mode == "raw":
                k_raw = (hist_day, lead, route, slot)
                if k_raw in indexed_forecasts:
                    pred_val = indexed_forecasts[k_raw]
                elif fi_match is not None and lead == 2:
                    pred_val = float(fi_match["p"])
            elif mode == "fused":
                if fi_match is not None:
                    pred_val = float(fi_match["p"])
            elif mode == "shrunk":
                if fi_match is not None:
                    p_h = float(fi_match["p"])
                    m_h = float(fi_match["m"])
                    pred_val = m_h + w_hist * (p_h - m_h)

            if pred_val is not None:
                pred_int = max(0, int(round(pred_val)))
                scaled_res = (q - pred_int) / max(1.0, float(pred_int))
                blocks[(hist_day, route)][slot] = scaled_res

            if q > 0 and fi_match is not None:
                p_h = float(fi_match["p"])
                m_h = float(fi_match["m"])
                a = (m_h - q) / q
                b = (p_h - m_h) / q
                day_num += a * b
                day_den += b * b
                day_has_valid = True

        if day_has_valid:
            day_stats[hist_day] = (day_num, day_den)

    return blocks


def _pearson_corr(xs: list[float], ys: list[float]) -> float:
    if len(xs) < 2 or len(xs) != len(ys):
        return float("nan")
    mx, my = mean(xs), mean(ys)
    cov = sum((a - mx) * (b - my) for a, b in zip(xs, ys))
    vx = sum((a - mx) ** 2 for a in xs)
    vy = sum((b - my) ** 2 for b in ys)
    if vx <= 1e-15 or vy <= 1e-15:
        return float("nan")
    return float(cov / math.sqrt(vx * vy))


def _quantile_sorted(vals: list[float], q: float) -> float:
    """Linear-interpolated empirical quantile on a non-empty sorted list."""
    if not vals:
        return 0.0
    if len(vals) == 1:
        return vals[0]
    pos = q * (len(vals) - 1)
    lo = int(math.floor(pos))
    hi = int(math.ceil(pos))
    if lo == hi:
        return vals[lo]
    frac = pos - lo
    return vals[lo] * (1.0 - frac) + vals[hi] * frac


def _build_joint_center_slot_scenarios(
    point_rows: list[dict[str, Any]],
    blocks: dict[tuple[int, str], dict[int, float]],
    active_slots_raw: list[dict[str, Any]],
    cfg: dict[str, Any],
    cold_start_days: int,
    prior_mape: float,
) -> list[dict[str, Any]]:
    """Build compact empirical joint residual scenarios preserving BOTH:
    1) Within-route Shift 1 / Shift 2 co-movement, AND
    2) Within-center, same-slot cross-route empirical joint residual structure.

    For each center `c`, historical revealed days `d` are ranked by center `c`'s
    day-level mean scaled residual, and `n_scenarios` stratified empirical historical
    days are selected (at midpoint quantiles `0.5/K, 1.5/K, ..., (K-0.5)/K` by default,
    or custom `quantiles` / `weights`). Drawing the entire empirical `(d, c)` block
    simultaneously preserves both Shift 1/2 correlation and cross-route co-movement
    within `(center, slot)` without artificially flattening cross-route dispersion.
    """
    route_to_center: dict[str, str] = dict(cfg.get("route_to_center") or {})
    route_to_vt: dict[str, str] = dict(cfg.get("route_to_vehicle_type") or {})
    for row in active_slots_raw:
        r = str(row["route"])
        if "center" in row and row["center"]:
            route_to_center.setdefault(r, str(row["center"]))
        if "vehicle_type" in row and row["vehicle_type"]:
            route_to_vt.setdefault(r, str(row["vehicle_type"]))

    weights_cfg = cfg.get("weights")
    quantiles_cfg = cfg.get("quantiles")
    if weights_cfg is not None:
        weights = tuple(float(w) for w in weights_cfg)
        n_scenarios = len(weights)
    else:
        n_scenarios = int(cfg.get("n_scenarios", 5))
        if n_scenarios < 1:
            raise ValueError(f"n_scenarios must be >= 1, got {n_scenarios}.")
        weights = tuple(1.0 / n_scenarios for _ in range(n_scenarios))

    if abs(sum(weights) - 1.0) > 1e-9 or any(w <= 0 for w in weights):
        raise ValueError(f"joint_center_slot weights must be positive and sum to 1, got {weights}.")

    if quantiles_cfg is not None:
        quantiles = tuple(float(q) for q in quantiles_cfg)
        if len(quantiles) != n_scenarios:
            raise ValueError("quantiles length must match n_scenarios / weights length.")
    else:
        # Midpoint of each cumulative weight interval -> unbiased empirical stratification
        cum = 0.0
        q_list: list[float] = []
        for w in weights:
            q_list.append(cum + 0.5 * w)
            cum += w
        quantiles = tuple(q_list)

    center_stratified = bool(cfg.get("center_stratified", True))

    # Group target routes by center
    target_routes_by_center: dict[str, list[str]] = defaultdict(list)
    seen_r: set[str] = set()
    for row in point_rows:
        r = str(row["route"])
        if r not in seen_r:
            seen_r.add(r)
            c = _infer_center(r, route_to_center)
            target_routes_by_center[c].append(r)
    for c in target_routes_by_center:
        target_routes_by_center[c].sort()

    # Group revealed historical blocks by (center, day) -> {route: {slot: residual}}
    hist_by_center_day: dict[str, dict[int, dict[str, dict[int, float]]]] = defaultdict(
        lambda: defaultdict(dict)
    )
    all_hist_days: set[int] = set()
    for (h_day, h_route), slot_res in blocks.items():
        if not slot_res:
            continue
        c = _infer_center(h_route, route_to_center)
        hist_by_center_day[c][h_day][h_route] = dict(slot_res)
        all_hist_days.add(h_day)

    # Global fallback day ranking (used when center_stratified=False or center has sparse history)
    global_day_blocks: dict[int, dict[str, dict[int, float]]] = defaultdict(dict)
    for (h_day, h_route), slot_res in blocks.items():
        if slot_res:
            global_day_blocks[h_day][h_route] = dict(slot_res)

    def _day_score(route_map: dict[str, dict[int, float]]) -> float:
        vals = [v for sm in route_map.values() for v in sm.values()]
        return float(mean(vals)) if vals else 0.0

    global_sorted_days = sorted(
        global_day_blocks.keys(), key=lambda d: (_day_score(global_day_blocks[d]), d)
    )

    def _map_day_block_to_target_routes(
        target_routes: list[str],
        day_route_map: dict[str, dict[int, float]],
    ) -> dict[str, dict[int, float]]:
        """Map one historical day's empirical center residual vector onto target routes.

        - Exact-matching routes keep their exact historical (slot 1, slot 2) residual pair.
        - Opposite-parity routes (active on target_day but inactive on hist_day) are deterministically
          paired with unused historical routes of the same center (and same vehicle_type if known),
          preserving both within-route Shift 1/2 correlation and cross-route empirical spread.
        """
        mapped: dict[str, dict[int, float]] = {}
        unused_hist = [r for r in sorted(day_route_map.keys()) if r not in set(target_routes)]
        all_day_vals = [v for sm in day_route_map.values() for v in sm.values()]
        day_mean = float(mean(all_day_vals)) if all_day_vals else 0.0
        slot_means = {}
        for s in (1, 2):
            sv = [sm[s] for sm in day_route_map.values() if s in sm]
            slot_means[s] = float(mean(sv)) if sv else day_mean

        used_sub: set[str] = set()
        for tr in target_routes:
            if tr in day_route_map:
                mapped[tr] = dict(day_route_map[tr])
                continue
            tr_vt = route_to_vt.get(tr)
            chosen: str | None = None
            # Prefer unused route of same vehicle type
            for cand in unused_hist:
                if cand in used_sub:
                    continue
                if tr_vt is None or route_to_vt.get(cand) == tr_vt:
                    chosen = cand
                    break
            if chosen is None:
                for cand in unused_hist:
                    if cand not in used_sub:
                        chosen = cand
                        break
            if chosen is not None:
                used_sub.add(chosen)
                mapped[tr] = dict(day_route_map[chosen])
            else:
                mapped[tr] = {1: slot_means[1], 2: slot_means[2]}
        return mapped

    # Cold-start check: need at least `cold_start_days` revealed historical days
    if len(all_hist_days) < cold_start_days:
        eb_post_sigma = cfg.get("cold_start_post_sigma")
        if eb_post_sigma is not None and float(eb_post_sigma) > 0.0:
            sigma = float(eb_post_sigma)
            norm = NormalDist(0.0, sigma)
            shifts = [
                max(-0.5, min(0.8, norm.inv_cdf(min(0.995, max(0.005, q_pos)))))
                for q_pos in quantiles
            ]
        elif n_scenarios == 1:
            shifts = [0.0]
        else:
            # Deterministic centered grid spanning [-1.3*prior_mape, +1.3*prior_mape]
            # preserving Shift 1 == Shift 2 co-movement and center-wide correlation
            shifts = [
                (-1.3 + 2.6 * (idx / (n_scenarios - 1))) * prior_mape
                for idx in range(n_scenarios)
            ]
        scenarios: list[dict[str, Any]] = []
        for idx, (sh, w) in enumerate(zip(shifts, weights)):
            demand = [
                {
                    "route": row["route"],
                    "slot": row["slot"],
                    "cages": max(0, int(round(row["cages"] * (1.0 + sh)))),
                }
                for row in point_rows
            ]
            scenarios.append(
                {
                    "scenario_id": f"joint_{idx + 1:02d}",
                    "weight": float(w),
                    "demand": demand,
                    "source_days": {},
                }
            )
        return scenarios

    # Select stratified empirical historical days per center (or globally)
    selected_maps_per_scenario: list[dict[str, dict[int, float]]] = [{} for _ in range(n_scenarios)]
    selected_days_per_scenario: list[dict[str, int]] = [{} for _ in range(n_scenarios)]

    for center, t_routes in sorted(target_routes_by_center.items()):
        c_days_dict = hist_by_center_day.get(center, {})
        if center_stratified and len(c_days_dict) >= cold_start_days:
            ranked_days = sorted(c_days_dict.keys(), key=lambda d: (_day_score(c_days_dict[d]), d))
            source_pool = c_days_dict
        else:
            ranked_days = global_sorted_days
            source_pool = global_day_blocks

        m = len(ranked_days)
        for s_idx, q_pos in enumerate(quantiles):
            pick_i = min(m - 1, max(0, int(round(q_pos * (m - 1)))))
            h_day = ranked_days[pick_i]
            day_map = source_pool[h_day]
            # If falling back to global pool, filter to center if present else use full day map
            c_sub = {r: v for r, v in day_map.items() if _infer_center(r, route_to_center) == center}
            mapped = _map_day_block_to_target_routes(t_routes, c_sub if c_sub else day_map)
            selected_maps_per_scenario[s_idx].update(mapped)
            selected_days_per_scenario[s_idx][center] = int(h_day)

    scenarios = []
    for s_idx, w in enumerate(weights):
        res_map = selected_maps_per_scenario[s_idx]
        demand = []
        for row in point_rows:
            r = row["route"]
            sl = row["slot"]
            r_slots = res_map.get(r, {})
            if sl in r_slots:
                delta = r_slots[sl]
            elif r_slots:
                delta = float(mean(r_slots.values()))
            else:
                delta = 0.0
            demand.append(
                {
                    "route": r,
                    "slot": sl,
                    "cages": max(0, int(round(row["cages"] * (1.0 + delta)))),
                }
            )
        scenarios.append(
            {
                "scenario_id": f"joint_{s_idx + 1:02d}",
                "weight": float(w),
                "demand": demand,
                "source_days": selected_days_per_scenario[s_idx],
            }
        )
    return scenarios


def build_scenarios(
    snapshot: dict[str, Any],
    mode: str,
    point_result: dict[str, Any],
    scenario_config: dict[str, Any] | None = None,
) -> list[dict[str, Any]]:
    """Build G2 representative error scenarios strictly from revealed history.

    Supported strategies in `scenario_config`:
    - strategy="three_tier" (default G2 handover):
        Three weighted scenarios ("low", "mid", "high") with weights (0.25, 0.50, 0.25)
        preserving empirical route-day slot-1/slot-2 co-movement.
    - strategy="block_independent":
        Reproducible cross-route independent / within-route-day correlated block sampling
        (capturing multi-stop risk pooling) plus an explicit network/center-wide
        correlated underestimation stress scenario ("stress_high").
    - strategy="joint_center_slot" (G3 joint residual scenarios):
        Compact stratified historical-day empirical blocks per center preserving BOTH
        within-route Shift 1/2 correlation AND within-center same-slot cross-route
        joint residual structure strictly from revealed history prior to `as_of`.
    """
    cfg = dict(scenario_config or {})
    strategy = cfg.get("strategy", "three_tier")
    cold_start_days = int(cfg.get("cold_start_days", DEFAULT_COLD_START_DAYS))
    prior_mape = float(cfg.get("prior_mape", 0.10))
    use_cold_start_eb = bool(cfg.get("cold_start_eb", False))

    as_of_clock, target_day, lead = _validate_as_of_and_target(snapshot)
    indexed = _validate_published_forecasts(snapshot.get("published_forecasts", []), as_of_clock)
    hist = _validate_revealed_history(snapshot.get("revealed_history", []), as_of_clock)

    if use_cold_start_eb and "cold_start_post_sigma" not in cfg:
        eb_meta = (point_result.get("metadata") or {}).get("cold_start_eb")
        if eb_meta and eb_meta.get("applied") and eb_meta.get("post_sigma") is not None:
            cfg["cold_start_post_sigma"] = float(eb_meta["post_sigma"])
        else:
            active_slots = _validate_active_slots(snapshot)
            p_map, m_map, _, _, _ = _compute_p_and_m_for_day(active_slots, target_day, lead, indexed)
            matched, h_days = _extract_matched_history(hist, lead)
            eb_est = _estimate_cold_start_eb_params(
                active_slots, target_day, lead, p_map, m_map, indexed, hist, matched, h_days, cold_start_days
            )
            if eb_est["applied"]:
                if mode == "shrunk" and eb_est["post_sigma"] is not None:
                    cfg["cold_start_post_sigma"] = float(eb_est["post_sigma"])
                elif eb_est["tau2_obs"] is not None:
                    cfg["cold_start_post_sigma"] = math.sqrt(max(0.0, float(eb_est["tau2_obs"])))

    blocks = _compute_causal_historical_residuals(
        hist, lead, mode, indexed, cold_start_days=cold_start_days,
        use_published_cages=bool(cfg.get("use_published_cages", False)),
    )
    valid_block_days = {day for (day, _route) in blocks.keys()}
    point_rows = point_result["point_forecast"]

    if strategy == "three_tier":
        weights = tuple(cfg.get("weights", (0.25, 0.50, 0.25)))
        if len(weights) != 3 or abs(sum(weights) - 1.0) > 1e-9 or any(w <= 0 for w in weights):
            raise ValueError(f"three_tier weights must be 3 positive numbers summing to 1, got {weights}.")

        if len(valid_block_days) < cold_start_days or len(blocks) < 6:
            eb_post_sigma = cfg.get("cold_start_post_sigma")
            if eb_post_sigma is not None and float(eb_post_sigma) > 0.0:
                spread = 1.28155 * float(eb_post_sigma)
            else:
                # Cold-start symmetric dispersion calibrated from prior_mape
                spread = 1.25 * prior_mape
            deltas = {
                "low": {1: -spread, 2: -spread},
                "mid": {1: 0.0, 2: 0.0},
                "high": {1: +spread, 2: +spread},
            }
        else:
            # Sort route-day blocks by their route-day average scaled residual so
            # slot 1 and slot 2 retain their true joint empirical pattern in each stratum.
            ranked = sorted(
                blocks.values(),
                key=lambda b: mean(b.values()),
            )
            n = len(ranked)
            cut1 = max(1, int(round(weights[0] * n)))
            cut2 = max(cut1 + 1, min(n - 1, int(round((weights[0] + weights[1]) * n))))
            strata = {
                "low": ranked[:cut1],
                "mid": ranked[cut1:cut2],
                "high": ranked[cut2:],
            }
            deltas = {}
            for name, grp in strata.items():
                slot_deltas: dict[int, float] = {}
                all_vals = [v for b in grp for v in b.values()]
                fallback = float(mean(all_vals)) if all_vals else 0.0
                for s in (1, 2):
                    s_vals = [b[s] for b in grp if s in b]
                    slot_deltas[s] = float(mean(s_vals)) if s_vals else fallback
                deltas[name] = slot_deltas

        scenarios: list[dict[str, Any]] = []
        for (sid, w) in zip(("low", "mid", "high"), weights):
            demand = [
                {
                    "route": row["route"],
                    "slot": row["slot"],
                    "cages": max(0, int(round(row["cages"] * (1.0 + deltas[sid][row["slot"]])))),
                }
                for row in point_rows
            ]
            scenarios.append({"scenario_id": sid, "weight": float(w), "demand": demand})
        return scenarios

    if strategy == "block_independent":
        n_samples = int(cfg.get("n_samples", 8))
        stress_weight = float(cfg.get("stress_weight", 0.12))
        stress_quantile = float(cfg.get("stress_quantile", 0.90))
        stress_routes = set(cfg.get("stress_routes", []))  # empty => network-wide stress
        seed = int(cfg.get("seed", 1202601 + target_day * 10 + lead))

        if n_samples < 1:
            raise ValueError("n_samples must be >= 1.")
        if not (0.0 <= stress_weight < 1.0):
            raise ValueError("stress_weight must be in [0, 1).")

        rng = random.Random(seed)
        routes_unique = sorted({row["route"] for row in point_rows})

        if len(valid_block_days) < cold_start_days or len(blocks) < 6:
            # Construct synthetic paired blocks around prior_mape during cold start
            grid = [-1.4, -0.9, -0.45, 0.0, 0.45, 0.9, 1.4]
            pool = [{1: g * prior_mape, 2: g * prior_mape} for g in grid]
            stress_delta = {1: 1.5 * prior_mape, 2: 1.5 * prior_mape}
        else:
            pool = list(blocks.values())
            s1_sorted = sorted(b[1] for b in pool if 1 in b)
            s2_sorted = sorted(b[2] for b in pool if 2 in b)
            all_sorted = sorted(v for b in pool for v in b.values())
            stress_delta = {
                1: _quantile_sorted(s1_sorted or all_sorted, stress_quantile),
                2: _quantile_sorted(s2_sorted or all_sorted, stress_quantile),
            }

        sample_weight = (1.0 - stress_weight) / n_samples
        scenarios = []
        for idx in range(n_samples):
            route_shock = {r: rng.choice(pool) for r in routes_unique}
            demand = []
            for row in point_rows:
                blk = route_shock[row["route"]]
                delta = blk.get(row["slot"], float(mean(blk.values())))
                demand.append(
                    {
                        "route": row["route"],
                        "slot": row["slot"],
                        "cages": max(0, int(round(row["cages"] * (1.0 + delta)))),
                    }
                )
            scenarios.append(
                {
                    "scenario_id": f"block_{idx + 1:02d}",
                    "weight": float(sample_weight),
                    "demand": demand,
                }
            )

        if stress_weight > 0.0:
            stress_demand = []
            for row in point_rows:
                apply_stress = (not stress_routes) or (row["route"] in stress_routes)
                delta = stress_delta[row["slot"]] if apply_stress else 0.0
                stress_demand.append(
                    {
                        "route": row["route"],
                        "slot": row["slot"],
                        "cages": max(0, int(round(row["cages"] * (1.0 + delta)))),
                    }
                )
            scenarios.append(
                {
                    "scenario_id": "stress_high",
                    "weight": float(stress_weight),
                    "demand": stress_demand,
                }
            )
        return scenarios

    if strategy == "joint_center_slot":
        return _build_joint_center_slot_scenarios(
            point_rows=point_rows,
            blocks=blocks,
            active_slots_raw=list(snapshot.get("active_slots") or []),
            cfg=cfg,
            cold_start_days=cold_start_days,
            prior_mape=prior_mape,
        )

    raise ValueError(
        f"Unknown scenario strategy {strategy!r}. "
        "Expected 'three_tier', 'block_independent', or 'joint_center_slot'."
    )


def identify_critical_shifts(
    point_forecast: list[dict[str, Any]],
    route_meta: dict[str, dict[str, Any]],
    scenarios: list[dict[str, Any]] | None = None,
    *,
    capacities: dict[str, int] | None = None,
    fleet_limits: dict[tuple[str, str], int] | None = None,
    min_agg_cross_prob: float = 0.15,
    min_route_cross_prob: float = 0.15,
    agg_headroom_ratio: float = 0.10,
    route_headroom_ratio: float = 0.08,
) -> list[dict[str, Any]]:
    """Identify `(center, vehicle_type, slot)` shifts near integer full-truck thresholds.

    Designed for selective scenario activation in online shift-configuration decomposition:
    only shifts flagged `is_critical=True` (and `fleet_saturated=False`) need multi-scenario
    evaluation under exact step outsourcing costs, keeping solver overhead minimal.

    Parameters
    ----------
    point_forecast : list[dict]
        Rows of `{"route": str, "slot": int, "cages": int}` from `predict(...)`.
    route_meta : dict[str, dict]
        Mapping `route -> {"center": str, "vehicle_type": str, ...}` (or `(route, slot)` keys).
    scenarios : list[dict] | None
        Optional scenarios from `build_scenarios(..., strategy="joint_center_slot")`.
    capacities : dict[str, int] | None
        Capacity per vehicle type; defaults to `{"30T": 120, "14T": 60}`.
    fleet_limits : dict[tuple[str, str], int] | None
        Optional `(center, vehicle_type) -> max_owned_trucks` to detect fleet-saturated peak shifts.
    """
    caps = dict(capacities or {"30T": 120, "14T": 60})
    f_limits = dict(fleet_limits or {})

    def _lookup_meta(r: str, sl: int) -> dict[str, Any]:
        if (r, sl) in route_meta:
            return route_meta[(r, sl)]
        if r in route_meta:
            return route_meta[r]
        raise KeyError(f"Missing route_meta for route={r!r}, slot={sl!r}.")

    # Group point forecast by (center, vehicle_type, slot)
    groups: dict[tuple[str, str, int], list[tuple[str, int]]] = defaultdict(list)
    for row in point_forecast:
        r = str(row["route"])
        sl = int(row["slot"])
        q = int(row["cages"])
        m = _lookup_meta(r, sl)
        center = str(m.get("center") or m.get("中心") or _infer_center(r))
        vt = str(m.get("vehicle_type") or m.get("车型"))
        groups[(center, vt, sl)].append((r, q))

    # Index scenarios for fast lookup: list of (weight, {(route, slot): cages})
    scen_indexed: list[tuple[float, dict[tuple[str, int], int]]] = []
    if scenarios:
        for sc in scenarios:
            w = float(sc["weight"])
            dmap = {(str(x["route"]), int(x["slot"])): int(x["cages"]) for x in sc["demand"]}
            scen_indexed.append((w, dmap))

    # Precompute combined daily (Slot 1 + Slot 2) point truck demand per (center, vt)
    daily_agg_trucks: dict[tuple[str, str], int] = defaultdict(int)
    for (center, vt, _sl), r_items in groups.items():
        cap = int(caps[vt])
        tot_q = sum(q for _, q in r_items)
        daily_agg_trucks[(center, vt)] += math.ceil(tot_q / cap) if tot_q > 0 else 0

    results: list[dict[str, Any]] = []
    for (center, vt, sl), r_items in sorted(groups.items()):
        cap = int(caps[vt])
        tot_q = sum(q for _, q in r_items)
        agg_trucks_pt = math.ceil(tot_q / cap) if tot_q > 0 else 0
        agg_headroom = agg_trucks_pt * cap - tot_q

        route_headrooms: dict[str, int] = {}
        for r, q in r_items:
            if q > 0:
                rt_trucks = math.ceil(q / cap)
                route_headrooms[r] = rt_trucks * cap - q
            else:
                route_headrooms[r] = cap
        min_route_headroom = min(route_headrooms.values()) if route_headrooms else cap

        p_cross_agg = 0.0
        agg_max_overflow_cages = 0
        route_cross_probs: dict[str, float] = {r: 0.0 for r, _ in r_items}

        if scen_indexed:
            for w, dmap in scen_indexed:
                sc_tot = sum(dmap.get((r, sl), q) for r, q in r_items)
                sc_agg_trucks = math.ceil(sc_tot / cap) if sc_tot > 0 else 0
                if sc_agg_trucks > agg_trucks_pt:
                    p_cross_agg += w
                    agg_max_overflow_cages = max(agg_max_overflow_cages, sc_tot - agg_trucks_pt * cap)
                for r, q in r_items:
                    q_sc = dmap.get((r, sl), q)
                    pt_t = math.ceil(q / cap) if q > 0 else 0
                    sc_t = math.ceil(q_sc / cap) if q_sc > 0 else 0
                    if sc_t > pt_t:
                        route_cross_probs[r] += w

        max_route_cross_prob = max(route_cross_probs.values()) if route_cross_probs else 0.0
        critical_routes = sorted(
            r
            for r, _ in r_items
            if route_cross_probs[r] >= min_route_cross_prob
            or route_headrooms[r] <= int(round(route_headroom_ratio * cap))
        )

        # Check whether center owned fleet is already saturated on this shift or combined day (e.g., promo peak)
        fleet_cap_trucks = f_limits.get((center, vt))
        fleet_saturated = fleet_cap_trucks is not None and (
            agg_trucks_pt > int(fleet_cap_trucks)
            or daily_agg_trucks[(center, vt)] > int(fleet_cap_trucks)
        )

        agg_near_threshold = (tot_q > 0) and (agg_headroom <= int(round(agg_headroom_ratio * cap)))
        route_near_threshold = (
            max_route_cross_prob >= min_route_cross_prob
            and min_route_headroom <= int(round(route_headroom_ratio * cap))
        )

        is_critical = (not fleet_saturated) and (
            (p_cross_agg >= min_agg_cross_prob) or agg_near_threshold or route_near_threshold
        )

        # Continuous priority score in [0, 1+] for ranking shifts under tight CPU budgets
        headroom_score = max(0.0, 1.0 - agg_headroom / max(1.0, float(cap))) if tot_q > 0 else 0.0
        critical_score = float(
            0.0
            if fleet_saturated
            else (0.60 * p_cross_agg + 0.25 * max_route_cross_prob + 0.15 * headroom_score)
        )

        reasons: list[str] = []
        if fleet_saturated:
            reasons.append("fleet_saturated")
        else:
            if p_cross_agg >= min_agg_cross_prob:
                reasons.append("scenario_agg_threshold_cross")
            if agg_near_threshold:
                reasons.append("point_agg_near_threshold")
            if route_near_threshold:
                reasons.append("route_near_threshold_cross")

        results.append(
            {
                "center": center,
                "vehicle_type": vt,
                "slot": sl,
                "n_routes": len(r_items),
                "total_point_cages": tot_q,
                "capacity": cap,
                "agg_trucks_point": agg_trucks_pt,
                "agg_headroom_cages": agg_headroom,
                "min_route_headroom_cages": min_route_headroom,
                "p_cross_agg": float(p_cross_agg),
                "max_route_cross_prob": float(max_route_cross_prob),
                "agg_max_overflow_cages": int(agg_max_overflow_cages),
                "fleet_saturated": bool(fleet_saturated),
                "is_critical": bool(is_critical),
                "critical_score": critical_score,
                "critical_routes": critical_routes,
                "reasons": reasons,
            }
        )
    return results


def compute_gated_risk_surrogate_params(
    snapshot: dict[str, Any],
    mode: str,
    vehicle_type: str = "30T",
    *,
    capacity: int | None = None,
    cold_start_days: int = DEFAULT_COLD_START_DAYS,
    prior_mape: float = 0.03,
) -> dict[str, Any]:
    """Causally calibrate secondary `e_r`-gated continuous capacity risk surrogate parameters.

    Explicitly enforces the 121-cage counterexample fix:
    for any owned path `p` covering routes `R(p)` with open outsource truck counts `e_r`:
        s1_p >= L_p - (K - delta1) * x_p - delta1 * sum_{r in R(p)} e_r
        s2_p >= L_p - (K - delta2) * x_p - delta2 * sum_{r in R(p)} e_r
    Whenever any route in `p` opens an outsourced truck (`e_r >= 1`), both slack penalties
    vanish (`s1_p = s2_p = 0`), preventing artificial load shedding onto already-open
    outsourced trucks (0.00 yuan distortion on the 121-cage counterexample).
    """
    cap = int(capacity if capacity is not None else (120 if vehicle_type == "30T" else 60))
    as_of_clock, _target_day, lead = _validate_as_of_and_target(snapshot)
    indexed = _validate_published_forecasts(snapshot.get("published_forecasts", []), as_of_clock)
    hist = _validate_revealed_history(snapshot.get("revealed_history", []), as_of_clock)
    blocks = _compute_causal_historical_residuals(
        hist, lead, mode, indexed, cold_start_days=cold_start_days
    )

    valid_days = {d for (d, _r) in blocks.keys()}
    pos_rel = sorted(v for sm in blocks.values() for v in sm.values() if v > 0.0)
    all_rel = sorted(v for sm in blocks.values() for v in sm.values())

    if len(valid_days) < cold_start_days or len(pos_rel) < 10:
        q75 = 0.90 * prior_mape
        q90 = 1.40 * prior_mape
        p_under = 0.45
    else:
        q75 = max(0.01, _quantile_sorted(all_rel, 0.75))
        q90 = max(q75 + 0.005, _quantile_sorted(all_rel, 0.90))
        p_under = len(pos_rel) / max(1, len(all_rel))

    # Map relative underforecast quantiles to cage headroom buffers at full truck capacity K
    delta1 = int(max(2, min(round(0.10 * cap), round(q90 * cap))))
    delta2 = int(max(1, min(delta1 - 1, round(q75 * cap))))

    # Marginal risk prices scaled by empirical exceedance probabilities & typical truck step cost
    # Typical outsource trigger step cost ~1650 (30T) / ~950 (14T)
    step_cost = 1650.0 if vehicle_type == "30T" else 950.0
    # Amortized marginal slope over buffer width, scaled conservatively so it only triggers near cliff
    alpha1 = round(min(30.0, max(6.0, 0.08 * step_cost / max(1, delta1))), 2)
    alpha2 = round(min(60.0, max(12.0, 0.14 * step_cost / max(1, delta2))), 2)

    return {
        "vehicle_type": vehicle_type,
        "capacity": cap,
        "gating_rule": "e_r_gated",
        "delta1": delta1,
        "delta2": delta2,
        "tau1": cap - delta1,
        "tau2": cap - delta2,
        "alpha1": alpha1,
        "alpha2": alpha2,
        "historical_days": len(valid_days),
        "empirical_underforecast_rate": float(p_under),
        "empirical_q75_rel": float(q75),
        "empirical_q90_rel": float(q90),
        "constraint_formula": (
            "s_k >= L_p - (K - delta_k)*x_p - delta_k*sum_{r in R(p)} e_r, s_k >= 0"
        ),
    }


def compute_joint_residual_diagnostics(
    snapshot: dict[str, Any],
    mode: str,
    route_to_center: dict[str, str] | None = None,
    cold_start_days: int = DEFAULT_COLD_START_DAYS,
) -> dict[str, Any]:
    """Compute strictly causal correlation diagnostics on revealed historical residuals:
    1) Within-route Shift 1 vs Shift 2 correlation & same-sign rate;
    2) Within-center, same-slot cross-route pairwise correlation & same-sign rate.
    """
    as_of_clock, _target_day, lead = _validate_as_of_and_target(snapshot)
    indexed = _validate_published_forecasts(snapshot.get("published_forecasts", []), as_of_clock)
    hist = _validate_revealed_history(snapshot.get("revealed_history", []), as_of_clock)
    blocks = _compute_causal_historical_residuals(
        hist, lead, mode, indexed, cold_start_days=cold_start_days
    )

    # 1) Within-route Shift 1 vs Shift 2
    s1_vals: list[float] = []
    s2_vals: list[float] = []
    s12_same = 0
    s12_nz = 0
    for slot_map in blocks.values():
        if 1 in slot_map and 2 in slot_map:
            a, b = slot_map[1], slot_map[2]
            s1_vals.append(a)
            s2_vals.append(b)
            if a != 0.0 and b != 0.0:
                s12_nz += 1
                if (a > 0 and b > 0) or (a < 0 and b < 0):
                    s12_same += 1

    # 2) Within-center, same-slot cross-route pairs on the same day
    by_center_day_slot: dict[tuple[str, int, int], list[tuple[str, float]]] = defaultdict(list)
    for (day, route), slot_map in blocks.items():
        c = _infer_center(route, route_to_center)
        for sl, val in slot_map.items():
            by_center_day_slot[(c, day, sl)].append((route, val))

    cr_x: list[float] = []
    cr_y: list[float] = []
    cr_same = 0
    cr_nz = 0
    for items in by_center_day_slot.values():
        items_sorted = sorted(items, key=lambda kv: kv[0])
        n = len(items_sorted)
        for i in range(n):
            vi = items_sorted[i][1]
            for j in range(i + 1, n):
                vj = items_sorted[j][1]
                cr_x.append(vi)
                cr_y.append(vj)
                if vi != 0.0 and vj != 0.0:
                    cr_nz += 1
                    if (vi > 0 and vj > 0) or (vi < 0 and vj < 0):
                        cr_same += 1

    return {
        "historical_days": len({d for (d, _) in blocks.keys()}),
        "n_shift12_pairs": len(s1_vals),
        "shift12_corr": _pearson_corr(s1_vals, s2_vals),
        "shift12_same_sign_pct": (100.0 * s12_same / s12_nz) if s12_nz else float("nan"),
        "n_cross_route_center_slot_pairs": len(cr_x),
        "cross_route_center_slot_corr": _pearson_corr(cr_x, cr_y),
        "cross_route_center_slot_same_sign_pct": (100.0 * cr_same / cr_nz) if cr_nz else float("nan"),
    }


def _normalize_surge_guard_config(
    surge_guard: dict[str, Any] | str | None,
) -> dict[str, Any] | None:
    """Validate and normalize optional D-1 local surge guard configuration.

    Supported call forms:
    - None / "off" / {"mode": "off"} -> disabled (returns None)
    - "raw_d1" | "soft_d1"
    - {"mode": "raw_d1" | "soft_d1", ...optional threshold overrides...}
    """
    if surge_guard is None:
        return None
    if isinstance(surge_guard, str):
        cfg: dict[str, Any] = {"mode": surge_guard}
    elif isinstance(surge_guard, dict):
        cfg = dict(surge_guard)
    else:
        raise ValueError(f"surge_guard must be None, str, or dict; got {type(surge_guard).__name__}.")

    mode = str(cfg.get("mode", "off")).strip().lower()
    if mode not in VALID_SURGE_GUARD_MODES:
        raise ValueError(
            f"Unsupported surge_guard mode {mode!r}; expected one of {VALID_SURGE_GUARD_MODES}."
        )
    if mode == "off":
        return None

    return {
        "mode": mode,
        "min_group_slots": int(cfg.get("min_group_slots", 2)),
        "slot_uplift_threshold": float(cfg.get("slot_uplift_threshold", 0.15)),
        "min_up_fraction": float(cfg.get("min_up_fraction", 0.75)),
        "min_group_uplift": float(cfg.get("min_group_uplift", 0.35)),
        "z_threshold": float(cfg.get("z_threshold", 3.0)),
        "min_network_divergence": float(cfg.get("min_network_divergence", 1.35)),
        "prior_sigma": float(cfg.get("prior_sigma", 0.10)),
        "sigma_floor": float(cfg.get("sigma_floor", 0.04)),
        "cold_start_days": int(cfg.get("cold_start_days", DEFAULT_COLD_START_DAYS)),
        # Parameters used when mode == "soft_d1" or "hedged_d1"
        "soft_d1_weight": float(cfg.get("soft_d1_weight", 0.85)),
        "soft_min_shrink_weight": float(cfg.get("soft_min_shrink_weight", 0.50)),
        # Confidence weight in [0, 1] used when mode == "hedged_d1"
        "hedge_confidence": float(cfg.get("hedge_confidence", 0.50)),
    }


def _infer_slot_group(row: dict[str, Any]) -> tuple[str, str]:
    """Resolve (center, vehicle_type) for an active or historical slot row."""
    center = str(row["center"]) if row.get("center") else _infer_center(str(row["route"]))
    vt = row.get("vehicle_type")
    if vt:
        return (center, str(vt))
    ref = float(row.get("reference_cages", 0.0) or 0.0)
    if ref > 0:
        return (center, "14T" if ref <= 45.0 else "30T")
    return (center, "ALL")


def _estimate_causal_group_uplift_sigma(
    revealed_history: list[dict[str, Any]],
    indexed_forecasts: dict[tuple[int, int, str, int], float],
    route_group_lookup: dict[tuple[str, int], tuple[str, str]],
    *,
    cold_start_days: int,
    prior_sigma: float,
    sigma_floor: float,
) -> tuple[dict[str, float], int]:
    """Estimate robust (MAD-scaled) historical D-1-vs-D-2 group uplift volatility per vehicle_type.

    Strictly causal: reads only revealed_history (already clock-validated <= as_of) and
    recovers historical paired (val1, val2) either from indexed_forecasts or from
    forecast_inputs (where p_lead2 == val2 and p_lead1 == 0.5 * (val1 + val2)).
    Using MAD scale prevents a past surge outlier from inflating sigma and blinding future days.
    """
    by_day_grp: dict[tuple[int, str, str], list[tuple[float, float]]] = defaultdict(list)
    days_seen: set[int] = set()

    for row in revealed_history:
        day = int(row["day"])
        route = str(row["route"])
        slot = int(row["slot"])
        k1 = (day, 1, route, slot)
        k2 = (day, 2, route, slot)
        val1: float | None = None
        val2: float | None = None
        if k1 in indexed_forecasts and k2 in indexed_forecasts:
            val1 = float(indexed_forecasts[k1])
            val2 = float(indexed_forecasts[k2])
        else:
            issued = _issued_by_lead(row)
            val1, val2 = issued.get(1), issued.get(2)
        if val1 is None or val2 is None or val2 <= 0:
            continue
        grp = route_group_lookup.get((route, slot)) or _infer_slot_group(row)
        by_day_grp[(day, grp[0], grp[1])].append((val1, val2))
        days_seen.add(day)

    if len(days_seen) < cold_start_days:
        return ({}, len(days_seen))

    by_vt: dict[str, list[float]] = defaultdict(list)
    all_uplifts: list[float] = []
    for (_day, _ctr, vt), pairs in by_day_grp.items():
        if len(pairs) < 2:
            continue
        s1 = sum(v1 for v1, _ in pairs)
        s2 = sum(v2 for _, v2 in pairs)
        if s2 <= 0:
            continue
        u = abs((s1 - s2) / s2)
        by_vt[vt].append(u)
        all_uplifts.append(u)

    sigma_by_vt: dict[str, float] = {}
    global_sigma = (
        max(sigma_floor, 1.4826 * float(median(all_uplifts)))
        if all_uplifts
        else max(sigma_floor, prior_sigma)
    )
    sigma_by_vt["__GLOBAL__"] = global_sigma
    for vt, vals in by_vt.items():
        sigma_by_vt[vt] = max(sigma_floor, 1.4826 * float(median(vals))) if len(vals) >= 4 else global_sigma
    return (sigma_by_vt, len(days_seen))


def evaluate_d1_surge_guard(
    active_slots: list[dict[str, Any]],
    target_day: int,
    lead: int,
    indexed_forecasts: dict[tuple[int, int, str, int], float],
    revealed_history: list[dict[str, Any]],
    base_predictions: dict[tuple[str, int], float],
    shrink_weight: float | None,
    guard_cfg: dict[str, Any],
) -> tuple[dict[tuple[str, int], float], dict[str, Any]]:
    """Evaluate opt-in D-1 local center-vehicle surge protection.

    Keeps D-2 (lead == 2) and all non-triggered (center, vehicle_type) groups untouched.
    Triggers a group ONLY when all three statistically independent conditions hold:
      1) Within-group consistency: >= min_up_fraction of active slots rise >= slot_uplift_threshold;
      2) Volatility-adjusted group uplift: group_uplift >= max(min_group_uplift, z_threshold * hist_sigma);
      3) Network divergence: group D-1 median ratio / network D-1 median ratio >= min_network_divergence.
    """
    adjusted = dict(base_predictions)
    guard_mode = guard_cfg["mode"]
    if lead != 1:
        return adjusted, {
            "mode": guard_mode,
            "evaluated": False,
            "reason": "lead_not_d1",
            "history_days_used": 0,
            "triggered_groups": [],
            "group_diagnostics": [],
        }

    # Check paired lead=1 and lead=2 visibility for each active slot
    route_group_lookup: dict[tuple[str, int], tuple[str, str]] = {}
    by_group: dict[tuple[str, str], list[dict[str, Any]]] = defaultdict(list)
    d1_ratios_all: list[float] = []

    for row in active_slots:
        key = (row["route"], row["slot"])
        grp = _infer_slot_group(row)
        route_group_lookup[key] = grp
        k1 = (target_day, 1, key[0], key[1])
        k2 = (target_day, 2, key[0], key[1])
        if k1 not in indexed_forecasts:
            continue
        v1 = float(indexed_forecasts[k1])
        d1_ratios_all.append(v1 / float(row["reference_cages"]))
        if k2 in indexed_forecasts:
            v2 = float(indexed_forecasts[k2])
            by_group[grp].append(
                {
                    "key": key,
                    "ref": float(row["reference_cages"]),
                    "val1": v1,
                    "val2": v2,
                    "base_pred": float(base_predictions[key]),
                }
            )

    if not d1_ratios_all or not by_group:
        return adjusted, {
            "mode": guard_mode,
            "evaluated": False,
            "reason": "missing_paired_d1_d2",
            "history_days_used": 0,
            "triggered_groups": [],
            "group_diagnostics": [],
        }

    net_d1_med_ratio = float(median(d1_ratios_all))
    sigma_by_vt, hist_days_used = _estimate_causal_group_uplift_sigma(
        revealed_history,
        indexed_forecasts,
        route_group_lookup,
        cold_start_days=guard_cfg["cold_start_days"],
        prior_sigma=guard_cfg["prior_sigma"],
        sigma_floor=guard_cfg["sigma_floor"],
    )
    fallback_sigma = max(guard_cfg["sigma_floor"], guard_cfg["prior_sigma"])

    triggered_groups: list[dict[str, Any]] = []
    group_diagnostics: list[dict[str, Any]] = []

    for (center, vt), items in sorted(by_group.items()):
        n_slots = len(items)
        raw_d2_sum = sum(it["val2"] for it in items)
        raw_d1_sum = sum(it["val1"] for it in items)
        old_pred_sum = sum(it["base_pred"] for it in items)

        group_uplift = (raw_d1_sum - raw_d2_sum) / max(raw_d2_sum, 1.0)
        up_count = sum(
            1
            for it in items
            if (it["val1"] - it["val2"]) / max(it["val2"], 1.0) >= guard_cfg["slot_uplift_threshold"]
        )
        up_fraction = up_count / n_slots
        group_d1_med_ratio = float(median(it["val1"] / it["ref"] for it in items))
        network_divergence = group_d1_med_ratio / max(net_d1_med_ratio, 1e-9)

        hist_sigma = sigma_by_vt.get(vt, sigma_by_vt.get("__GLOBAL__", fallback_sigma))
        z_score = group_uplift / max(hist_sigma, 1e-9)
        effective_uplift_floor = max(guard_cfg["min_group_uplift"], guard_cfg["z_threshold"] * hist_sigma)

        cond_size = n_slots >= guard_cfg["min_group_slots"]
        cond_consistency = up_fraction >= guard_cfg["min_up_fraction"]
        cond_magnitude = group_uplift >= effective_uplift_floor
        cond_divergence = network_divergence >= guard_cfg["min_network_divergence"]
        triggered = cond_size and cond_consistency and cond_magnitude and cond_divergence

        reasons: list[str] = []
        if triggered:
            reasons.append("triggered_local_d1_surge")
            if guard_mode == "raw_d1":
                for it in items:
                    adjusted[it["key"]] = it["val1"]
            else:  # soft_d1 or hedged_d1: high D-1 fusion + group-local median shrinkage
                alpha = guard_cfg["soft_d1_weight"]
                p_local = {
                    it["key"]: alpha * it["val1"] + (1.0 - alpha) * it["val2"]
                    for it in items
                }
                local_med_ratio = float(median(p_local[it["key"]] / it["ref"] for it in items))
                base_w = 1.0 if shrink_weight is None else float(shrink_weight)
                w_local = max(base_w, guard_cfg["soft_min_shrink_weight"])
                conf = min(1.0, max(0.0, float(guard_cfg["hedge_confidence"]))) if guard_mode == "hedged_d1" else 1.0
                for it in items:
                    m_loc = local_med_ratio * it["ref"]
                    soft_val = m_loc + w_local * (p_local[it["key"]] - m_loc)
                    if guard_mode == "hedged_d1":
                        adjusted[it["key"]] = it["base_pred"] + conf * (soft_val - it["base_pred"])
                    else:
                        adjusted[it["key"]] = soft_val
        else:
            if not cond_size:
                reasons.append("insufficient_group_slots")
            if not cond_consistency:
                reasons.append("low_route_consistency")
            if not cond_magnitude:
                reasons.append("below_uplift_or_z_threshold")
            if not cond_divergence:
                reasons.append("below_network_divergence")

        new_pred_sum = sum(adjusted[it["key"]] for it in items)
        diag = {
            "target_day": target_day,
            "center": center,
            "vehicle_type": vt,
            "n_slots": n_slots,
            "raw_d2_sum": round(raw_d2_sum, 2),
            "raw_d1_sum": round(raw_d1_sum, 2),
            "old_d1_sum": round(old_pred_sum, 2),
            "new_d1_sum": round(new_pred_sum, 2),
            "group_uplift": round(group_uplift, 6),
            "up_count": up_count,
            "up_fraction": round(up_fraction, 4),
            "hist_sigma": round(hist_sigma, 6),
            "z_score": round(z_score, 4),
            "effective_uplift_floor": round(effective_uplift_floor, 6),
            "network_divergence": round(network_divergence, 4),
            "triggered": triggered,
            "reasons": reasons,
        }
        group_diagnostics.append(diag)
        if triggered:
            triggered_groups.append(diag)

    return adjusted, {
        "mode": guard_mode,
        "evaluated": True,
        "reason": "ok",
        "history_days_used": hist_days_used,
        "net_d1_med_ratio": round(net_d1_med_ratio, 6),
        "triggered_groups": triggered_groups,
        "group_diagnostics": group_diagnostics,
    }


def predict(
    snapshot: dict[str, Any],
    mode: str,
    *,
    include_scenarios: bool = False,
    scenario_config: dict[str, Any] | None = None,
    surge_guard: dict[str, Any] | str | None = None,
    cold_start_eb: bool = False,
    causal_debias: bool = False,
    debias_window_days: int | None = 5,
    paired_d1: bool = False,
    published_residuals: bool = False,
) -> dict[str, Any]:
    """Main G1/G2 handover entry point.

    Parameters
    ----------
    snapshot : dict
        Read-only clock snapshot containing:
        - as_of: {"day": int, "minute": int}
        - target_day: int (as_of.day + 1 or as_of.day + 2)
        - active_slots: list[{"route", "slot", "reference_cages", ...optional "center", "vehicle_type"}]
        - published_forecasts: list[{"target_day", "lead", "route", "slot",
                                     "published_day", "published_minute", "cages"}]
        - revealed_history: list[{"day", "route", "slot", "revealed_minute",
                                  "actual_cages", "reference_cages", "forecast_inputs"}]
    mode : str
        One of {"raw", "fused", "shrunk"}.
    include_scenarios : bool, optional
        If True, attaches G2 `"scenarios"` list to the return dict.
    scenario_config : dict | None, optional
        Configuration passed to `build_scenarios`.
    surge_guard : dict | str | None, optional
        Opt-in D-1 local center-vehicle surge protection ("off" / "raw_d1" / "soft_d1" or config dict).
        Default None leaves D-2 and all existing outputs bit-for-bit identical.

    Returns
    -------
    dict
        {
            "point_forecast": [{"route", "slot", "cages"}, ...],
            "forecast_state": [{"route", "slot", "p", "m"}, ...],
            "metadata": {
                "input_leads": list[int],
                "historical_days": int,
                "shrink_weight": float | None,
                ...
                # optional when surge_guard is enabled:
                "surge_guard": {"mode", "triggered_groups", "group_diagnostics", ...},
            },
            # optional when include_scenarios=True:
            "scenarios": [{"scenario_id", "weight", "demand"}, ...],
        }
    """
    if mode not in VALID_MODES:
        raise ValueError(f"Unsupported mode {mode!r}; expected one of {VALID_MODES}.")
    guard_cfg = _normalize_surge_guard_config(surge_guard)

    as_of_clock, target_day, lead = _validate_as_of_and_target(snapshot)
    active_slots = _validate_active_slots(snapshot)
    indexed_forecasts = _validate_published_forecasts(
        snapshot.get("published_forecasts", []), as_of_clock
    )
    revealed_history = _validate_revealed_history(
        snapshot.get("revealed_history", []), as_of_clock
    )

    p_map, m_map, med_ratio, fused_leads, raw_map = _compute_p_and_m_for_day(
        active_slots, target_day, lead, indexed_forecasts
    )
    raw_p_map = dict(p_map)
    raw_m_map = dict(m_map)
    matched, historical_days = _extract_matched_history(revealed_history, lead)

    debias_meta: dict[str, Any] | None = None
    if causal_debias:
        debias_meta = _evaluate_causal_debias(
            revealed_history, lead, window_days=debias_window_days
        )
        if debias_meta["applied"]:
            beta_clamped = float(debias_meta["factor"])
            p_map = {k: v * beta_clamped for k, v in raw_p_map.items()}
            m_map = {k: v * beta_clamped for k, v in raw_m_map.items()}
            raw_map = {k: v * beta_clamped for k, v in raw_map.items()}
            run_day_set = set(debias_meta["run_days"])
            raw_matched, _raw_days = _extract_matched_history(revealed_history, lead, use_raw=True)
            raw_by_key = {(d, r, s): (rp, rm) for d, r, s, _q, rp, rm in raw_matched}
            matched = [
                (
                    d, r, s, q,
                    raw_by_key[(d, r, s)][0] * beta_clamped if d in run_day_set and (d, r, s) in raw_by_key else p_h,
                    raw_by_key[(d, r, s)][1] * beta_clamped if d in run_day_set and (d, r, s) in raw_by_key else m_h,
                )
                for d, r, s, q, p_h, m_h in matched
            ]

    eb_meta: dict[str, Any] | None = None
    if mode == "raw":
        input_leads = [lead]
        shrink_weight: float | None = None
        cold_start = historical_days < DEFAULT_COLD_START_DAYS
        pred_floats = {(row["route"], row["slot"]): raw_map[(row["route"], row["slot"])] for row in active_slots}
    elif mode == "fused":
        input_leads = fused_leads
        shrink_weight = None
        cold_start = historical_days < DEFAULT_COLD_START_DAYS
        pred_floats = {(row["route"], row["slot"]): p_map[(row["route"], row["slot"])] for row in active_slots}
    else:  # mode == "shrunk"
        input_leads = fused_leads
        cold_start = historical_days < DEFAULT_COLD_START_DAYS
        if cold_start_eb and cold_start:
            eb_est = _estimate_cold_start_eb_params(
                active_slots, target_day, lead, p_map, m_map, indexed_forecasts,
                revealed_history, matched, historical_days, DEFAULT_COLD_START_DAYS,
            )
            shrink_weight = float(eb_est["weight"])
            eb_meta = {
                "enabled": True,
                "applied": bool(eb_est["applied"]),
                "method": eb_est["method"],
                "tau_true": None if eb_est["tau2_true"] is None else round(math.sqrt(max(0.0, eb_est["tau2_true"])), 6),
                "tau_obs": None if eb_est["tau2_obs"] is None else round(math.sqrt(max(0.0, eb_est["tau2_obs"])), 6),
                "post_sigma": None if eb_est["post_sigma"] is None else round(eb_est["post_sigma"], 6),
            }
        else:
            shrink_weight = _fit_shrink_weight(matched, historical_days)
            if cold_start_eb:
                eb_meta = {"enabled": True, "applied": False, "method": "sufficient_matched_history"}
        pred_floats = {
            (row["route"], row["slot"]): (
                m_map[(row["route"], row["slot"])]
                + shrink_weight * (p_map[(row["route"], row["slot"])] - m_map[(row["route"], row["slot"])])
            )
            for row in active_slots
        }

    surge_meta: dict[str, Any] | None = None
    if guard_cfg is not None and mode in ("fused", "shrunk"):
        pred_floats, surge_meta = evaluate_d1_surge_guard(
            active_slots,
            target_day,
            lead,
            indexed_forecasts,
            revealed_history,
            pred_floats,
            shrink_weight,
            guard_cfg,
        )

    point_forecast = [
        {
            "route": row["route"],
            "slot": row["slot"],
            "cages": max(0, int(round(pred_floats[(row["route"], row["slot"])]))),
        }
        for row in active_slots
    ]

    paired_d1_meta: dict[str, Any] | None = None
    if paired_d1 and lead == 1 and mode == "shrunk":
        if debias_meta is not None and debias_meta.get("applied"):
            paired_d1_meta = {
                "enabled": True,
                "gate_passed": False,
                "reason": "deferred_to_causal_debias",
                "inferred": 0,
                "fallback": len(point_forecast),
                "changed": 0,
            }
        else:
            posteriors, paired_d1_meta = infer_paired_d1_posteriors(snapshot)
            changed = 0
            for item in point_forecast:
                key = (item["route"], item["slot"])
                if key in posteriors:
                    q_grid, prob = posteriors[key]
                    value = max(0, int(round(float(q_grid @ prob))))
                    changed += int(item["cages"] != value)
                    item["cages"] = value
            paired_d1_meta["fallback"] = len(point_forecast) - len(posteriors)
            paired_d1_meta["changed"] = changed

    forecast_state = [
        {
            "route": row["route"],
            "slot": row["slot"],
            "p": p_map[(row["route"], row["slot"])],
            "m": m_map[(row["route"], row["slot"])],
            "raw_p": raw_p_map[(row["route"], row["slot"])],
            "raw_m": raw_m_map[(row["route"], row["slot"])],
        }
        for row in active_slots
    ]

    metadata: dict[str, Any] = {
        "mode": mode,
        "lead": lead,
        "target_day": target_day,
        "as_of": {"day": as_of_clock[0], "minute": as_of_clock[1]},
        "input_leads": input_leads,
        "historical_days": historical_days,
        "shrink_weight": shrink_weight,
        "cold_start": cold_start,
        "median_ratio": med_ratio,
    }
    if surge_meta is not None:
        metadata["surge_guard"] = surge_meta
    if eb_meta is not None:
        metadata["cold_start_eb"] = eb_meta
    if debias_meta is not None:
        metadata["causal_debias"] = debias_meta
    if paired_d1_meta is not None:
        metadata["paired_d1"] = paired_d1_meta

    result: dict[str, Any] = {
        "point_forecast": point_forecast,
        "forecast_state": forecast_state,
        "metadata": metadata,
    }

    if include_scenarios:
        sc_cfg = dict(scenario_config or {})
        if cold_start_eb:
            sc_cfg.setdefault("cold_start_eb", True)
        if published_residuals:
            sc_cfg.setdefault("use_published_cages", True)
        result["scenarios"] = build_scenarios(
            snapshot, mode, result, scenario_config=sc_cfg
        )
    return result


def build_surge_hedge_scenarios(
    snapshot: dict[str, Any],
    mode: str = "shrunk",
    *,
    confidence: float = 0.50,
    surge_mode: str = "soft_d1",
    surge_guard_config: dict[str, Any] | None = None,
) -> dict[str, Any]:
    """Construct strictly causal two-world D-1 scenarios: (1-p) baseline shrunk + p surged D-1.

    When no (center, vehicle_type) group triggers at D-1 (or lead == 2), returns a single
    weight-1.0 baseline scenario with `has_surge_trigger=False`.
    """
    if not (0.0 < float(confidence) < 1.0):
        raise ValueError(f"confidence must lie strictly in (0, 1), got {confidence!r}.")
    if surge_mode not in ("raw_d1", "soft_d1", "hedged_d1"):
        raise ValueError(f"Unsupported surge_mode {surge_mode!r}; expected 'raw_d1', 'soft_d1', or 'hedged_d1'.")

    base_out = predict(snapshot, mode, surge_guard="off")
    guard_spec: dict[str, Any] = dict(surge_guard_config or {})
    guard_spec["mode"] = surge_mode
    surge_out = predict(snapshot, mode, surge_guard=guard_spec)
    sg_meta = surge_out["metadata"].get("surge_guard", {})
    triggered = sg_meta.get("triggered_groups", [])

    if not triggered:
        return {
            "has_surge_trigger": False,
            "confidence": float(confidence),
            "surge_mode": surge_mode,
            "triggered_groups": [],
            "scenarios": [
                {"scenario_id": "base_shrunk", "weight": 1.0, "demand": base_out["point_forecast"]}
            ],
            "metadata": sg_meta,
        }

    p = float(confidence)
    return {
        "has_surge_trigger": True,
        "confidence": p,
        "surge_mode": surge_mode,
        "triggered_groups": triggered,
        "scenarios": [
            {"scenario_id": "world_normal_shrunk", "weight": round(1.0 - p, 8), "demand": base_out["point_forecast"]},
            {"scenario_id": f"world_surge_{surge_mode}", "weight": round(p, 8), "demand": surge_out["point_forecast"]},
        ],
        "metadata": sg_meta,
    }


def compute_confidence_breakeven_curve(
    true_surge_saving: float,
    false_alarm_extra_cost: float,
    confidences: tuple[float, ...] = (0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9, 1.0),
) -> dict[str, Any]:
    """Evaluate expected net saving across true-alarm rates p and exact break-even rate p*."""
    s = float(true_surge_saving)
    l = float(false_alarm_extra_cost)
    denom = s + l
    if l <= 0.0 and s >= 0.0:
        breakeven = 0.0
    elif s <= 0.0 and l > 0.0:
        breakeven = 1.0
    elif denom <= 1e-12:
        breakeven = 1.0
    else:
        breakeven = min(1.0, max(0.0, l / denom))
    curve = [
        {
            "true_alarm_rate": round(float(p), 4),
            "expected_net_saving_yuan": round(float(p) * s - (1.0 - float(p)) * l, 2),
        }
        for p in confidences
    ]
    return {
        "true_surge_saving_yuan": round(s, 2),
        "false_alarm_extra_cost_yuan": round(l, 2),
        "breakeven_true_alarm_rate": round(breakeven, 4),
        "curve": curve,
    }


def compute_mape_metrics(
    predictions: dict[tuple[int, str, int], int],
    actuals: dict[tuple[int, str, int], int],
) -> dict[str, Any]:
    """Compute official slot MAPE, route-day MAPE, signed residual stats,
    underestimation tail quantiles, and within-route-day shift-1/shift-2 correlation.

    Definitions:
    - Official MAPE denominator: non-zero actual cages `q`.
    - Signed relative error (actual - pred) / actual:
      positive (+) means UNDER-forecast (risk of overflow/outsourcing!),
      negative (-) means OVER-forecast (risk of underload penalty).
    """
    keys = sorted(predictions.keys())
    slot_abs_err: list[float] = []
    signed_rel_actual: list[float] = []  # (q - y_hat) / q
    signed_rel_pred: list[float] = []    # (q - y_hat) / max(1, y_hat)
    signed_cages: list[int] = []         # q - y_hat

    dp: dict[tuple[int, str], int] = defaultdict(int)
    dq: dict[tuple[int, str], int] = defaultdict(int)
    by_route_day_slot: dict[tuple[int, str], dict[int, float]] = defaultdict(dict)

    for k in keys:
        d, r, s = k
        y_hat = int(predictions[k])
        q = int(actuals[k])
        dp[(d, r)] += y_hat
        dq[(d, r)] += q
        diff = q - y_hat
        signed_cages.append(diff)
        signed_rel_pred.append(diff / max(1.0, float(y_hat)))
        if q > 0:
            slot_abs_err.append(abs(y_hat - q) / q)
            rel = diff / q
            signed_rel_actual.append(rel)
            by_route_day_slot[(d, r)][s] = rel

    route_day_abs_err = [
        abs(dp[k] - q) / q for k, q in dq.items() if q > 0
    ]

    # Within-route-day shift-1 vs shift-2 residual correlation & same-sign rate
    x_s1: list[float] = []
    x_s2: list[float] = []
    same_sign = 0
    nonzero_pairs = 0
    for slot_map in by_route_day_slot.values():
        if 1 in slot_map and 2 in slot_map:
            r1, r2 = slot_map[1], slot_map[2]
            x_s1.append(r1)
            x_s2.append(r2)
            if r1 != 0.0 and r2 != 0.0:
                nonzero_pairs += 1
                if (r1 > 0 and r2 > 0) or (r1 < 0 and r2 < 0):
                    same_sign += 1

    corr = float("nan")
    if len(x_s1) >= 2:
        m1, m2 = mean(x_s1), mean(x_s2)
        cov = sum((a - m1) * (b - m2) for a, b in zip(x_s1, x_s2))
        v1 = sum((a - m1) ** 2 for a in x_s1)
        v2 = sum((b - m2) ** 2 for b in x_s2)
        if v1 > 1e-15 and v2 > 1e-15:
            corr = cov / math.sqrt(v1 * v2)

    s_sorted = sorted(signed_rel_actual)
    c_sorted = sorted(signed_cages)
    under_rate = mean(1.0 if x > 0 else 0.0 for x in signed_cages) if signed_cages else 0.0

    return {
        "n_slots": len(keys),
        "n_route_days": len(dq),
        "slot_mape_pct": 100.0 * mean(slot_abs_err) if slot_abs_err else float("nan"),
        "route_day_mape_pct": 100.0 * mean(route_day_abs_err) if route_day_abs_err else float("nan"),
        "mean_signed_rel_pct": 100.0 * mean(signed_rel_actual) if signed_rel_actual else float("nan"),
        "mean_signed_cages": mean(signed_cages) if signed_cages else float("nan"),
        "underforecast_rate_pct": 100.0 * under_rate,
        "under_rel_p90_pct": 100.0 * _quantile_sorted(s_sorted, 0.90),
        "under_rel_p95_pct": 100.0 * _quantile_sorted(s_sorted, 0.95),
        "under_rel_max_pct": 100.0 * (s_sorted[-1] if s_sorted else 0.0),
        "under_cages_p95": _quantile_sorted([float(x) for x in c_sorted], 0.95),
        "under_cages_max": max(c_sorted) if c_sorted else 0,
        "shift12_residual_corr": corr,
        "shift12_same_sign_pct": (100.0 * same_sign / nonzero_pairs) if nonzero_pairs else float("nan"),
    }
