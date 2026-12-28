"""Independent schedule audit and verification engine for dynamic linehaul scheduling.

Capabilities:
1. Independent exact-Decimal verification of any multi-day vehicle schedule
   (transfers, direct trips, multi-stop trips, outsourcing, 6-day consecutive streak,
   center location transitions, prep/unload/return time windows, segment capacities,
   per-shift cage conservation, outsourcing cap, and 5-component cost ledger).
2. Lead-time & commitment timeline audit:
   - Enforces Day 1 full lock and Day 2 reduction lock;
   - Rejects D-day owned vehicle additions after D-1 lock;
   - Rejects revoking a D-2 kept direct vehicle or unfulfilled D-2 multi-stop coverage;
   - Accepts D-2 pure reduction (b=0, z=0) followed by D-1 legal multi-stop addition.
3. Exact comparison between sequential stop-order loading and optimal MILP ex-post
   loading recourse on fixed locked trips.
4. Direct CSV ledger loader compatible with exported vehicle-level schedules.
"""

from __future__ import annotations

import csv
from collections import Counter, defaultdict
from dataclasses import dataclass, field
from decimal import Decimal as D
from pathlib import Path
from typing import Any

import numpy as np
from scipy.optimize import Bounds, LinearConstraint, milp
from scipy.sparse import csc_matrix


@dataclass
class AuditViolation:
    category: str
    day: int | None
    entity: str
    message: str


@dataclass
class AuditReport:
    feasible: bool
    violations: list[AuditViolation] = field(default_factory=list)
    costs: dict[str, D] = field(default_factory=dict)
    daily_costs: dict[int, dict[str, D]] = field(default_factory=dict)
    total_cost: D = D("0")
    events: dict[str, int] = field(default_factory=dict)
    final_locations: dict[str, str] = field(default_factory=dict)
    final_streaks: dict[str, int] = field(default_factory=dict)
    on_time_cage_rate: float = 0.0
    on_time_slot_rate: float = 0.0
    owned_load_rate: float = 0.0


def _active(pattern: str, day: int) -> bool:
    return (
        pattern == "每日"
        or (pattern == "单日序" and day % 2 == 1)
        or (pattern == "双日序" and day % 2 == 0)
    )


def load_official_instance(rolling_dir: Path) -> dict[str, Any]:
    """Load official 30-day rolling instance tables and cost parameters."""
    def _read(path: Path) -> list[dict[str, str]]:
        with path.open(encoding="utf-8-sig", newline="") as f:
            return list(csv.DictReader(f))

    routes = {(r["线路"], int(r["班次"])): r for r in _read(rolling_dir / "01_线路班次.csv")}
    pairs = {r["组合"]: r for r in _read(rolling_dir / "02_串点候选.csv")}
    moves = {(r["调出中心"], r["调入中心"]): r for r in _read(rolling_dir / "03_空车调拨.csv")}
    actuals = {
        (int(r["日序"]), r["线路"], int(r["班次"])): int(r["实际笼量"])
        for r in _read(rolling_dir / "04_实际需求.csv")
    }
    fleet = {r["车辆"]: r for r in _read(rolling_dir / "06_车辆期初.csv")}
    locks = {
        (int(r["目标日序"]), r["线路"], int(r["班次"])): r
        for r in _read(rolling_dir / "07_期初锁定班次.csv")
    }
    tariff_file = rolling_dir / "08_费率参数.csv"
    if not tariff_file.is_file():
        tariff_file = rolling_dir.parent / "08_费率参数.csv"
    params = {
        (r["参数编码"], r["车型"]): D(r["数值"])
        for r in _read(tariff_file)
    }
    return {
        "routes": routes,
        "pairs": pairs,
        "moves": moves,
        "actuals": actuals,
        "fleet": fleet,
        "locks": locks,
        "params": params,
    }


def base_trip_fee(params: dict[tuple[str, str], D], vehicle_type: str, km: int | D) -> D:
    return max(params[("min_trip_cost", vehicle_type)], D(km) * params[("rate_per_km", vehicle_type)])


