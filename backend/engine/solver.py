"""Unified receding-horizon dynamic linehaul scheduling solver.

Implements five scheduling policies over a strictly non-anticipative D-2/D-1/D0 clock:
1. fixed          - Baseline fixed direct schedule (scheduled fleet per active shift)
2. direct_dyn     - Direct-only dynamic fleet sizing without multi-stop consolidation
3. native_consol  - Multi-stop consolidation restricted to nominal vehicle types
4. mixed_cost     - Bidirectional 30T/14T fleet substitution with tail-risk pricing,
                    exact max-flow D0 recourse, and causal drift correction
5. mixed_prot     - Risk-protected bidirectional mixed fleet adding post-peak trough
                    floor guards for 70% hard-load feasibility under demand collapses
"""

from __future__ import annotations

from collections import Counter, defaultdict
from dataclasses import dataclass, replace
from decimal import Decimal
import json
from math import ceil
from pathlib import Path
from statistics import median
import threading
from time import perf_counter
from typing import Any, Callable

from engine.auditor import audit_run
from engine.core import signals as sig
from engine.core.data import (
    ActualDemand,
    Case,
    DECISION_MINUTE,
    ForecastBook,
    load_case,
    read_rows,
    require,
)
from engine.core.joint import day_limit, peak_reserve, safe_schedule, schedule
from engine.core.market import DemandStream
from engine.core.mixed import execute_slot
from engine.core.model import AssignedTrip, Commitment, DayPlan, NoIncumbent
from engine.core.replay import audit_day
from engine.core.reports import Reports, write_table


STRATEGY_LABELS: dict[str, str] = {
    "fixed": "固定班次基准",
    "direct_dyn": "直达动态排班",
    "native_consol": "同车型多站串点",
    "mixed_cost": "双向混合车型（成本优先）",
    "mixed_prot": "双向混合车型（风控护栏）",
}


class JobCancelledError(RuntimeError):
    """Raised when a running scheduling job is cancelled by the user."""


def baseline_commitment(case: Case, day: int) -> Commitment:
    """Create initial mandatory retention commitment for day d."""
    retained = {}
    for key in case.active(day):
        if day in (1, 2) and (day, *key) in case.initial_locks:
            retained[key] = case.initial_locks[day, *key]
        else:
            retained[key] = case.slots[key].scheduled
    return Commitment(0 if day <= 2 else day - 2, retained, frozenset())


def _demand_level(case: Case, table: dict[tuple[str, int], int]) -> float:
    ref_sum = sum(case.slots[k].reference for k in table)
    return sum(table.values()) / max(1, ref_sum)


def _line_residual(raw: dict[tuple[str, int], int], actual: dict[tuple[str, int], int]):
    pred_by_line: Counter[str] = Counter()
    act_by_line: Counter[str] = Counter()
    for k, val in raw.items():
        pred_by_line[k[0]] += val
        act_by_line[k[0]] += actual[k]
    ratios = {ln: pred_by_line[ln] / act_by_line[ln] - 1.0 for ln in act_by_line if act_by_line[ln] > 0}
    if not ratios:
        return None, ratios
    return median(ratios.values()), ratios


def _conservative_drift_adjust(
    raw: dict[tuple[str, int], int],
    bias_history: list[float],
    agree_history: list[float],
) -> tuple[dict[tuple[str, int], int], float]:
    """Causal drift safeguard: trigger only after 3 consecutive same-sign days with >=75% agreement and |bias|>=3%."""
    if not raw or len(bias_history) < 3 or len(agree_history) < 3:
        return raw, 0.0
    if min(agree_history[-3:]) < 0.75:
        return raw, 0.0
    last = bias_history[-3:]
    med_bias = median(last)
    if min(last) <= 0.0 <= max(last) or abs(med_bias) < 0.03:
        return raw, 0.0
    clamped = max(-0.15, min(0.15, med_bias))
    adjusted = {k: max(1, round(v / (1.0 + clamped))) for k, v in raw.items()}
    return adjusted, clamped


