"""Parametric synthetic linehaul network & physical fleet generator.

Supports full real-world logistics degrees of freedom:
- Custom vehicle names, payload limits (tons), volumetric cage slots, average cage weight (kg)
  -> automatically computes effective cage capacity = min(volume_cap, floor(payload_tons*1000 / cage_kg))
  and tags each vehicle type as volume-limited (bulky parcel) or weight-limited (heavy freight).
- Custom highway speed (km/h), per-stop unloading minutes, fuel consumption (L/100km) for CO2 calculation.
- Custom hub count (1-10), stops per hub (4-12), horizon days (5-30), distance profile, fleet sizing,
  demand multiplier, volatility regimes, and full tariff rules.
"""

from __future__ import annotations

import csv
from datetime import date, timedelta
from itertools import combinations, permutations
import json
import math
from pathlib import Path
import random
import shutil
from typing import Any


DIESEL_CO2_KG_PER_LITER = 2.68

FLEET_PRESETS: dict[str, dict[str, Any]] = {
    "standard_30_14": {
        "label": "干线标配（30T 重卡 + 14T 中卡）",
        "large_name": "30T 干线重卡",
        "small_name": "14T 灵活中卡",
        "large_cap": 120,
        "large_payload_tons": 18.0,
        "large_rate": 6.0,
        "large_min": 1200,
        "large_fuel_l100km": 32.0,
        "small_cap": 60,
        "small_payload_tons": 8.0,
        "small_rate": 5.0,
        "small_min": 480,
        "small_fuel_l100km": 19.0,
    },
    "heavy_40_20": {
        "label": "城际重载（40T 牵引 + 20T 厢货）",
        "large_name": "40T 挂车牵引",
        "small_name": "20T 高栏厢货",
        "large_cap": 160,
        "large_payload_tons": 28.0,
        "large_rate": 7.5,
        "large_min": 1500,
        "large_fuel_l100km": 38.0,
        "small_cap": 80,
        "small_payload_tons": 14.0,
        "small_rate": 5.8,
        "small_min": 600,
        "small_fuel_l100km": 24.0,
    },
    "light_20_10": {
        "label": "轻快城际（20T 中卡 + 10T 轻卡）",
        "large_name": "20T 城际中卡",
        "small_name": "10T 轻快支线",
        "large_cap": 90,
        "large_payload_tons": 10.0,
        "large_rate": 5.2,
        "large_min": 900,
        "large_fuel_l100km": 24.0,
        "small_cap": 45,
        "small_payload_tons": 4.5,
        "small_rate": 4.2,
        "small_min": 380,
        "small_fuel_l100km": 15.0,
    },
}

DISTANCE_PROFILES: dict[str, tuple[float, float]] = {
    "short": (65.0, 120.0),
    "standard": (100.0, 185.0),
    "long": (155.0, 265.0),
}

TARIFF_ZH_LABELS: dict[tuple[str, str], tuple[str, str]] = {
    ("capacity", "30T"): ("主力大车有效装载上限", "综合车厢容积与载重量折算后的最大装笼数"),
    ("rate_per_km", "30T"): ("主力大车公里运价", "按实际行驶公里计费的单位运价"),
    ("min_trip_cost", "30T"): ("主力大车单趟保底价", "里程计费低于保底价时按保底结算"),
    ("capacity", "14T"): ("灵活小车有效装载上限", "综合车厢容积与载重量折算后的小车最大装笼数"),
    ("rate_per_km", "14T"): ("灵活小车公里运价", "小车按实际行驶公里计费的单位运价"),
    ("min_trip_cost", "14T"): ("灵活小车单趟保底价", "小车里程计费不足时的最低起步费"),
    ("outsourcing_multiplier", "通用"): ("应急外包费率倍率", "自有车装不下时临时外包车的运费倍率"),
    ("underload_threshold", "通用"): ("满载率考核底线", "自有车起运装载率低于此比例将计低载罚金"),
    ("underload_unit_cost", "通用"): ("低载损失罚金单价", "起运低于满载底线时每少装一笼的惩罚费"),
    ("overflow_unit_cost", "通用"): ("溢出装卸处置单价", "交由应急外包承运时每笼额外处置成本"),
    ("transfer_per_km", "通用"): ("跨中心空车调拨单价", "跨枢纽调度空闲车辆支援的每公里空驶成本"),
}