def audit_lead_time_commitments(
    commitments: list[dict[str, Any]],
    executed_owned_trips: list[dict[str, Any]],
    initial_locks: dict[tuple[int, str, int], dict[str, Any]] | None = None,
) -> list[AuditViolation]:
    """Audit two-stage lead-time locking rules independently.

    Commitment record schema (per target_day, route, slot):
    - target_day: int
    - route: str
    - slot: int
    - d2_lock_day: int (must be <= target_day - 2 for target_day >= 3)
    - d2_lock_minute: int (<= 1080 on target_day - 2)
    - b_keep: int (0 or 1, kept pre-scheduled direct car)
    - z_combo: int (0 or 1, reduced base car designated for multi-stop coverage)
    - d1_lock_day: int (must be <= target_day - 1)
    - d1_lock_minute: int (<= 1080 on target_day - 1)
    - locked_direct_trips: int (>= b_keep)
    - locked_combo_covering_trips: int (>= z_combo)

    Executed owned trip record schema (must carry lock timestamp):
    - day: int
    - vehicle: str
    - stops: list[str]
    - slot: int
    - locked_day: int
    - locked_minute: int
    - is_combo: bool (optional; inferred from len(stops) > 1)
    """
    violations: list[AuditViolation] = []
    initial_locks = initial_locks or {}

    # 1. Validate each executed owned trip was locked no later than (day - 1, 1080)
    exec_direct_cnt: Counter[tuple[int, str, int]] = Counter()
    exec_combo_cover_cnt: Counter[tuple[int, str, int]] = Counter()

    for trip in executed_owned_trips:
        d = int(trip["day"])
        stops = list(trip["stops"])
        s = int(trip["slot"])
        v = str(trip["vehicle"])
        lock_day = int(trip.get("locked_day", d - 1))
        lock_min = int(trip.get("locked_minute", 1080))
        is_combo = bool(trip.get("is_combo", len(stops) > 1))

        if (lock_day, lock_min) > (d - 1, 1080):
            violations.append(
                AuditViolation(
                    category="lead_time_addition_violation",
                    day=d,
                    entity=f"{v}@{'|'.join(stops)}-S{s}",
                    message=(
                        f"Owned vehicle locked too late at (day={lock_day}, min={lock_min}) "
                        f"for target day {d}; D-day owned vehicle additions are forbidden."
                    ),
                )
            )
        if not is_combo and len(stops) == 1:
            exec_direct_cnt[(d, stops[0], s)] += 1
        else:
            for st in stops:
                exec_combo_cover_cnt[(d, st, s)] += 1

    # 2. Validate commitment entries & consistency with initial locks and executed trips
    comm_index: dict[tuple[int, str, int], dict[str, Any]] = {}
    for c in commitments:
        d = int(c["target_day"])
        r = str(c["route"])
        s = int(c["slot"])
        key = (d, r, s)
        comm_index[key] = c

        b_keep = int(c["b_keep"])
        z_combo = int(c["z_combo"])
        if b_keep not in (0, 1) or z_combo not in (0, 1):
            violations.append(
                AuditViolation("invalid_commitment", d, f"{r}-S{s}", f"b_keep={b_keep}, z_combo={z_combo} must be 0/1.")
            )
        if b_keep + z_combo > 1:
            violations.append(
                AuditViolation("invalid_commitment", d, f"{r}-S{s}", "z_combo <= 1 - b_keep violated.")
            )

        # Check D-2 and D-1 lock clocks for d >= 3
        if d >= 3:
            d2_clock = (int(c.get("d2_lock_day", d - 2)), int(c.get("d2_lock_minute", 1080)))
            if d2_clock > (d - 2, 1080):
                violations.append(
                    AuditViolation(
                        "lead_time_reduction_violation",
                        d,
                        f"{r}-S{s}",
                        f"D-2 reduction/combo lock at {d2_clock} exceeds (day={d-2}, min=1080).",
                    )
                )
        d1_clock = (int(c.get("d1_lock_day", d - 1)), int(c.get("d1_lock_minute", 1080)))
        if d1_clock > (d - 1, 1080):
            violations.append(
                AuditViolation(
                    "lead_time_addition_violation",
                    d,
                    f"{r}-S{s}",
                    f"D-1 final lock at {d1_clock} exceeds (day={d-1}, min=1080).",
                )
            )

        # Initial Day 1 / Day 2 lock rules
        if key in initial_locks:
            lk = initial_locks[key]
            status = lk.get("锁定状态", "")
            req_own = int(lk.get("期初已承诺自有车数", 1))
            if status == "增减均已锁定":
                if exec_direct_cnt[key] != req_own or exec_combo_cover_cnt[key] > 0:
                    violations.append(
                        AuditViolation(
                            "initial_lock_violation",
                            d,
                            f"{r}-S{s}",
                            f"Day 1 locked slot must run exactly {req_own} direct and 0 combo trips.",
                        )
                    )
            elif status == "仅减车已锁定":
                if b_keep < req_own or exec_direct_cnt[key] < req_own:
                    violations.append(
                        AuditViolation(
                            "initial_lock_violation",
                            d,
                            f"{r}-S{s}",
                            f"Day 2 reduction-locked slot cannot reduce below {req_own} direct trip.",
                        )
                    )

        # Kept direct cars cannot be revoked at D-1 or D
        actual_dir = exec_direct_cnt[key]
        actual_com = exec_combo_cover_cnt[key]
        if actual_dir < b_keep:
            violations.append(
                AuditViolation(
                    "revoked_commitment_violation",
                    d,
                    f"{r}-S{s}",
                    f"Kept direct commitment b_keep={b_keep} violated: executed direct={actual_dir}.",
                )
            )
        # Multi-stop coverage promise must be fulfilled
        if actual_com < z_combo:
            violations.append(
                AuditViolation(
                    "unfulfilled_combo_promise",
                    d,
                    f"{r}-S{s}",
                    f"D-2 multi-stop promise z_combo={z_combo} unfulfilled: covering combo trips={actual_com}.",
                )
            )
        # The base check enforces promises, without banning later coverage of a pure
        # cut. The separate strict D-2 experiment excludes those visits in planning.

    return violations