@dataclass(frozen=True)
class CenterJob:
    day: int
    center: str
    signals: dict[Any, Any]
    pool: dict[str, int]
    hold: Commitment
    error: int
    limit: float
    protect: bool
    fixed_types: bool
    reserve: dict[str, tuple[int, float]]
    cold_floor: dict[Any, int]


class LinehaulPolicyRunner:
    """Receding-horizon dispatcher supporting all dynamic & mixed-fleet strategies."""

    def __init__(
        self,
        case: Case,
        *,
        strategy: str = "mixed_cost",
        error_tier: int = 10,
        limit: float = 8.0,
        max_extra: int | None = None,
    ):
        require(strategy in STRATEGY_LABELS, f"未知策略：{strategy}")
        self.strategy = strategy
        self.direct_only = strategy == "direct_dyn"
        self.fixed_types = strategy in ("direct_dyn", "native_consol")
        self.use_trough_guard = strategy == "mixed_prot"
        self.use_drift_guard = strategy in ("mixed_cost", "mixed_prot")
        self.max_extra = None if self.direct_only else max_extra

        restricted = case.restrict_routes(direct_only=self.direct_only, max_extra=self.max_extra)
        self.case = replace(restricted, directory=Path())
        self.error = error_tier
        self.limit = limit
        self.protect = False

        self.vehicles = case.vehicles.copy()
        self.report = Reports()
        self.holds: dict[int, Commitment] = {}
        self.d2: dict[int, dict[Any, int]] = {}
        self.issued: list[dict[Any, int]] = []
        self.locks: list[dict[str, Any]] = []
        self.changes: list[dict[str, Any]] = []
        self.events: list[dict[str, Any]] = []
        self.issues: list[dict[str, Any]] = []
        self.corrections: list[dict[str, Any]] = []

        self.day = 0
        self.plan: DayPlan | None = None
        self.observed: dict[Any, int] = {}
        self.trips: list[Any] = []
        self.next_batch = 0

        self.history = sig.History()
        self.bias_hist: list[list[float]] = [[], []]
        self.agree_hist: list[list[float]] = [[], []]
        self.transformed: dict[tuple[int, int], dict[Any, int]] = {}
        self.last_actual_level = 0.0
        self.cold_floor: dict[Any, int] = {}

        self.centers = sorted({s.center for s in case.slots.values()})
        self.ready = sorted({(s.ready, s.slot) for s in case.slots.values()})
        self._route_cache: dict[tuple[str, frozenset[Any]], tuple[Any, ...]] = {}

    def _paths_for(self, center: str, keys: frozenset[Any]) -> tuple[Any, ...]:
        cache_key = (center, keys)
        if cache_key not in self._route_cache:
            self._route_cache[cache_key] = tuple(
                r for _, r in sorted(self.case.routes.items())
                if r.center == center and keys.issuperset(r.stops)
            )
        return self._route_cache[cache_key]

    def _correct_forecast(self, day: int, lead: int, raw: dict[Any, int]) -> dict[Any, int]:
        if self.use_drift_guard:
            adjusted, bias = _conservative_drift_adjust(
                raw, self.bias_hist[lead - 1], self.agree_hist[lead - 1]
            )
        else:
            adjusted, bias = raw, 0.0
        self.corrections.append({"day": day, "lead": lead, "bias": round(bias, 6)})
        self.transformed[day, lead] = adjusted
        return adjusted

    def initialize(self, first: Commitment, second: Commitment):
        self.holds = {1: first, 2: second}
        self.lock(1, {})

    def register(self, d: int, forecast: dict[Any, int]):
        self.d2[d] = forecast.copy()
        table = self._correct_forecast(d, 2, forecast)
        self.holds[d] = sig.register(
            self.case,
            d,
            table,
            self.error,
            self.protect,
            self.history,
            fixed_types=self.fixed_types,
        )

    def _build_signals(self, d: int) -> dict[Any, Any]:
        first, second = self.issued[0], self.issued[1]
        new_d1 = self._correct_forecast(d, 1, first)
        old_d2 = self.transformed.get((d, 2), second)
        signals = sig.estimate(self.case, new_d1, old_d2, self.error, self.history)

        self.cold_floor = {}
        if self.use_trough_guard and _demand_level(self.case, first) > 1.5 and self.last_actual_level > 1.5:
            width = sig.forward_width(self.history, self.error)
            rec_factor = sig.recovery_level(self.case, d, self.history) * (1.0 - width)
            trough_factor = 0.55 * (1.0 - width)
            self.cold_floor = {
                k: max(1, int(self.case.slots[k].reference * min(rec_factor, trough_factor)))
                for k in first
            }

        if new_d1 != first or old_d2 != second:
            for k, s in signals.items():
                raw_guard = max(1, ceil((first[k] - 0.5) / (1.0 + 0.0155 * self.error)))
                prev = self.cold_floor.get(k, s.floor)
                self.cold_floor[k] = min(prev, s.floor, raw_guard)

        return signals

    def _solve_center(self, job: CenterJob):
        routes = self._paths_for(job.center, frozenset(job.signals))
        stats: list[dict[str, Any]] = []
        event = None
        effective_signals = job.signals
        if job.cold_floor:
            effective_signals = {
                k: replace(s, floor=min(s.floor, job.cold_floor.get(k, s.floor)))
                for k, s in job.signals.items()
            }
        try:
            counts = schedule(
                self.case,
                routes,
                effective_signals,
                job.pool,
                job.hold,
                stats,
                f"plan-{job.day}-{job.center}",
                error=job.error,
                limit=job.limit,
                protect=job.protect,
                fixed_types=job.fixed_types,
                reserve=job.reserve,
            )
        except NoIncumbent as exc:
            counts = safe_schedule(
                self.case,
                routes,
                {k: s.floor for k, s in effective_signals.items()},
                job.pool,
                job.hold,
                job.protect,
                job.fixed_types,
            )
            if counts is None:
                raise
            event = {"day": job.day, "center": job.center, "reason": str(exc), "action": "safe D-1 cover"}
        return counts, stats, event

    def lock(self, d: int, forecast: dict[Any, int]):
        case, hold = self.case, self.holds[d]
        self.issued = [forecast.copy(), self.d2.get(d, {})]
        signals = self._build_signals(d) if d > 1 else {}
        for k, s in signals.items():
            self.issues.append({
                "target_day": d,
                "as_of_day": d - 1,
                "line": k[0],
                "slot": k[1],
                "d1": forecast[k],
                "d2": self.issued[1].get(k, ""),
                "expected": round(s.mean, 5),
                "sigma": round(s.sigma, 5),
                "lower": s.floor,
            })

        vehicles: dict[tuple[str, str], list[str]] = defaultdict(list)
        for v in sorted(self.vehicles.values(), key=lambda x: (x.streak, x.number), reverse=True):
            if v.streak < 6:
                vehicles[v.center, v.kind].append(v.number)

        streaks: dict[tuple[str, str], list[int]] = defaultdict(list)
        for v in self.vehicles.values():
            streaks[v.center, v.kind].append(v.streak)

        assignments: list[AssignedTrip] = []
        for c in self.centers:
            keys = [k for k in case.active(d) if case.slots[k].center == c]
            pool = {t: len(vehicles[c, t]) for t in case.prices.capacity}
            projected = dict.fromkeys(pool, 0)
            if 1 < d < case.days:
                for kind in pool:
                    future = [
                        k for k in case.active(d + 1)
                        if case.slots[k].center == c and case.slots[k].kind == kind
                    ]
                    projected[kind] = sum(self.d2[d + 1][k] for k in future)
                    minimum = sum(case.slots[k].scheduled for k in future)
                    guaranteed = sum(hold.retained[k] for k in keys if case.slots[k].kind == kind)
                    pool[kind] = max(guaranteed, day_limit(streaks[c, kind], minimum))

            if d == 1:
                counts = Counter({(k, case.slots[k].kind): hold.retained[k] for k in keys})
                stats, event = [], None
            else:
                local = {k: signals[k] for k in keys}
                reserve = peak_reserve(case.prices, {t: streaks[c, t] for t in pool}, projected)
                local_hold = replace(
                    hold,
                    retained={k: hold.retained[k] for k in keys},
                    covered=hold.covered.intersection(keys),
                )
                local_cold = {k: self.cold_floor[k] for k in keys if k in self.cold_floor}
                job = CenterJob(
                    d, c, local, pool, local_hold, self.error, self.limit,
                    self.protect, self.fixed_types, reserve, local_cold
                )
                counts, stats, event = self._solve_center(job)

            self.report.stats.extend(stats)
            if event is not None:
                self.events.append(event)
            for (key, kind), n in sorted(counts.items()):
                route = replace(case.routes[key], kind=kind)
                for _ in range(n):
                    assignments.append(AssignedTrip(vehicles[c, kind].pop(), route))

        self.plan = DayPlan(d, d - 1, tuple(assignments))
        self.observed, self.trips, self.next_batch = {}, [], 0
        for a in self.plan.trips:
            self.locks.append({
                "day": d,
                "locked_on": d - 1,
                "vehicle": a.vehicle,
                "slot": a.route.slot,
                "route": a.route.name,
                "kind": a.route.kind,
            })

    def load(self, day: int, slot: int, batch: dict[Any, int]):
        self.trips.extend(
            execute_slot(
                self.case, self.plan, self.holds[day], slot, batch,
                self.report.stats, all_new=self.protect, enhanced=True
            )
        )
        self.observed.update(batch)
        self.next_batch += 1

    def close_day(self, day: int):
        after, cost, metrics = audit_day(
            self.case, self.vehicles, self.plan, self.holds[day],
            self.observed, self.trips, mixed=True
        )
        self.report.log_day(
            self.case, self.plan, self.holds[day], self.trips, self.vehicles, after, cost, metrics
        )
        # Update causal drift trackers on raw unaltered releases
        for idx, table in enumerate(self.issued):
            if not table:
                continue
            med, ratios = _line_residual(table, self.observed)
            if med is not None and ratios:
                self.bias_hist[idx].append(med)
                agree = sum(1 for x in ratios.values() if x * med > 0) / len(ratios)
                self.agree_hist[idx].append(agree)
        self.last_actual_level = _demand_level(self.case, self.observed)
        self.history.observe(self.case, self.observed, self.issued)
        self.vehicles = after

        for trip in self.trips:
            r = trip.route
            original = self.case.routes[r.key].kind
            if original != r.kind:
                self.changes.append({
                    "day": day,
                    "slot": r.slot,
                    "route": r.name,
                    "vehicle": trip.vehicle,
                    "original": original,
                    "selected": r.kind,
                    "cages": sum(trip.loads),
                    "capacity": self.case.prices.capacity[r.kind],
                    "cost": self.case.prices.trip(r),
                })
        self.plan, self.day = None, day

    def export(self, out_dir: Path, elapsed: float) -> dict[str, Any]:
        out_dir.mkdir(parents=True, exist_ok=True)
        write_table(out_dir / "d1_plan.csv", self.locks)
        write_table(
            out_dir / "changes.csv",
            self.changes,
            ["day", "slot", "route", "vehicle", "original", "selected", "cages", "capacity", "cost"],
        )
        write_table(out_dir / "events.csv", self.events, ["day", "center", "reason", "action"])
        write_table(out_dir / "signals.csv", self.issues)
        opts = {
            "strategy": self.strategy,
            "strategy_label": STRATEGY_LABELS[self.strategy],
            "fixed_types": self.fixed_types,
            "direct_only": self.direct_only,
            "use_drift_guard": self.use_drift_guard,
            "use_trough_guard": self.use_trough_guard,
            "independent_clock": True,
        }
        summary = self.report.export(
            out_dir,
            self.strategy,
            self.error,
            2,
            "deferred-pool",
            elapsed,
            None,
            delay_limit=self.max_extra,
            coupling=None,
            scenarios=False,
            oracle=False,
            candidate_limit=None,
            capacity_cuts=True,
            economic_screen=False,
            planning_backend="mixed-fleet-milp-maxflow",
            configuration_details=opts,
            time_limit=self.limit,
            run_provenance={"source": "linehaul-scheduler-app"},
        )
        summary = dict(
            summary,
            strategy=self.strategy,
            strategy_label=STRATEGY_LABELS[self.strategy],
            allow_combos=not self.direct_only,
            changed=len(self.changes),
            fallbacks=len(self.events),
            plan_timeouts=sum(r["status"] == 1 for r in self.report.stats),
            solver_failures=sum(r["status"] not in (0, 1) for r in self.report.stats),
        )
        (out_dir / "summary.json").write_text(
            json.dumps(summary, ensure_ascii=False, indent=2), encoding="utf-8"
        )
        return summary