def compute_effective_capacity(
    vol_cap: int,
    payload_tons: float,
    cage_weight_kg: float,
    underload_threshold: float,
) -> dict[str, Any]:
    """Compute physical capacity under simultaneous volume (cages) & payload (tons) limits."""
    weight_cap = max(10, int(math.floor((payload_tons * 1000.0) / max(10.0, cage_weight_kg))))
    raw_eff = min(vol_cap, weight_cap)
    limiting = "weight" if weight_cap < vol_cap else "volume"

    # Keep effective_cap * underload_threshold exact integer for Theorem 1 exactness
    thr = round(round(underload_threshold * 20) / 20.0, 2)
    eff = raw_eff
    step = 10 if abs(round(thr * 10) - thr * 10) < 1e-4 else 20
    if abs(round(eff * thr) - eff * thr) > 1e-6:
        eff = max(20, (eff // step) * step)
        if abs(round(eff * thr) - eff * thr) > 1e-6:
            eff = max(20, (raw_eff // 20) * 20)

    loaded_tons = round((eff * cage_weight_kg) / 1000.0, 2)
    vol_util_pct = round(min(100.0, (eff / max(1, vol_cap)) * 100.0), 1)
    weight_util_pct = round(min(100.0, (loaded_tons / max(0.1, payload_tons)) * 100.0), 1)

    return {
        "vol_cap": vol_cap,
        "payload_tons": round(payload_tons, 1),
        "weight_cap": weight_cap,
        "effective_cap": eff,
        "limiting": limiting,
        "loaded_tons": loaded_tons,
        "vol_util_pct": vol_util_pct,
        "weight_util_pct": weight_util_pct,
    }


def _write_csv(path: Path, fieldnames: list[str], rows: list[dict[str, Any]]):
    path.parent.mkdir(parents=True, exist_ok=True)
    with path.open("w", encoding="utf-8-sig", newline="") as fh:
        w = csv.DictWriter(fh, fieldnames=fieldnames)
        w.writeheader()
        w.writerows(rows)


def _road_km(x1: float, y1: float, x2: float, y2: float) -> int:
    return max(12, int(round(math.hypot(x2 - x1, y2 - y1) * 1.12)))


def _drive_min(km: int, avg_speed_kmh: float) -> int:
    return max(8, int(round(km * 60.0 / max(30.0, avg_speed_kmh))))


def _active_on_day(pattern: str, day: int) -> bool:
    return pattern == "每日" or (pattern == "单日序" and day % 2 == 1) or (pattern == "双日序" and day % 2 == 0)


def generate_custom_case(target_dir: Path, config: dict[str, Any]) -> dict[str, Any]:
    """Generate a complete, valid 8-table scheduling case from high-freedom physical parameters."""
    if target_dir.exists():
        shutil.rmtree(target_dir)
    target_dir.mkdir(parents=True, exist_ok=True)

    hubs_count = max(1, min(10, int(config.get("hubs", 3))))
    lines_per_hub = max(4, min(12, int(config.get("lines_per_hub", 8))))
    days = max(5, min(30, int(config.get("days", 7))))
    seed = int(config.get("seed", 20260701))
    rng = random.Random(seed)

    dist_profile = str(config.get("distance_profile", "standard"))
    d_low, d_high = DISTANCE_PROFILES.get(dist_profile, (100.0, 185.0))
    alt_day_ratio = max(0.0, min(0.4, float(config.get("alt_day_ratio", 0.2))))
    large_line_ratio = max(0.35, min(0.85, float(config.get("large_line_ratio", 0.7))))
    outside_limit = max(2, min(6, int(config.get("outside_limit", 4))))

    # Physical vehicle parameters (names, volume cages, payload tons, cage kg, speed, unload, fuel)
    preset_id = str(config.get("fleet_preset", "standard_30_14"))
    preset = FLEET_PRESETS.get(preset_id, FLEET_PRESETS["standard_30_14"])

    large_name = str(config.get("large_name") or preset["large_name"]).strip()[:18]
    small_name = str(config.get("small_name") or preset["small_name"]).strip()[:18]
    cage_weight_kg = max(15.0, min(200.0, float(config.get("cage_weight_kg", 48.6))))
    avg_speed_kmh = max(40.0, min(100.0, float(config.get("avg_speed_kmh", 66.0))))
    large_speed_kmh = max(35.0, min(110.0, float(config.get("large_speed_kmh", 65.0))))
    small_speed_kmh = max(40.0, min(120.0, float(config.get("small_speed_kmh", 80.0))))
    day_dep_min = max(0, min(720, int(config.get("day_dep_min", 360))))
    night_dep_min = max(720, min(1320, int(config.get("night_dep_min", 1080))))
    day_congestion = max(0.45, min(1.15, float(config.get("day_congestion", 1.0))))
    night_congestion = max(0.45, min(1.15, float(config.get("night_congestion", 0.85))))
    day_sla_min = max(60, min(1440, int(config.get("day_sla_min", 570))))
    night_sla_min = max(780, min(1680, int(config.get("night_sla_min", 1290))))
    return_curfew_min = max(1200, min(1680, int(config.get("return_curfew_min", 1440))))
    late_penalty_per_min = max(0.0, min(200.0, float(config.get("late_penalty_per_min", 15.0))))
    unload_min = max(8, min(45, int(config.get("unload_min", 18))))
    stop_slas: dict[str, dict[str, int]] = {}

    large_vol_cap = max(60, min(240, int(config.get("large_cap", preset["large_cap"]))))
    small_vol_cap = max(30, min(large_vol_cap - 10, int(config.get("small_cap", preset["small_cap"]))))
    large_payload_tons = max(4.0, min(45.0, float(config.get("large_payload_tons", preset["large_payload_tons"]))))
    small_payload_tons = max(2.0, min(25.0, float(config.get("small_payload_tons", preset["small_payload_tons"]))))
    large_fuel_l100km = max(15.0, min(55.0, float(config.get("large_fuel_l100km", preset["large_fuel_l100km"]))))
    small_fuel_l100km = max(10.0, min(35.0, float(config.get("small_fuel_l100km", preset["small_fuel_l100km"]))))

    large_rate = max(1.0, float(config.get("large_rate", preset["large_rate"])))
    large_min = max(100.0, float(config.get("large_min", preset["large_min"])))
    small_rate = max(1.0, float(config.get("small_rate", preset["small_rate"])))
    small_min = max(80.0, float(config.get("small_min", preset["small_min"])))

    underload_threshold = max(0.5, min(0.85, float(config.get("underload_threshold", 0.7))))
    underload_threshold = round(round(underload_threshold * 20) / 20.0, 2)

    large_phys = compute_effective_capacity(large_vol_cap, large_payload_tons, cage_weight_kg, underload_threshold)
    small_phys = compute_effective_capacity(small_vol_cap, small_payload_tons, cage_weight_kg, underload_threshold)

    large_cap = large_phys["effective_cap"]
    small_cap = min(large_cap - 10, small_phys["effective_cap"])
    if small_cap < 20:
        small_cap = 20
        large_cap = max(40, large_cap)
    # Re-align both capacities cleanly to threshold integrality
    step = 10 if abs(round(underload_threshold * 10) - underload_threshold * 10) < 1e-4 else 20
    if abs(round(large_cap * underload_threshold) - large_cap * underload_threshold) > 1e-6:
        large_cap = max(40, (large_cap // step) * step)
    if abs(round(small_cap * underload_threshold) - small_cap * underload_threshold) > 1e-6:
        small_cap = max(20, (small_cap // step) * step)
    if small_cap >= large_cap:
        small_cap = max(20, large_cap - step)

    small_phys["effective_cap"] = small_cap
    large_phys["effective_cap"] = large_cap
    large_phys["loaded_tons"] = round((large_cap * cage_weight_kg) / 1000.0, 2)
    small_phys["loaded_tons"] = round((small_cap * cage_weight_kg) / 1000.0, 2)
    large_phys["vol_util_pct"] = round(min(100.0, (large_cap / max(1, large_vol_cap)) * 100.0), 1)
    small_phys["vol_util_pct"] = round(min(100.0, (small_cap / max(1, small_vol_cap)) * 100.0), 1)
    large_phys["weight_util_pct"] = round(min(100.0, (large_phys["loaded_tons"] / max(0.1, large_payload_tons)) * 100.0), 1)
    small_phys["weight_util_pct"] = round(min(100.0, (small_phys["loaded_tons"] / max(0.1, small_payload_tons)) * 100.0), 1)

    outsourcing_multiplier = max(1.1, min(3.0, float(config.get("outsourcing_multiplier", 1.5))))
    underload_unit_cost = max(0.0, float(config.get("underload_unit_cost", 9.0)))
    overflow_unit_cost = max(0.0, float(config.get("overflow_unit_cost", 12.0)))
    transfer_per_km = max(0.5, float(config.get("transfer_per_km", 3.2)))

    n_large_lines = max(2, min(lines_per_hub - 2, int(round(lines_per_hub * large_line_ratio))))
    n_small_lines = lines_per_hub - n_large_lines
    min_req_large = int(math.ceil(n_large_lines * 2 * 1.25)) + 2
    min_req_small = int(math.ceil(n_small_lines * 2 * 1.25)) + 2
    large_fleet_per_hub = max(min_req_large, int(config.get("large_fleet_per_hub", max(18, min_req_large))))
    small_fleet_per_hub = max(min_req_small, int(config.get("small_fleet_per_hub", max(10, min_req_small))))

    demand_mult = max(0.5, min(2.0, float(config.get("demand_multiplier", 1.0))))
    regime = str(config.get("scenario_regime", "promo"))
    promo_mult = max(1.3, min(3.0, float(config.get("promo_multiplier", 2.2))))
    error_tier = int(config.get("error_tier", 10))
    if error_tier not in (5, 10, 20):
        error_tier = 10

    promo_days: set[int] = set()
    trough_days: set[int] = set()
    if regime in ("promo", "peak_drop", "tidal"):
        if days >= 15:
            promo_days = {min(9, days - 2), min(10, days - 1), min(24, days - 1)}
            trough_days = {4, min(18, days - 2)}
        else:
            promo_days = {max(3, days - 2)}
            trough_days = {min(4, days - 1)} if regime == "peak_drop" else set()
            if regime == "peak_drop":
                promo_days = {max(3, days - 3)}
                trough_days = {max(4, days - 2)}

    # 1. Write 08_费率参数.csv (effective capacities derived from volume & payload dual constraints)
    tariff_rows = [
        {"参数编码": "capacity", "车型": "30T", "数值": str(large_cap), "单位": "笼/车", "说明": f"{large_name}有效上限（体积{large_vol_cap}笼/载重{large_payload_tons}吨）"},
        {"参数编码": "rate_per_km", "车型": "30T", "数值": f"{large_rate:.1f}", "单位": "元/车公里", "说明": f"{large_name}按公里计费单价"},
        {"参数编码": "min_trip_cost", "车型": "30T", "数值": f"{large_min:.0f}", "单位": "元/车趟", "说明": f"{large_name}单趟起步保底价"},
        {"参数编码": "capacity", "车型": "14T", "数值": str(small_cap), "单位": "笼/车", "说明": f"{small_name}有效上限（体积{small_vol_cap}笼/载重{small_payload_tons}吨）"},
        {"参数编码": "rate_per_km", "车型": "14T", "数值": f"{small_rate:.1f}", "单位": "元/车公里", "说明": f"{small_name}按公里计费单价"},
        {"参数编码": "min_trip_cost", "车型": "14T", "数值": f"{small_min:.0f}", "单位": "元/车趟", "说明": f"{small_name}单趟起步保底价"},
        {"参数编码": "outsourcing_multiplier", "车型": "通用", "数值": f"{outsourcing_multiplier:.2f}", "单位": "倍", "说明": TARIFF_ZH_LABELS[("outsourcing_multiplier", "通用")][1]},
        {"参数编码": "underload_threshold", "车型": "通用", "数值": f"{underload_threshold:.2f}", "单位": "比例", "说明": TARIFF_ZH_LABELS[("underload_threshold", "通用")][1]},
        {"参数编码": "underload_unit_cost", "车型": "通用", "数值": f"{underload_unit_cost:.1f}", "单位": "元/笼", "说明": TARIFF_ZH_LABELS[("underload_unit_cost", "通用")][1]},
        {"参数编码": "overflow_unit_cost", "车型": "通用", "数值": f"{overflow_unit_cost:.1f}", "单位": "元/笼", "说明": TARIFF_ZH_LABELS[("overflow_unit_cost", "通用")][1]},
        {"参数编码": "transfer_per_km", "车型": "通用", "数值": f"{transfer_per_km:.1f}", "单位": "元/车公里", "说明": TARIFF_ZH_LABELS[("transfer_per_km", "通用")][1]},
    ]
    _write_csv(target_dir / "08_费率参数.csv", ["参数编码", "车型", "数值", "单位", "说明"], tariff_rows)

    physics_meta = {
        "vehicle_names": {"30T": large_name, "14T": small_name},
        "cage_weight_kg": round(cage_weight_kg, 1),
        "avg_speed_kmh": round(avg_speed_kmh, 1),
        "unload_min": unload_min,
        "fuel_l100km": {"30T": round(large_fuel_l100km, 1), "14T": round(small_fuel_l100km, 1)},
        "large_physics": large_phys,
        "small_physics": small_phys,
        "distance_profile": dist_profile,
        "regime": regime,
        "time_rules": {
            "large_speed_kmh": round(large_speed_kmh, 1),
            "small_speed_kmh": round(small_speed_kmh, 1),
            "day_dep_min": day_dep_min,
            "night_dep_min": night_dep_min,
            "day_congestion": round(day_congestion, 2),
            "night_congestion": round(night_congestion, 2),
            "day_sla_min": day_sla_min,
            "night_sla_min": night_sla_min,
            "return_curfew_min": return_curfew_min,
            "late_penalty_per_min": round(late_penalty_per_min, 1),
            "stop_slas": stop_slas,
        },
    }
    (target_dir / "physics_meta.json").write_text(
        json.dumps(physics_meta, ensure_ascii=False, indent=2), encoding="utf-8"
    )

    # 2. Build hubs & linehauls — either from user custom_network or parametric generator
    slot_rows: list[dict[str, Any]] = []
    line_coords: dict[str, tuple[float, float]] = {}
    line_meta: dict[str, dict[str, Any]] = {}
    hub_display_names: dict[str, str] = {}
    stop_display_names: dict[str, str] = {}
    hub_coords: dict[str, tuple[float, float]] = {}
    hub_fleet_cfg: dict[str, dict[str, int]] = {}
    pair_overrides: dict[tuple[str, str], int] = {}
    slack_budget = 95

    custom_net = config.get("custom_network")
    use_custom_net = (
        isinstance(custom_net, dict)
        and bool(custom_net.get("hubs"))
        and bool(custom_net.get("stops"))
    )

    if use_custom_net:
        hub_names: list[str] = []
        raw_hubs = list(custom_net.get("hubs") or [])[:10]
        for h_idx, h in enumerate(raw_hubs, start=1):
            hid = str(h.get("id") or f"H{h_idx:02d}").strip().upper()
            if hid in hub_display_names:
                hid = f"H{h_idx:02d}"
            hub_names.append(hid)
            hub_display_names[hid] = str(h.get("name") or hid).strip()[:16]
            hub_coords[hid] = (float(h.get("x", 0.0)), float(h.get("y", 0.0)))
            hub_fleet_cfg[hid] = {
                "30T": max(2, int(h.get("large_fleet", large_fleet_per_hub))),
                "14T": max(2, int(h.get("small_fleet", small_fleet_per_hub))),
            }

        for ov in (custom_net.get("pair_distance_overrides") or []):
            try:
                a = str(ov.get("from", "")).strip()
                b = str(ov.get("to", "")).strip()
                dkm = max(10, min(400, int(round(float(ov.get("distance_km", 0))))))
                if a and b and a != b:
                    pair_overrides[(a, b)] = dkm
                    pair_overrides[(b, a)] = dkm
            except (TypeError, ValueError):
                continue

        hub_set = set(hub_names)
        per_hub_seq: dict[str, int] = {h: 0 for h in hub_names}
        used_line_ids: set[str] = set()
        raw_stops = list(custom_net.get("stops") or [])[:120]
        for s in raw_stops:
            hub = str(s.get("hub_id") or "").strip().upper()
            if hub not in hub_set:
                continue
            per_hub_seq[hub] += 1
            h_num = hub_names.index(hub) + 1
            seq = per_hub_seq[hub]
            line_id = str(s.get("id") or f"L{h_num:02d}{seq:02d}").strip()
            if not line_id or line_id in used_line_ids:
                line_id = f"L{h_num:02d}{seq:02d}"
            used_line_ids.add(line_id)

            stop_name = str(s.get("name") or line_id).strip()[:16]
            stop_display_names[line_id] = stop_name
            kind = "14T" if str(s.get("vehicle_type")) == "14T" else "30T"
            km = max(15, min(360, int(round(float(s.get("distance_km", 100))))))
            s_day_sla = int(s["day_sla_min"]) if s.get("day_sla_min") is not None else day_sla_min
            s_night_sla = int(s["night_sla_min"]) if s.get("night_sla_min") is not None else night_sla_min
            stop_slas[line_id] = {"day_sla_min": s_day_sla, "night_sla_min": s_night_sla}
            eff_spd = (small_speed_kmh if kind == "14T" else large_speed_kmh) * day_congestion
            solver_day_dep = max(180, min(600, day_dep_min))
            solver_pm_dep = max(780, min(1020, night_dep_min - 60))
            max_drv = max(25, (1440 - solver_pm_dep - unload_min) // 2 - 5)
            drv = max(12, min(max_drv, _drive_min(km, eff_spd)))

            raw_freq = str(s.get("frequency") or "每日").strip()
            cal = raw_freq if raw_freq in ("每日", "单日序", "双日序") else "每日"
            ref_am = max(5, min(300, int(round(float(s.get("am_cages", 60)) * demand_mult))))
            ref_pm = max(5, min(300, int(round(float(s.get("pm_cages", 65)) * demand_mult))))
            stop_peak = max(1.0, min(3.5, float(s.get("peak_multiplier", promo_mult))))

            sx = float(s.get("x", 0.0))
            sy = float(s.get("y", 0.0))
            line_coords[line_id] = (sx, sy)
            line_meta[line_id] = {
                "hub": hub,
                "kind": kind,
                "km": km,
                "drive": drv,
                "calendar": cal,
                "refs": {1: ref_am, 2: ref_pm},
                "peak_mult": stop_peak,
                "day_sla_min": s_day_sla,
                "night_sla_min": s_night_sla,
            }

            for slot_id, (ready, dep) in ((1, (max(0, solver_day_dep - 30), solver_day_dep)), (2, (solver_pm_dep - 30, solver_pm_dep))):
                ddl = min(1410, dep + drv + unload_min + slack_budget)
                slot_rows.append({
                    "线路": line_id,
                    "班次": slot_id,
                    "中心": hub,
                    "目的地": stop_name,
                    "车型": kind,
                    "班期": cal,
                    "备货完成分钟": ready,
                    "发车分钟": dep,
                    "最晚卸毕分钟": ddl,
                    "直达公里": km,
                    "直达驾驶分钟": drv,
                    "卸货分钟": unload_min,
                    "常态参考笼量": ref_am if slot_id == 1 else ref_pm,
                    "预排自有车": 1,
                    "应急外包上限辆": outside_limit,
                })

        if not slot_rows:
            raise ValueError("自定义路网中没有任何有效站点，请至少保留 1 个中心和 1 个站点。")
        hub_names = [h for h in hub_names if per_hub_seq.get(h, 0) > 0]
        hubs_count = len(hub_names)
        lines_total = len(line_meta)
    else:
        hub_names = [f"H{h:02d}" for h in range(1, hubs_count + 1)]
        for h_idx, hub in enumerate(hub_names):
            hub_display_names[hub] = hub
            hub_coords[hub] = (h_idx * 90.0, 0.0)
            hub_fleet_cfg[hub] = {"30T": large_fleet_per_hub, "14T": small_fleet_per_hub}
            frac = h_idx / max(1, hubs_count - 1) if hubs_count > 1 else 0.5
            base_dist = d_low + frac * (d_high - d_low)
            n_alt = int(round(n_large_lines * alt_day_ratio))

            for j in range(1, lines_per_hub + 1):
                is_large = j <= n_large_lines
                kind = "30T" if is_large else "14T"
                line_id = f"L{h_idx + 1:02d}{j:02d}"
                dest_id = f"D{h_idx + 1:02d}{j:02d}"

                cluster_idx = (j - 1) if is_large else (j - n_large_lines - 1)
                cluster_n = n_large_lines if is_large else n_small_lines
                base_ang = (0.35 if is_large else 2.2) + (cluster_idx / max(1, cluster_n)) * 0.65
                rad = (base_dist if is_large else base_dist * 0.72) * rng.uniform(0.84, 1.14)
                sx = rad * math.cos(base_ang)
                sy = rad * math.sin(base_ang)
                km = _road_km(0.0, 0.0, sx, sy)
                drv = _drive_min(km, avg_speed_kmh)
                max_drv = (1440 - 840 - unload_min) // 2 - 5
                if drv > max_drv:
                    drv = max(15, max_drv)
                    km = max(15, int(round(drv * avg_speed_kmh / 60.0)))

                cal = ("单日序" if j % 2 == 1 else "双日序") if (is_large and (n_large_lines - j) < n_alt) else "每日"
                cap_here = large_cap if is_large else small_cap
                ref_am = max(10, int(round(cap_here * rng.uniform(0.50, 0.76) * demand_mult)))
                ref_pm = max(10, int(round(ref_am * rng.uniform(1.06, 1.14))))

                line_coords[line_id] = (sx, sy)
                stop_display_names[line_id] = dest_id
                line_meta[line_id] = {
                    "hub": hub, "kind": kind, "km": km, "drive": drv,
                    "calendar": cal, "refs": {1: ref_am, 2: ref_pm}, "peak_mult": promo_mult,
                }

                for slot_id, (ready, dep) in ((1, (330, 360)), (2, (810, 840))):
                    ddl = min(1410, dep + drv + unload_min + slack_budget)
                    slot_rows.append({
                        "线路": line_id,
                        "班次": slot_id,
                        "中心": hub,
                        "目的地": dest_id,
                        "车型": kind,
                        "班期": cal,
                        "备货完成分钟": ready,
                        "发车分钟": dep,
                        "最晚卸毕分钟": ddl,
                        "直达公里": km,
                        "直达驾驶分钟": drv,
                        "卸货分钟": unload_min,
                        "常态参考笼量": ref_am if slot_id == 1 else ref_pm,
                        "预排自有车": 1,
                        "应急外包上限辆": outside_limit,
                    })
        lines_total = len(line_meta)

    physics_meta["hub_display_names"] = hub_display_names
    physics_meta["stop_display_names"] = stop_display_names
    physics_meta["time_rules"]["stop_slas"] = stop_slas
    (target_dir / "physics_meta.json").write_text(
        json.dumps(physics_meta, ensure_ascii=False, indent=2), encoding="utf-8"
    )

    _write_csv(
        target_dir / "01_线路班次.csv",
        [
            "线路", "班次", "中心", "目的地", "车型", "班期",
            "备货完成分钟", "发车分钟", "最晚卸毕分钟", "直达公里",
            "直达驾驶分钟", "卸货分钟", "常态参考笼量", "预排自有车", "应急外包上限辆",
        ],
        slot_rows,
    )

    # 3. Multi-stop consolidation templates using custom avg_speed_kmh & unload_min
    combo_rows: list[dict[str, Any]] = []
    for h_idx, hub in enumerate(hub_names):
        cid = 1
        for kind in ("30T", "14T"):
            hub_kind_lines = [ln for ln, m in sorted(line_meta.items()) if m["hub"] == hub and m["kind"] == kind]
            for size in (2, 3):
                for subset in combinations(hub_kind_lines, size):
                    best_order = None
                    best_dist = 10**9
                    for perm in permutations(subset):
                        legs = [line_meta[perm[0]]["km"]]
                        for a, b in zip(perm, perm[1:]):
                            leg_km = pair_overrides.get((a, b)) or _road_km(*line_coords[a], *line_coords[b])
                            legs.append(leg_km)
                        tot_km = sum(legs)
                        if tot_km >= best_dist:
                            continue
                        kind_spd = (small_speed_kmh if kind == "14T" else large_speed_kmh) * day_congestion
                        drvs = [line_meta[perm[0]]["drive"]] + [_drive_min(d, kind_spd) for d in legs[1:]]
                        elapsed = 0
                        offsets = []
                        ok = True
                        for ln_i, d_i in zip(perm, drvs):
                            elapsed += d_i + unload_min
                            extra = elapsed - (line_meta[ln_i]["drive"] + unload_min)
                            stop_sla_i = line_meta[ln_i].get("day_sla_min", day_sla_min)
                            if (
                                extra > 60
                                or (day_dep_min + elapsed) > stop_sla_i
                                or 840 + elapsed > min(1410, 840 + line_meta[ln_i]["drive"] + unload_min + slack_budget)
                            ):
                                ok = False
                                break
                            offsets.append(elapsed)
                        back_off = elapsed + line_meta[perm[-1]]["drive"]
                        if ok and 840 + back_off <= 1440:
                            best_dist = tot_km
                            best_order = (perm, legs, drvs, offsets, tot_km, back_off)
                    if best_order:
                        perm, legs, drvs, offsets, tot_km, back_off = best_order
                        combo_rows.append({
                            "组合": f"P{h_idx + 1:02d}{cid:02d}",
                            "始发中心": hub,
                            "车型": kind,
                            "依次线路": "|".join(perm),
                            "各段公里": "|".join(map(str, legs)),
                            "各段驾驶分钟": "|".join(map(str, drvs)),
                            "各站卸毕距发车分钟": "|".join(map(str, offsets)),
                            "计费公里": tot_km,
                            "回到始发中心距发车分钟": back_off,
                        })
                        cid += 1
                        if cid > 22:
                            break
                if cid > 22:
                    break

    _write_csv(
        target_dir / "02_串点候选.csv",
        ["组合", "始发中心", "车型", "依次线路", "各段公里", "各段驾驶分钟", "各站卸毕距发车分钟", "计费公里", "回到始发中心距发车分钟"],
        combo_rows,
    )

    # 4. Inter-hub corridors
    transfer_rows: list[dict[str, Any]] = []
    for i in range(len(hub_names) - 1):
        a, b = hub_names[i], hub_names[i + 1]
        if use_custom_net:
            km = max(20, min(180, _road_km(*hub_coords[a], *hub_coords[b])))
            drv = min(115, _drive_min(km, avg_speed_kmh))
        else:
            km = 30 + i * 8
            drv = _drive_min(km, avg_speed_kmh)
        transfer_rows.append({"调出中心": a, "调入中心": b, "空驶公里": km, "空驶分钟": drv, "调拨出发分钟": 240, "最晚调入分钟": 360})
        transfer_rows.append({"调出中心": b, "调入中心": a, "空驶公里": km, "空驶分钟": drv, "调拨出发分钟": 240, "最晚调入分钟": 360})
    _write_csv(
        target_dir / "03_空车调拨.csv",
        ["调出中心", "调入中心", "空驶公里", "空驶分钟", "调拨出发分钟", "最晚调入分钟"],
        transfer_rows,
    )

    # 5. Actual demand & forecasts
    start_dt = date(2026, 6, 1)
    actual_rows: list[dict[str, Any]] = []
    fc_rows: list[dict[str, Any]] = []
    lock_rows: list[dict[str, Any]] = []

    err_scale = error_tier / 100.0
    for d in range(1, days + 1):
        wd = (start_dt + timedelta(days=d - 1)).weekday()
        day_mult = 0.78 if wd >= 5 else 1.0
        if d in promo_days:
            day_mult = promo_mult
        elif d in trough_days:
            day_mult = 0.55

        for line_id, m in sorted(line_meta.items()):
            if not _active_on_day(m["calendar"], d):
                continue
            hub_mult = 1.0
            if regime == "tidal":
                h_num = int(m["hub"][1:])
                hub_mult = 1.35 if h_num % 2 == 0 else 0.75

            for slot_id in (1, 2):
                ref = m["refs"][slot_id]
                eff_day_mult = m.get("peak_mult", promo_mult) if d in promo_days else day_mult
                act_q = max(4, int(round(ref * eff_day_mult * hub_mult * rng.uniform(0.90, 1.12))))
                actual_rows.append({"日序": d, "线路": line_id, "班次": slot_id, "实际笼量": act_q})

                if d in (1, 2):
                    lock_rows.append({
                        "目标日序": d,
                        "线路": line_id,
                        "班次": slot_id,
                        "期初已承诺自有车数": 1,
                        "锁定状态": "增减均已锁定" if d == 1 else "仅减车已锁定",
                    })

                for lead in (1, 2):
                    bias = 0.12 if regime == "over_bias" else (-0.12 if regime == "under_bias" else 0.0)
                    if regime == "peak_drop" and d in trough_days:
                        pred_q = max(4, int(round(ref * m.get("peak_mult", promo_mult) * 0.75 * rng.uniform(0.92, 1.08))))
                    else:
                        noise = rng.uniform(-err_scale, err_scale) + bias
                        pred_q = max(4, int(round(act_q * (1.0 + noise))))
                    fc_rows.append({
                        "目标日序": d,
                        "提前天数": lead,
                        "发布日序": d - lead,
                        "线路": line_id,
                        "班次": slot_id,
                        "预测笼量": pred_q,
                    })

    _write_csv(target_dir / "04_实际需求.csv", ["日序", "线路", "班次", "实际笼量"], actual_rows)
    for fname in ("05_需求预测.csv", "05_预测_05%.csv", "05_预测_10%.csv", "05_预测_20%.csv"):
        _write_csv(target_dir / fname, ["目标日序", "提前天数", "发布日序", "线路", "班次", "预测笼量"], fc_rows)
    _write_csv(target_dir / "07_期初锁定班次.csv", ["目标日序", "线路", "班次", "期初已承诺自有车数", "锁定状态"], lock_rows)

    # 6. Fleet initial state (per-hub safe minimums so both vehicle types always exist)
    fleet_rows: list[dict[str, Any]] = []
    for hub in hub_names:
        hub_lines_here = [m for m in line_meta.values() if m["hub"] == hub]
        n_l = sum(1 for m in hub_lines_here if m["kind"] == "30T")
        n_s = sum(1 for m in hub_lines_here if m["kind"] == "14T")
        safe_l = max(6, int(math.ceil(max(1, n_l) * 2.5)) + 2)
        safe_s = max(6, int(math.ceil(max(1, n_s) * 2.5)) + 2)
        cnt_l = max(safe_l, hub_fleet_cfg.get(hub, {}).get("30T", large_fleet_per_hub))
        cnt_s = max(safe_s, hub_fleet_cfg.get(hub, {}).get("14T", small_fleet_per_hub))
        for kind, count in (("30T", cnt_l), ("14T", cnt_s)):
            for idx in range(1, count + 1):
                streak = idx % 5
                hist = [0] * (6 - streak) + [1] * streak
                fleet_rows.append({
                    "车辆": f"{hub}-{kind}-{idx:02d}",
                    "车型": kind,
                    "第1天初中心": hub,
                    "日序-5出勤": hist[0],
                    "日序-4出勤": hist[1],
                    "日序-3出勤": hist[2],
                    "日序-2出勤": hist[3],
                    "日序-1出勤": hist[4],
                    "日序0出勤": hist[5],
                })
    _write_csv(
        target_dir / "06_车辆期初.csv",
        ["车辆", "车型", "第1天初中心", "日序-5出勤", "日序-4出勤", "日序-3出勤", "日序-2出勤", "日序-1出勤", "日序0出勤"],
        fleet_rows,
    )

    (target_dir / "calendar.json").write_text(
        json.dumps({"days": days, "start_date": start_dt.isoformat()}, indent=2), encoding="utf-8"
    )

    return {
        "hubs": hubs_count,
        "lines": lines_total,
        "days": days,
        "templates": len(combo_rows),
        "vehicles": len(fleet_rows),
        "promo_days": sorted(promo_days),
        "trough_days": sorted(trough_days),
        "error_tier": error_tier,
        "physics": physics_meta,
    }