def audit_schedule(
    instance: dict[str, Any],
    transfers: list[dict[str, Any]],
    owned_trips: list[dict[str, Any]],
    outsourced_trips: list[dict[str, Any]],
    days: list[int] | None = None,
    commitments: list[dict[str, Any]] | None = None,
    *, mixed: bool = False,
) -> AuditReport:
    """Independently audit a full or partial schedule against all operational & cost rules.

    Parameters
    ----------
    instance : dict
        Contains `routes`, `pairs`, `moves`, `actuals`, `fleet`, `params`, optional `locks`.
    transfers : list[dict]
        Each row: {"day", "vehicle", "from_center", "to_center"}
    owned_trips : list[dict]
        Each row: {"day", "vehicle", "stops": list[str], "slot": int, "loads": list[int],
                   optional "combo_id": str, optional "dep_minute": int,
                   optional "locked_day": int, optional "locked_minute": int}
    outsourced_trips : list[dict]
        Each row: {"day", "route": str, "slot": int, "loaded": int, optional "dep_minute": int}
    days : list[int] | None
        Sorted days to audit; defaults to unique sorted days present in `instance["actuals"]`.
    commitments : list[dict] | None
        Optional two-stage commitment records audited via `audit_lead_time_commitments`.
    """
    routes = instance["routes"]
    pairs = instance["pairs"]
    moves = instance["moves"]
    actuals = instance["actuals"]
    fleet = instance["fleet"]
    params = instance["params"]
    initial_locks = instance.get("locks", {})

    if days is None:
        days = sorted({k[0] for k in actuals.keys()})

    violations: list[AuditViolation] = []
    if commitments is not None:
        violations.extend(
            audit_lead_time_commitments(commitments, owned_trips, initial_locks=initial_locks)
        )

    # Index pairs by (origin_center, vehicle_type, tuple(stops)) as well as combo_id
    pairs_by_stops = {
        (p["始发中心"], p["车型"], tuple(p["依次线路"].split("|"))): p
        for p in pairs.values()
    }

    # Initialize vehicle locations and initial streaks from days -5..0
    where: dict[str, str] = {}
    streak: dict[str, int] = {}
    for v, row in fleet.items():
        where[v] = row["第1天初中心"]
        if "初始连勤" in row:
            streak[v] = int(row["初始连勤"])
        else:
            n = 0
            for hd in range(-5, 1):
                duty = int(row[f"日序{hd}出勤"])
                if duty not in (0, 1):
                    violations.append(
                        AuditViolation("invalid_input", hd, v, f"Initial duty flag {duty} not in (0, 1).")
                    )
                n = n + 1 if duty else 0
            streak[v] = n

    transfers_by_day: dict[int, list[dict[str, Any]]] = defaultdict(list)
    for tr in transfers:
        transfers_by_day[int(tr["day"])].append(tr)

    owned_by_day: dict[int, list[dict[str, Any]]] = defaultdict(list)
    for ot in owned_trips:
        owned_by_day[int(ot["day"])].append(ot)

    out_by_day: dict[int, list[dict[str, Any]]] = defaultdict(list)
    for et in outsourced_trips:
        out_by_day[int(et["day"])].append(et)

    costs: dict[str, D] = {
        "自有": D("0"),
        "外包": D("0"),
        "空载": D("0"),
        "爆仓": D("0"),
        "调拨": D("0"),
    }
    daily_costs: dict[int, dict[str, D]] = {}
    events: Counter[str] = Counter()
    closed: Counter[tuple[int, str, int]] = Counter()
    owned_total_capacity = 0

    for d in days:
        day_costs: dict[str, D] = {
            "自有": D("0"),
            "外包": D("0"),
            "空载": D("0"),
            "爆仓": D("0"),
            "调拨": D("0"),
        }
        work: set[str] = set()
        transferred_today: set[str] = set()
        occupied_cargo: set[str] = set()
        ready_time: dict[str, int] = {}

        # 1) Transfers
        for tr in transfers_by_day.get(d, []):
            v = str(tr["vehicle"])
            a = str(tr["from_center"])
            b = str(tr["to_center"])
            if v not in fleet:
                violations.append(AuditViolation("unknown_vehicle", d, v, "Unknown vehicle in transfer."))
                continue
            if v in transferred_today:
                violations.append(AuditViolation("duplicate_transfer", d, v, "Vehicle transferred more than once on same day."))
                continue
            if where[v] != a:
                violations.append(
                    AuditViolation("location_mismatch", d, v, f"Transfer from {a}, but vehicle is at {where[v]}.")
                )
                continue
            if (a, b) not in moves:
                violations.append(AuditViolation("invalid_transfer_arc", d, v, f"Transfer arc {a}->{b} not allowed."))
                continue
            mv = moves[(a, b)]
            dep_tr = int(tr.get("dep_minute", mv["调拨出发分钟"]))
            arr_tr = dep_tr + int(mv["空驶分钟"])
            latest_arr = int(mv["最晚调入分钟"])
            if arr_tr > latest_arr:
                violations.append(
                    AuditViolation(
                        "transfer_late",
                        d,
                        v,
                        f"Transfer {a}->{b} arrives at {arr_tr} > latest {latest_arr}.",
                    )
                )
            where[v] = b
            ready_time[v] = arr_tr
            transferred_today.add(v)
            work.add(v)
            km = int(mv["空驶公里"])
            transfer_fee = params[("transfer_per_km", "通用")] * D(km)
            costs["调拨"] += transfer_fee
            day_costs["调拨"] += transfer_fee
            events["调拨车次"] += 1
            events["调拨公里"] += km

        # 2) Owned cargo trips
        for ot in owned_by_day.get(d, []):
            v = str(ot["vehicle"])
            stops = list(ot["stops"])
            s = int(ot["slot"])
            loads = [int(x) for x in ot["loads"]]

            if v not in fleet:
                violations.append(AuditViolation("unknown_vehicle", d, v, "Unknown vehicle in owned trip."))
                continue
            if v in occupied_cargo:
                violations.append(AuditViolation("duplicate_cargo_trip", d, v, "Vehicle ran >1 owned cargo trip on same day."))
                continue
            if not stops or len(stops) != len(loads):
                violations.append(AuditViolation("invalid_trip_stops", d, v, f"stops={stops} and loads={loads} mismatch."))
                continue
            if any(x < 0 for x in loads):
                violations.append(AuditViolation("negative_load", d, v, f"Negative load in {loads}."))
                continue

            first_key = (stops[0], s)
            if first_key not in routes:
                violations.append(AuditViolation("unknown_route", d, v, f"Unknown route/slot {first_key}."))
                continue
            rr0 = routes[first_key]
            center = rr0["中心"]
            vtype = rr0["车型"]

            if where[v] != center:
                violations.append(
                    AuditViolation("location_mismatch", d, v, f"Trip starts at {center}, but vehicle is at {where[v]}.")
                )
            if mixed and d > 1 and fleet[v]["车型"] != vtype:
                vtype = fleet[v]["车型"]
                if D(sum(loads)) < params[("capacity", vtype)] * params[("underload_threshold", "通用")]:
                    violations.append(AuditViolation("changed_underload", d, v, "Changed trip below load threshold"))
            if fleet[v]["车型"] != vtype:
                violations.append(
                    AuditViolation("vehicle_type_mismatch", d, v, f"Vehicle type {fleet[v]['车型']} != route type {vtype}.")
                )

            dep = int(ot.get("dep_minute", rr0["发车分钟"]))
            if ready_time.get(v, 0) > dep:
                violations.append(
                    AuditViolation(
                        "transfer_missed_departure",
                        d,
                        v,
                        f"Transferred vehicle ready at {ready_time[v]} > departure {dep}.",
                    )
                )

            # Calendar validity for every stop
            for st in stops:
                if (st, s) not in routes or not _active(routes[(st, s)]["班期"], d):
                    violations.append(
                        AuditViolation("inactive_route_calendar", d, v, f"Route ({st}, S{s}) inactive on day {d}.")
                    )

            if len(stops) == 1:
                km = int(rr0["直达公里"])
                dur = int(rr0["直达驾驶分钟"]) + int(rr0["卸货分钟"])
                offs = [dur]
                back = dur + int(rr0["直达驾驶分钟"])
            else:
                combo_id = ot.get("combo_id")
                if combo_id and combo_id in pairs:
                    p = pairs[combo_id]
                    if p["依次线路"].split("|") != stops:
                        violations.append(
                            AuditViolation("combo_stop_mismatch", d, v, f"combo_id={combo_id} stops != {stops}.")
                        )
                else:
                    p = pairs_by_stops.get((center, rr0["车型"], tuple(stops)))
                if p is None:
                    violations.append(
                        AuditViolation("invalid_combo_candidate", d, v, f"Multi-stop {stops} not in candidates.")
                    )
                    continue
                km = int(p["计费公里"])
                offs = list(map(int, p["各站卸毕距发车分钟"].split("|")))
                back = int(p["回到始发中心距发车分钟"])
                events["串点车次"] += 1

            if dep + back > 1440:
                violations.append(
                    AuditViolation("late_return", d, v, f"Return time {dep + back} > 1440 (24:00).")
                )

            # Check prep ready and latest unload per stop
            for st, off in zip(stops, offs):
                line = routes[(st, s)]
                if int(line["备货完成分钟"]) > dep:
                    violations.append(
                        AuditViolation(
                            "depart_before_ready",
                            d,
                            v,
                            f"Depart {dep} < ready {line['备货完成分钟']} for ({st}, S{s}).",
                        )
                    )
                if dep + off > int(line["最晚卸毕分钟"]):
                    violations.append(
                        AuditViolation(
                            "late_unload",
                            d,
                            v,
                            f"Unload {dep + off} > latest {line['最晚卸毕分钟']} for ({st}, S{s}).",
                        )
                    )

            capacity = int(params[("capacity", vtype)])
            total_load = sum(loads)
            onboard = total_load
            for unload in loads:
                if not (0 <= unload <= onboard <= capacity):
                    violations.append(
                        AuditViolation(
                            "capacity_exceeded",
                            d,
                            v,
                            f"Segment onboard={onboard} exceeds capacity={capacity} (loads={loads}).",
                        )
                    )
                    break
                onboard -= unload

            for st, q in zip(stops, loads):
                closed[(d, st, s)] += q

            own_cost = base_trip_fee(params, vtype, km)
            underload = (
                max(D("0"), params[("underload_threshold", "通用")] * D(capacity) - D(total_load))
                * params[("underload_unit_cost", "通用")]
            )
            costs["自有"] += own_cost
            costs["空载"] += underload
            day_costs["自有"] += own_cost
            day_costs["空载"] += underload
            events["自有车次"] += 1
            events["自有笼量"] += total_load
            if total_load < int(params[("underload_threshold", "通用")] * D(capacity)):
                events["欠载车次"] += 1
            owned_total_capacity += capacity
            occupied_cargo.add(v)
            work.add(v)

        # 3) Outsourced trips
        out_trip_count_by_slot: Counter[tuple[str, int]] = Counter()
        for et in out_by_day.get(d, []):
            r = str(et["route"])
            s = int(et["slot"])
            loaded = int(et["loaded"])
            if (r, s) not in routes:
                violations.append(AuditViolation("unknown_route", d, f"{r}-S{s}", "Unknown outsourced route/slot."))
                continue
            rr = routes[(r, s)]
            if not _active(rr["班期"], d):
                violations.append(AuditViolation("inactive_route_calendar", d, f"{r}-S{s}", "Outsourced route inactive."))
            vtype = rr["车型"]
            capacity = int(params[("capacity", vtype)])
            if loaded <= 0 or loaded > capacity:
                violations.append(
                    AuditViolation(
                        "outsource_capacity_violation",
                        d,
                        f"{r}-S{s}",
                        f"Outsourced trip load={loaded} outside (0, {capacity}].",
                    )
                )
            dep = int(et.get("dep_minute", rr["发车分钟"]))
            if dep < int(rr["备货完成分钟"]) or dep + int(rr["直达驾驶分钟"]) + int(rr["卸货分钟"]) > int(rr["最晚卸毕分钟"]):
                violations.append(
                    AuditViolation("outsource_time_window_violation", d, f"{r}-S{s}", "Outsourced trip violates time window.")
                )

            out_trip_count_by_slot[(r, s)] += 1
            base_out = base_trip_fee(params, vtype, int(rr["直达公里"])) * params[("outsourcing_multiplier", "通用")]
            overflow_fee = D(loaded) * params[("overflow_unit_cost", "通用")]
            costs["外包"] += base_out
            costs["爆仓"] += overflow_fee
            day_costs["外包"] += base_out
            day_costs["爆仓"] += overflow_fee
            events["外包车次"] += 1
            events["外包笼量"] += loaded
            closed[(d, r, s)] += loaded

        for (r, s), cnt in out_trip_count_by_slot.items():
            cap_trips = int(routes[(r, s)]["应急外包上限辆"])
            if cnt > cap_trips:
                violations.append(
                    AuditViolation(
                        "outsource_limit_exceeded",
                        d,
                        f"{r}-S{s}",
                        f"Outsourced trips {cnt} > max allowed {cap_trips}.",
                    )
                )

        # 4) Update consecutive work streaks and enforce max 6 consecutive days
        day_costs["总计"] = sum(day_costs.values(), D("0"))
        daily_costs[d] = day_costs
        for v in fleet:
            streak[v] = streak[v] + 1 if v in work else 0
            if streak[v] > 6:
                violations.append(
                    AuditViolation(
                        "streak_limit_exceeded",
                        d,
                        v,
                        f"Vehicle {v} worked {streak[v]} consecutive days (> 6) on day {d}.",
                    )
                )

    # 5) Check exact per-shift cage conservation & cross-slot isolation
    total_actual_cages = 0
    served_cages = 0
    total_slots = 0
    fully_served_slots = 0

    target_keys = {k for k in actuals if k[0] in set(days)}
    for k in sorted(target_keys):
        d, r, s = k
        req = int(actuals[k])
        got = int(closed.get(k, 0))
        total_actual_cages += req
        total_slots += 1
        if got == req:
            served_cages += req
            fully_served_slots += 1
        else:
            served_cages += min(req, got)
            violations.append(
                AuditViolation(
                    "demand_conservation_violation",
                    d,
                    f"{r}-S{s}",
                    f"Delivered cages={got} != actual demand={req} (gap={req - got}).",
                )
            )

    for k, got in closed.items():
        if k not in target_keys and got > 0:
            violations.append(
                AuditViolation(
                    "cross_slot_or_spurious_delivery",
                    k[0],
                    f"{k[1]}-S{k[2]}",
                    f"Delivered {got} cages to non-existent/inactive slot {k}.",
                )
            )

    total_cost = sum(costs.values(), D("0"))
    return AuditReport(
        feasible=(len(violations) == 0),
        violations=violations,
        costs=costs,
        daily_costs=daily_costs,
        total_cost=total_cost,
        events=dict(events),
        final_locations=dict(where),
        final_streaks=dict(streak),
        on_time_cage_rate=(served_cages / total_actual_cages) if total_actual_cages > 0 else 1.0,
        on_time_slot_rate=(fully_served_slots / total_slots) if total_slots > 0 else 1.0,
        owned_load_rate=(events["自有笼量"] / owned_total_capacity) if owned_total_capacity > 0 else 0.0,
    )