def _run_fixed_baseline(
    case: Case,
    out_dir: Path,
    error_tier: int,
    progress_cb: Callable[[int, int, str, str], None] | None = None,
    cancel_event: threading.Event | None = None,
) -> dict[str, Any]:
    """Execute the baseline fixed direct schedule with full vehicle-level CSV exports."""
    t0 = perf_counter()
    actual_demand = ActualDemand(case)
    vehicles = case.vehicles.copy()
    report = Reports()
    locks: list[dict[str, Any]] = []
    ready = sorted({(s.ready, s.slot) for s in case.slots.values()})

    for day in range(1, case.days + 1):
        if cancel_event and cancel_event.is_set():
            raise JobCancelledError("用户取消了求解任务")
        if progress_cb:
            progress_cb(day, case.days, "solving", f"固定班次推演：第 {day}/{case.days} 天")

        hold = baseline_commitment(case, day)
        # Shortest-streak-first vehicle assignment honoring <=6 consecutive workdays
        available: dict[tuple[str, str], list[str]] = defaultdict(list)
        for v in sorted(vehicles.values(), key=lambda x: (x.streak, x.number), reverse=True):
            if v.streak < 6:
                available[v.center, v.kind].append(v.number)

        assignments = []
        for key in case.active(day):
            slot = case.slots[key]
            for _ in range(slot.scheduled):
                assignments.append(AssignedTrip(available[slot.center, slot.kind].pop(), case.routes[key]))

        plan = DayPlan(day, 0 if day == 1 else day - 1, tuple(assignments))
        for a in plan.trips:
            locks.append({
                "day": day,
                "locked_on": 0 if day == 1 else day - 1,
                "vehicle": a.vehicle,
                "slot": a.route.slot,
                "route": a.route.name,
                "kind": a.route.kind,
            })
        observed: dict[Any, int] = {}
        trips: list[Any] = []
        for minute, slot_id in ready:
            batch = actual_demand.reveal(day, slot_id, minute)
            trips.extend(execute_slot(case, plan, hold, slot_id, batch, report.stats, all_new=False, enhanced=True))
            observed.update(batch)

        after, cost, metrics = audit_day(case, vehicles, plan, hold, observed, trips, mixed=True)
        report.log_day(case, plan, hold, trips, vehicles, after, cost, metrics)
        vehicles = after

    elapsed = perf_counter() - t0
    out_dir.mkdir(parents=True, exist_ok=True)
    write_table(out_dir / "d1_plan.csv", locks)
    write_table(out_dir / "changes.csv", [], ["day", "slot", "route", "vehicle", "original", "selected", "cages", "capacity", "cost"])
    write_table(out_dir / "events.csv", [], ["day", "center", "reason", "action"])
    summary = report.export(
        out_dir,
        "fixed",
        error_tier,
        0,
        "fixed-baseline",
        elapsed,
        None,
        delay_limit=0,
        coupling=None,
        scenarios=False,
        oracle=False,
        candidate_limit=None,
        capacity_cuts=False,
        economic_screen=False,
        planning_backend="fixed-direct",
        configuration_details={"strategy": "fixed", "strategy_label": STRATEGY_LABELS["fixed"]},
        time_limit=0.0,
        run_provenance={"source": "linehaul-scheduler-app"},
    )
    summary = dict(
        summary,
        strategy="fixed",
        strategy_label=STRATEGY_LABELS["fixed"],
        allow_combos=False,
        changed=0,
        fallbacks=0,
        plan_timeouts=0,
        solver_failures=0,
    )
    (out_dir / "summary.json").write_text(
        json.dumps(summary, ensure_ascii=False, indent=2), encoding="utf-8"
    )
    return summary