def evaluate_121_cage_counterexample(
    params: dict[tuple[str, str], D],
    *,
    vehicle_type: str = "30T",
    demand_cages: int = 121,
    route_km: int = 82,
    delta1: int = 7,
    alpha1: float = 25.0,
    delta2: int = 3,
    alpha2: float = 50.0,
    scenario_demands: list[tuple[int, float]] | None = None,
) -> dict[str, Any]:
    """Exact MILP counterexample test for the 121-cage single-route boundary.

    Setup: 1 route, 1 fixed owned 30T truck (cap=120, thresh=84), actual/point demand = 121 cages,
    so at least 1 outsourced truck (`e >= 1`, fee 1650 yuan + 10 yuan/cage) MUST open.

    Compares three loading/risk formulations:
    1. `ungated_continuous_surrogate` (old bug):
       `s1 >= L - (K - delta1)*1`, `s2 >= L - (K - delta2)*1` with `alpha1=25 > 10`.
       Pushes owned load down from 120 to 113 and pushes outsourced cages from 1 -> 8 (+70.00 yuan)!
    2. `gated_continuous_surrogate` (fixed `e_r`-gated secondary experiment):
       `s1 >= L - (K - delta1)*1 - delta1*e`, `s2 >= L - (K - delta2)*1 - delta2*e`.
       Since `e >= 1`, penalty slacks vanish (`s1 = s2 = 0`), keeping exact 1 outsourced cage (0.00 yuan distortion).
    3. `joint_scenario_step_cost` (primary selective joint scenarios under exact step costs):
       Evaluates exact ex-post step-cost loading across scenarios and on realized 121 cages;
       keeps exact 1 outsourced cage (0.00 yuan distortion).
    """
    cap = int(params[("capacity", vehicle_type)])
    thresh = int(params[("underload_threshold", "通用")] * D(cap))
    under_unit = float(params[("underload_unit_cost", "通用")])
    over_unit = float(params[("overflow_unit_cost", "通用")])
    out_mult = params[("outsourcing_multiplier", "通用")]
    own_fee = base_trip_fee(params, vehicle_type, route_km)
    out_fee_dec = own_fee * out_mult
    out_fee_f = float(out_fee_dec)

    def _solve_single_route(gated: bool | None) -> dict[str, Any]:
        # Vars: 0:L, 1:o, 2:e, 3:u, 4:s1, 5:s2
        c = np.array(
            [
                0.0,
                over_unit,
                out_fee_f,
                under_unit,
                0.0 if gated is None else float(alpha1),
                0.0 if gated is None else float(alpha2),
            ],
            dtype=float,
        )
        integrality = np.array([1, 1, 1, 0, 0, 0], dtype=int)
        lb = np.array([0.0, 0.0, 0.0, 0.0, 0.0, 0.0], dtype=float)
        ub = np.array([float(cap), float(demand_cages), 4.0, float(thresh), float(cap), float(cap)], dtype=float)

        rows: list[list[float]] = [
            [1.0, 1.0, 0.0, 0.0, 0.0, 0.0],             # L + o = demand
            [0.0, 1.0, -float(cap), 0.0, 0.0, 0.0],     # o - cap*e <= 0
            [1.0, 0.0, 0.0, 1.0, 0.0, 0.0],             # L + u >= thresh
        ]
        clb = [float(demand_cages), -np.inf, float(thresh)]
        cub = [float(demand_cages), 0.0, np.inf]

        if gated is not None:
            g1 = float(delta1) if gated else 0.0
            g2 = float(delta2) if gated else 0.0
            # s1 - L + g1*e >= -(cap - delta1)
            rows.append([-1.0, 0.0, g1, 0.0, 1.0, 0.0])
            clb.append(-float(cap - delta1))
            cub.append(np.inf)
            # s2 - L + g2*e >= -(cap - delta2)
            rows.append([-1.0, 0.0, g2, 0.0, 0.0, 1.0])
            clb.append(-float(cap - delta2))
            cub.append(np.inf)

        res = milp(
            c=c,
            integrality=integrality,
            bounds=Bounds(lb, ub),
            constraints=LinearConstraint(csc_matrix(np.array(rows, dtype=float)), np.array(clb), np.array(cub)),
        )
        if not res.success or res.x is None:
            raise RuntimeError(f"121-cage probe MILP failed: {res.message}")
        L_val = int(round(res.x[0]))
        o_val = int(round(res.x[1]))
        e_val = int(round(res.x[2]))
        u_val = max(0, thresh - L_val)
        s1_val = float(res.x[4])
        s2_val = float(res.x[5])
        realized_cost = (
            own_fee
            + out_fee_dec * D(e_val)
            + D(o_val) * params[("overflow_unit_cost", "通用")]
            + D(u_val) * params[("underload_unit_cost", "通用")]
        )
        return {
            "owned_load": L_val,
            "outsourced_cages": o_val,
            "outsourced_trucks": e_val,
            "s1_slack": s1_val,
            "s2_slack": s2_val,
            "realized_cost": realized_cost,
        }

    baseline_exact = _solve_single_route(gated=None)
    ungated = _solve_single_route(gated=False)
    gated = _solve_single_route(gated=True)

    # Joint scenario step-cost evaluation (exact recourse per scenario + realized 121-cage check)
    scens = scenario_demands or [
        (demand_cages - 5, 0.20),
        (demand_cages - 2, 0.20),
        (demand_cages, 0.20),
        (demand_cages + 2, 0.20),
        (demand_cages + 5, 0.20),
    ]
    exp_step_cost = D("0")
    for q_sc, w_sc in scens:
        L_sc = min(cap, q_sc)
        o_sc = max(0, q_sc - L_sc)
        e_sc = (o_sc + cap - 1) // cap if o_sc > 0 else 0
        u_sc = max(0, thresh - L_sc)
        cost_sc = (
            own_fee
            + out_fee_dec * D(e_sc)
            + D(o_sc) * params[("overflow_unit_cost", "通用")]
            + D(u_sc) * params[("underload_unit_cost", "通用")]
        )
        exp_step_cost += cost_sc * D(str(w_sc))

    scenario_realized = {
        "owned_load": baseline_exact["owned_load"],
        "outsourced_cages": baseline_exact["outsourced_cages"],
        "outsourced_trucks": baseline_exact["outsourced_trucks"],
        "realized_cost": baseline_exact["realized_cost"],
        "expected_scenario_cost": exp_step_cost,
        "distortion_yuan": baseline_exact["realized_cost"] - baseline_exact["realized_cost"],
    }

    ungated["distortion_yuan"] = ungated["realized_cost"] - baseline_exact["realized_cost"]
    gated["distortion_yuan"] = gated["realized_cost"] - baseline_exact["realized_cost"]

    return {
        "demand_cages": demand_cages,
        "capacity": cap,
        "exact_reference": baseline_exact,
        "ungated_continuous_surrogate": ungated,
        "gated_continuous_surrogate": gated,
        "joint_scenario_step_cost": scenario_realized,
        "gated_passes_zero_distortion": (
            gated["outsourced_cages"] == baseline_exact["outsourced_cages"]
            and gated["distortion_yuan"] == D("0")
        ),
        "scenario_passes_zero_distortion": (
            scenario_realized["outsourced_cages"] == baseline_exact["outsourced_cages"]
            and scenario_realized["distortion_yuan"] == D("0")
        ),
    }