def run_scheduling_job(
    case_dir: Path,
    out_dir: Path,
    *,
    strategy: str = "mixed_cost",
    error_tier: int = 10,
    max_extra: int | None = None,
    time_limit: float = 8.0,
    progress_cb: Callable[[int, int, str, str], None] | None = None,
    cancel_event: threading.Event | None = None,
) -> dict[str, Any]:
    """Run an end-to-end receding-horizon scheduling job plus 0.00-CNY independent audit."""
    t0 = perf_counter()
    case = load_case(case_dir)

    if strategy == "fixed":
        summary = _run_fixed_baseline(
            case, out_dir, error_tier, progress_cb=progress_cb, cancel_event=cancel_event
        )
    else:
        policy = LinehaulPolicyRunner(
            case,
            strategy=strategy,
            error_tier=error_tier,
            limit=time_limit,
            max_extra=max_extra,
        )
        book = ForecastBook(case, error_tier)
        with DemandStream(case) as market:
            policy.initialize(baseline_commitment(case, 1), baseline_commitment(case, 2))
            policy.issued = [
                {
                    (r["route"], r["slot"]): r["cages"]
                    for r in book.published(1, (0, DECISION_MINUTE))
                    if r["lead"] == 1
                }
            ]
            policy.d2[2] = {
                (r["route"], r["slot"]): r["cages"]
                for r in book.published(2, (0, DECISION_MINUTE))
            }

            for day in range(1, case.days + 1):
                if cancel_event and cancel_event.is_set():
                    raise JobCancelledError("用户取消了求解任务")

                if progress_cb:
                    progress_cb(
                        day,
                        case.days,
                        "solving",
                        f"第 {day}/{case.days} 天：执行 D0 最大流精确追索与日结校验",
                    )

                for minute, slot in policy.ready:
                    policy.load(day, slot, market.reveal(day, slot, minute))
                policy.close_day(day)

                if day == case.days:
                    break

                def release(lead: int):
                    return {
                        (r["route"], r["slot"]): r["cages"]
                        for r in book.published(day + lead, (day, DECISION_MINUTE))
                        if r["lead"] == lead
                    }

                if progress_cb:
                    progress_cb(
                        day,
                        case.days,
                        "planning",
                        f"第 {day}/{case.days} 天：求解第 {day + 1} 天 D-1 联合波次 MILP",
                    )

                if day + 2 <= case.days:
                    policy.register(day + 2, release(2))
                policy.lock(day + 1, release(1))

        summary = policy.export(out_dir, perf_counter() - t0)

    if progress_cb:
        progress_cb(case.days, case.days, "auditing", "正在执行 8 项规则 0.00 元独立结算审计...")

    audit_result = audit_run(out_dir, case_dir, mixed=True)
    summary["wall_seconds"] = round(perf_counter() - t0, 3)
    summary["audit_passed"] = bool(audit_result["passed"])
    summary["audit_summary"] = {
        "passed": audit_result["passed"],
        "total_cost": audit_result["total_cost"],
        "on_time_cage_rate": audit_result["on_time_cage_rate"],
        "violation_count": audit_result["violation_count"],
        "cost_differences": audit_result["cost_differences"],
    }
    (out_dir / "summary.json").write_text(
        json.dumps(summary, ensure_ascii=False, indent=2), encoding="utf-8"
    )
    return summary