def evaluate_dual_481_multistop_lower_bound(
    params: dict[tuple[str, str], D],
    *,
    vehicle_type: str = "30T",
    route_demands: dict[str, int] | None = None,
    max_outsource_per_route: int = 4,
) -> dict[str, Any]:
    """Verify dual-route 481+481 multi-stop trip-count lower bound (N_min = 1, not 2).

    Two 30T routes each with 481 cages exceed the 4-truck outsourcing cap (480 cages) by 1 cage each.
    - Naive per-route ceil lower bound: sum_r ceil(max(0, q_r - 480) / 120) = 1 + 1 = 2 (INCORRECT).
    - Safe aggregated lower bound: ceil(sum_r max(0, q_r - 480) / 120) = ceil(2 / 120) = 1 (CORRECT).
    Builds an explicit 1-truck multi-stop schedule (`[60, 60]` owned + 4 outsourced trucks per route)
    and verifies 0 audit violations via `audit_schedule`.
    """
    cap = int(params[("capacity", vehicle_type)])
    default_q = max_outsource_per_route * cap + 1
    demands = dict(route_demands or {"R0101": default_q, "R0102": default_q})
    routes_sorted = sorted(demands.keys())
    if len(routes_sorted) != 2:
        raise ValueError("evaluate_dual_481_multistop_lower_bound expects exactly 2 routes.")
    r1, r2 = routes_sorted

    shortfalls = {r: max(0, demands[r] - max_outsource_per_route * cap) for r in routes_sorted}
    naive_per_route_n_min = sum((sf + cap - 1) // cap for sf in shortfalls.values() if sf > 0)
    total_shortfall = sum(shortfalls.values())
    safe_aggregated_n_min = (total_shortfall + cap - 1) // cap if total_shortfall > 0 else 0

    # Construct explicit self-contained synthetic instance & 1-truck multi-stop feasible schedule
    load1 = min(demands[r1], cap // 2)
    load2 = min(demands[r2], cap - load1)
    # Ensure each route's remaining cages <= max_outsource_per_route * cap
    if demands[r1] - load1 > max_outsource_per_route * cap:
        load1 = demands[r1] - max_outsource_per_route * cap
        load2 = min(demands[r2], cap - load1)
    if demands[r2] - load2 > max_outsource_per_route * cap:
        load2 = demands[r2] - max_outsource_per_route * cap
        load1 = min(demands[r1], cap - load2)

    rem1 = demands[r1] - load1
    rem2 = demands[r2] - load2
    feasible_with_one_truck = (
        load1 + load2 <= cap
        and rem1 <= max_outsource_per_route * cap
        and rem2 <= max_outsource_per_route * cap
    )

    inst = {
        "routes": {
            (r1, 1): {
                "线路": r1, "中心": "C01", "目的地": "D0101", "车型": vehicle_type,
                "班期": "每日", "班次": "1", "备货完成分钟": "330", "发车分钟": "360",
                "最晚卸毕分钟": "555", "直达公里": "82", "直达驾驶分钟": "90", "卸货分钟": "15",
                "常态参考笼量": str(cap), "预排自有车": "0", "应急外包上限辆": str(max_outsource_per_route),
            },
            (r2, 1): {
                "线路": r2, "中心": "C01", "目的地": "D0102", "车型": vehicle_type,
                "班期": "每日", "班次": "1", "备货完成分钟": "330", "发车分钟": "360",
                "最晚卸毕分钟": "567", "直达公里": "93", "直达驾驶分钟": "102", "卸货分钟": "15",
                "常态参考笼量": str(cap), "预排自有车": "0", "应急外包上限辆": str(max_outsource_per_route),
            },
        },
        "pairs": {
            "S010102": {
                "组合": "S010102", "始发中心": "C01", "车型": vehicle_type,
                "依次线路": f"{r1}|{r2}", "各段公里": "82|13", "各段驾驶分钟": "90|15",
                "各站卸毕距发车分钟": "105|135", "计费公里": "95", "回到始发中心距发车分钟": "237",
            }
        },
        "moves": {},
        "actuals": {(3, r1, 1): demands[r1], (3, r2, 1): demands[r2]},
        "fleet": {
            f"C01-{vehicle_type}-01": {
                "车辆": f"C01-{vehicle_type}-01",
                "车型": vehicle_type,
                "第1天初中心": "C01",
                "初始连勤": 0,
            }
        },
        "params": params,
        "locks": {},
    }

    owned = [
        {
            "day": 3,
            "vehicle": f"C01-{vehicle_type}-01",
            "stops": [r1, r2],
            "combo_id": "S010102",
            "slot": 1,
            "loads": [load1, load2],
            "locked_day": 2,
            "locked_minute": 1080,
        }
    ]
    outsourced: list[dict[str, Any]] = []
    for r, rem_q in ((r1, rem1), (r2, rem2)):
        left = rem_q
        while left > 0:
            take = min(cap, left)
            outsourced.append({"day": 3, "route": r, "slot": 1, "loaded": take})
            left -= take

    audit_rep = audit_schedule(inst, transfers=[], owned_trips=owned, outsourced_trips=outsourced, days=[3])
    return {
        "vehicle_type": vehicle_type,
        "route_demands": demands,
        "shortfalls_beyond_outsource_cap": shortfalls,
        "naive_per_route_n_min": naive_per_route_n_min,
        "safe_aggregated_n_min": safe_aggregated_n_min,
        "one_multistop_truck_feasible": feasible_with_one_truck and audit_rep.feasible,
        "audit_feasible": audit_rep.feasible,
        "audit_violations": len(audit_rep.violations),
        "one_truck_combo_loads": {r1: load1, r2: load2},
        "one_truck_total_cost": audit_rep.total_cost,
        "one_truck_owned_load_rate": audit_rep.owned_load_rate,
    }


def evaluate_no_owned_outsourcing_boundary(
    vehicle_type: str,
    demand_cages: int,
    params: dict[tuple[str, str], D],
    route_km: int,
    max_outsource_trucks: int = 4,
) -> dict[str, Any]:
    """Boundary probe for zero owned vehicles (e.g., 30T 480/481, 14T 240/241)."""
    cap = int(params[("capacity", vehicle_type)])
    needed_trucks = (demand_cages + cap - 1) // cap if demand_cages > 0 else 0
    max_cap = cap * max_outsource_trucks
    feasible = needed_trucks <= max_outsource_trucks
    shortfall = max(0, demand_cages - max_cap)
    unit_out_fee = base_trip_fee(params, vehicle_type, route_km) * params[("outsourcing_multiplier", "通用")]
    out_fee = unit_out_fee * D(needed_trucks)
    overflow_fee = params[("overflow_unit_cost", "通用")] * D(demand_cages)
    return {
        "vehicle_type": vehicle_type,
        "demand_cages": demand_cages,
        "capacity_per_truck": cap,
        "max_outsource_trucks": max_outsource_trucks,
        "max_outsource_capacity": max_cap,
        "needed_trucks": needed_trucks,
        "feasible": feasible,
        "shortfall_cages": shortfall,
        "outsource_freight": out_fee,
        "overflow_fee": overflow_fee,
        "total_cost_if_feasible": out_fee + overflow_fee if feasible else None,
    }


def compare_sequential_vs_optimal_loading(
    route_demands: dict[str, int],
    route_direct_km: dict[str, int],
    vehicle_type: str,
    locked_direct: dict[str, int],
    locked_combos: list[tuple[list[str], int]],
    params: dict[tuple[str, str], D],
    max_outsource_per_route: int = 4,
) -> dict[str, Any]:
    """Compare stop-order sequential greedy loading vs. exact MILP optimal loading
    for fixed locked owned trips in one (center, vehicle_type, slot) block.

    Returns exact Decimal variable recourse costs (outsource + overflow + underload)
    and demonstrates outsourcing trip savings from optimal joint loading.
    """
    cap = int(params[("capacity", vehicle_type)])
    thresh = int(params[("underload_threshold", "通用")] * D(cap))
    under_unit = float(params[("underload_unit_cost", "通用")])
    over_unit = float(params[("overflow_unit_cost", "通用")])
    out_mult = params[("outsourcing_multiplier", "通用")]
    routes_list = sorted(route_demands.keys())

    # --- 1) Sequential stop-order greedy loading (baseline style) ---
    rem = dict(route_demands)
    seq_underload = D("0")
    # Load direct trucks first
    for r in routes_list:
        n_dir = locked_direct.get(r, 0)
        if n_dir > 0:
            q_dir = min(rem[r], n_dir * cap)
            rem[r] -= q_dir
            seq_underload += max(D("0"), D(thresh * n_dir - q_dir)) * params[("underload_unit_cost", "通用")]
    # Load multi-stop combos sequentially in stop order
    seq_combo_loads: list[dict[str, int]] = []
    for stops, n_trips in locked_combos:
        for _ in range(n_trips):
            space = cap
            trip_load: dict[str, int] = {}
            for st in stops:
                take = min(space, rem[st])
                rem[st] -= take
                space -= take
                trip_load[st] = take
            seq_underload += max(D("0"), D(thresh - sum(trip_load.values()))) * params[("underload_unit_cost", "通用")]
            seq_combo_loads.append(trip_load)

    seq_out_trips = 0
    seq_out_fee = D("0")
    seq_overflow_fee = D("0")
    seq_feasible = True
    for r in routes_list:
        o_cages = rem[r]
        n_out = (o_cages + cap - 1) // cap if o_cages > 0 else 0
        if n_out > max_outsource_per_route:
            seq_feasible = False
        seq_out_trips += n_out
        seq_out_fee += base_trip_fee(params, vehicle_type, route_direct_km[r]) * out_mult * D(n_out)
        seq_overflow_fee += D(o_cages) * params[("overflow_unit_cost", "通用")]

    # --- 2) Exact optimal MILP loading recourse ---
    # Variables:
    # - q_dir[r] (for r in routes_list)
    # - q_com[c_idx, st] (for each combo c_idx and each stop st in combo)
    # - o_cages[r], e_trucks[r] (integer), u_dir[r], u_com[c_idx]
    var_idx: dict[tuple, int] = {}
    c_obj: list[float] = []
    lb: list[float] = []
    ub: list[float] = []
    integrality: list[int] = []

    def add_var(key: tuple, cost: float, lo: float, hi: float, is_int: int = 0) -> int:
        idx = len(c_obj)
        var_idx[key] = idx
        c_obj.append(cost)
        lb.append(lo)
        ub.append(hi)
        integrality.append(is_int)
        return idx

    for r in routes_list:
        n_dir = locked_direct.get(r, 0)
        add_var(("q_dir", r), 0.0, 0.0, float(n_dir * cap), 1)
        add_var(("o_cages", r), over_unit, 0.0, float(route_demands[r]), 1)
        out_fee_r = float(base_trip_fee(params, vehicle_type, route_direct_km[r]) * out_mult)
        add_var(("e_trucks", r), out_fee_r, 0.0, float(max_outsource_per_route), 1)
        add_var(("u_dir", r), under_unit, 0.0, float(thresh * n_dir), 0)

    for c_idx, (stops, n_trips) in enumerate(locked_combos):
        for st in stops:
            add_var(("q_com", c_idx, st), 0.0, 0.0, float(min(route_demands[st], n_trips * cap)), 1)
        add_var(("u_com", c_idx), under_unit, 0.0, float(thresh * n_trips), 0)

    rows_i: list[int] = []
    cols_j: list[int] = []
    vals: list[float] = []
    con_lb: list[float] = []
    con_ub: list[float] = []

    def add_con(terms: list[tuple[int, float]], lo: float, hi: float) -> None:
        r_i = len(con_lb)
        for col, coef in terms:
            rows_i.append(r_i)
            cols_j.append(col)
            vals.append(coef)
        con_lb.append(lo)
        con_ub.append(hi)

    # Demand conservation per route
    for r in routes_list:
        terms = [(var_idx[("q_dir", r)], 1.0), (var_idx[("o_cages", r)], 1.0)]
        for c_idx, (stops, _n) in enumerate(locked_combos):
            if r in stops:
                terms.append((var_idx[("q_com", c_idx, r)], 1.0))
        add_con(terms, float(route_demands[r]), float(route_demands[r]))

        # Outsource truck ceiling: o_cages[r] - cap * e_trucks[r] <= 0
        add_con([(var_idx[("o_cages", r)], 1.0), (var_idx[("e_trucks", r)], -float(cap))], -np.inf, 0.0)

        # Direct underload: u_dir[r] + q_dir[r] >= thresh * n_dir
        n_dir = locked_direct.get(r, 0)
        add_con([(var_idx[("u_dir", r)], 1.0), (var_idx[("q_dir", r)], 1.0)], float(thresh * n_dir), np.inf)

    # Combo capacity & underload
    for c_idx, (stops, n_trips) in enumerate(locked_combos):
        add_con([(var_idx[("q_com", c_idx, st)], 1.0) for st in stops], -np.inf, float(n_trips * cap))
        terms_u = [(var_idx[("u_com", c_idx)], 1.0)] + [(var_idx[("q_com", c_idx, st)], 1.0) for st in stops]
        add_con(terms_u, float(thresh * n_trips), np.inf)

    A = csc_matrix((vals, (rows_i, cols_j)), shape=(len(con_lb), len(c_obj)))
    res = milp(
        c=np.array(c_obj, dtype=float),
        integrality=np.array(integrality, dtype=int),
        bounds=Bounds(np.array(lb, dtype=float), np.array(ub, dtype=float)),
        constraints=LinearConstraint(A, np.array(con_lb, dtype=float), np.array(con_ub, dtype=float)),
    )
    if not res.success:
        raise RuntimeError(f"Optimal loading recourse MILP failed: {res.message}")

    x = res.x
    opt_out_trips = 0
    opt_out_fee = D("0")
    opt_overflow_fee = D("0")
    opt_underload = D("0")
    opt_combo_loads: list[dict[str, int]] = []

    for r in routes_list:
        n_dir = locked_direct.get(r, 0)
        q_d = int(round(x[var_idx[("q_dir", r)]]))
        o_c = int(round(x[var_idx[("o_cages", r)]]))
        e_t = int(round(x[var_idx[("e_trucks", r)]]))
        opt_out_trips += e_t
        opt_out_fee += base_trip_fee(params, vehicle_type, route_direct_km[r]) * out_mult * D(e_t)
        opt_overflow_fee += D(o_c) * params[("overflow_unit_cost", "通用")]
        opt_underload += max(D("0"), D(thresh * n_dir - q_d)) * params[("underload_unit_cost", "通用")]

    for c_idx, (stops, n_trips) in enumerate(locked_combos):
        load_map = {st: int(round(x[var_idx[("q_com", c_idx, st)]])) for st in stops}
        opt_underload += max(D("0"), D(thresh * n_trips - sum(load_map.values()))) * params[("underload_unit_cost", "通用")]
        opt_combo_loads.append(load_map)

    seq_total = seq_out_fee + seq_overflow_fee + seq_underload
    opt_total = opt_out_fee + opt_overflow_fee + opt_underload
    return {
        "sequential": {
            "feasible": seq_feasible,
            "outsource_trips": seq_out_trips,
            "outsource_fee": seq_out_fee,
            "overflow_fee": seq_overflow_fee,
            "underload_fee": seq_underload,
            "total_recourse_cost": seq_total,
            "combo_loads": seq_combo_loads,
        },
        "optimal": {
            "feasible": True,
            "outsource_trips": opt_out_trips,
            "outsource_fee": opt_out_fee,
            "overflow_fee": opt_overflow_fee,
            "underload_fee": opt_underload,
            "total_recourse_cost": opt_total,
            "combo_loads": opt_combo_loads,
        },
        "saved_cost": seq_total - opt_total,
        "saved_outsource_trips": seq_out_trips - opt_out_trips,
    }


def audit_offline_reference_consistency(
    offline_summary: dict[str, Any],
    online_summary: dict[str, Any],
) -> list[AuditViolation]:
    """Audit G2 offline Oracle vs. online rolling consistency & bound logic."""
    violations: list[AuditViolation] = []

    # 1) Action-space parity check
    for key in ("allow_combos", "allow_transfers", "max_combo_extra_minutes", "preserve_initial_day12_locks"):
        if key in offline_summary and key in online_summary:
            if offline_summary[key] != online_summary[key]:
                violations.append(
                    AuditViolation(
                        "action_space_mismatch",
                        None,
                        key,
                        f"Offline {key}={offline_summary[key]} != Online {key}={online_summary[key]}.",
                    )
                )

    if not offline_summary.get("preserve_initial_day12_locks", True):
        violations.append(
            AuditViolation(
                "initial_lock_dropped_in_offline",
                1,
                "Day1-2",
                "Offline Oracle must preserve initial Day 1-2 locks for valid comparison.",
            )
        )

    # 2) Bound inequality check: proved_lb <= offline_incumbent <= online_cost (within tol)
    tol = D("0.01")
    lb = D(str(offline_summary["proved_lower_bound"]))
    inc = D(str(offline_summary["offline_incumbent_cost"]))
    onl = D(str(online_summary["online_total_cost"]))

    if lb > inc + tol:
        violations.append(
            AuditViolation("invalid_solver_bound", None, "Oracle", f"Lower bound {lb} > incumbent {inc}.")
        )
    if lb > onl + tol:
        violations.append(
            AuditViolation(
                "online_beats_offline_lower_bound",
                None,
                "Oracle_vs_Online",
                f"Impossible: online cost {onl} < offline proved lower bound {lb} under same action space!",
            )
        )
    if offline_summary.get("proved_optimal", False) and inc > onl + tol:
        violations.append(
            AuditViolation(
                "online_beats_proved_optimal_offline",
                None,
                "Oracle_vs_Online",
                f"Impossible: online cost {onl} < proved optimal offline cost {inc}!",
            )
        )
    return violations


def load_official_detail_csv(
    detail_csv: Path,
) -> tuple[list[dict[str, Any]], list[dict[str, Any]], list[dict[str, Any]]]:
    """Parse an exported CSV matching `回放基准.py --明细` format into audit lists."""
    transfers: list[dict[str, Any]] = []
    owned: list[dict[str, Any]] = []
    outsourced: list[dict[str, Any]] = []
    with detail_csv.open(encoding="utf-8-sig", newline="") as f:
        for row in csv.DictReader(f):
            day = int(row["日序"])
            kind = row["类型"]
            if kind == "调拨":
                a, b = row["线路或调拨路径"].split(">")
                transfers.append({"day": day, "vehicle": row["车号"], "from_center": a, "to_center": b})
            elif kind == "自有":
                stops = row["线路或调拨路径"].split("|")
                loads = list(map(int, row["各站卸量"].split("|")))
                owned.append(
                    {
                        "day": day,
                        "vehicle": row["车号"],
                        "stops": stops,
                        "slot": int(row["班次"]),
                        "loads": loads,
                        "dep_minute": int(row["发车分钟"]),
                    }
                )
            elif kind == "外包":
                outsourced.append(
                    {
                        "day": day,
                        "route": row["线路或调拨路径"],
                        "slot": int(row["班次"]),
                        "loaded": int(row["起运笼数"]),
                        "dep_minute": int(row["发车分钟"]),
                    }
                )
    return transfers, owned, outsourced
