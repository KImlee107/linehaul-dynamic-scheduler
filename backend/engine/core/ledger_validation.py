"""Shared structure checks for exported schedules before independent cost audit."""

from collections import Counter, defaultdict
from csv import Error as CsvError
from decimal import Decimal, InvalidOperation
import json
from pathlib import Path

from .data import Case, DAYS, DECISION_MINUTE, read_rows

DAILY_COST_ALIASES = (
    ("own", "自有"),
    ("outside", "外包"),
    ("underload", "空载"),
    ("overflow", "爆仓"),
    ("transfer", "调拨"),
    ("total", "总计"),
)


def _rows(path, *, text_fields, numbers):
    try:
        rows = read_rows(path)
    except (OSError, UnicodeError, CsvError) as error:
        raise ValueError(f"{path.name}：无法读取账本：{error}") from error
    for line, row in enumerate(rows, 2):
        context = f"{path.name}:{line} 日{row.get('day', '?')} {row.get('vehicle') or row.get('line', '?')}"
        for field in text_fields:
            if not row.get(field):
                raise ValueError(f"{context}：缺少字段 {field}")
        for field in numbers:
            try:
                int(row[field])
            except (KeyError, ValueError, TypeError) as error:
                raise ValueError(f"{context}：字段 {field} 必须为整数") from error
        yield row


def validate_trip_segments(case, trip, legs, *, mixed=False):
    day, slot = int(trip["day"]), int(trip["slot"])
    route_key = (trip["route"], slot)
    route = case.routes.get(route_key)
    if route is None:
        raise ValueError(f"趟次引用了未知路线：日{day} {route_key}")
    kind = trip["vehicle_type"]
    if trip["service"] != "outside":
        v = case.vehicles.get(trip["vehicle"])
        if v is None or v.kind != kind:
            raise ValueError(f"车号与实际车型不符：日{day} {trip['vehicle']}")
    changed = kind != route.kind
    if (
        trip["center"] != route.center
        or (changed and (not mixed or trip["service"] == "outside" or day <= 1))
        or int(trip["departure"]) != route.departure
        or int(trip["return_at"]) != route.return_at
    ):
        raise ValueError(f"趟次路线信息与算例不一致：日{day} {trip['vehicle']}")
    valid_services = {"serial"} if route.serial else {"direct", "outside"}
    if trip["service"] not in valid_services:
        raise ValueError(f"趟次运输类型与路线不一致：日{day} {trip['vehicle']}")
    if len(legs) != len(route.stops):
        raise ValueError(f"趟次分段数与路线停靠数不一致：日{day} {trip['vehicle']}")

    unloaded = [int(leg["unloaded_cages"]) for leg in legs]
    onboard = sum(unloaded)
    if changed and onboard < case.prices.threshold(kind):
        raise ValueError(f"换型车起运装载不足：日{day} {trip['vehicle']}")
    if onboard != int(trip["departing_cages"]) or not 0 <= onboard <= case.prices.capacity[kind]:
        raise ValueError(f"趟次表和逐段表笼量不一致：日{day} {trip['vehicle']}")
    origin = route.center
    for index, (leg, key, distance, finish, cages) in enumerate(
        zip(legs, route.stops, route.leg_km, route.finish, unloaded), 1
    ):
        slot_data = case.slots[key]
        expected = (
            leg["day"] == str(day)
            and int(leg["slot"]) == slot
            and leg["vehicle"] == trip["vehicle"]
            and leg["route"] == route.name
            and int(leg["segment"]) == index
            and leg["line"] == key[0]
            and leg["origin"] == origin
            and leg["destination"] == slot_data.destination
            and int(leg["distance_km"]) == distance
            and int(leg["carried_cages"]) == onboard
            and int(leg["unloaded_at"]) == finish
        )
        if not expected:
            raise ValueError(f"路线分段或卸毕时间与算例不一致：日{day} {trip['vehicle']} 第{index}段")
        if cages < 0 or cages > onboard or not (
            slot_data.ready <= int(trip["departure"]) <= finish <= slot_data.deadline
        ):
            raise ValueError(f"分段载荷或时效不合规：日{day} {trip['vehicle']} 第{index}段")
        onboard -= cages
        origin = slot_data.destination


def validate_exported_ledgers(results_dir: Path, case: Case, *, days=None, mixed=False) -> dict:
    """Validate CSV structure and return the normalized inputs for independent cost audit."""
    results = results_dir
    segments = defaultdict(list)
    for row in _rows(results / "segments.csv", text_fields=("vehicle", "route", "origin", "destination", "line"),
                     numbers=("day", "slot", "segment", "distance_km", "carried_cages", "unloaded_cages", "unloaded_at")):
        segments[int(row["day"]), row["vehicle"]].append(row)
    lock_rows = list(_rows(results / "commitments.csv", text_fields=("line",),
                           numbers=("day", "slot", "retained", "reduced", "serial_coverage_committed",
                                    "added_direct", "actual_serial_cages", "retention_locked_on", "routes_locked_on")))
    audit_days = tuple(range(1, case.days + 1) if days is None else days)
    expected_keys = {(day, *key) for day in audit_days for key in case.active(day)}
    lock_days = {}
    for row in lock_rows:
        key = (int(row["day"]), row["line"], int(row["slot"]))
        if key in lock_days:
            raise ValueError(f"承诺表有重复班次：{key}")
        lock_days[key] = int(row["routes_locked_on"])
    if lock_days.keys() != expected_keys:
        raise ValueError(f"承诺表与算例班次不符，缺失 {sorted(expected_keys - lock_days.keys())[:3]}，"
                         f"多余 {sorted(lock_days.keys() - expected_keys)[:3]}")
    owned = []
    outsourced = []
    serial_count = Counter()
    direct_count = Counter()
    original_direct = Counter()
    executed = Counter()
    serial_cages = Counter()
    trip_keys = set()
    for row in _rows(results / "trips.csv", text_fields=("vehicle", "route", "center", "vehicle_type", "service"),
                     numbers=("day", "slot", "departure", "return_at", "departing_cages")):
        day, slot = int(row["day"]), int(row["slot"])
        if (day, row["vehicle"]) in trip_keys:
            raise ValueError(f"趟次表重复使用同日车号：{day} {row['vehicle']}")
        legs = sorted(segments[day, row["vehicle"]], key=lambda leg: int(leg["segment"]))
        validate_trip_segments(case, row, legs, mixed=mixed)
        if any((day, leg["line"], slot) not in lock_days for leg in legs):
            raise ValueError(f"趟次引用未开行班次：日{day} {row['vehicle']}")
        trip_keys.add((day, row["vehicle"]))
        if row["service"] == "outside":
            outsourced.append({
                "day": day, "route": row["route"], "slot": slot,
                "loaded": int(row["departing_cages"]), "dep_minute": int(row["departure"]),
            })
            continue
        is_serial = row["service"] == "serial"
        executed[day, day-1, row["vehicle"], slot, row["route"], row["vehicle_type"]] += 1
        stops = [leg["line"] for leg in legs]
        owned.append({
            "day": day, "vehicle": row["vehicle"], "stops": stops, "slot": slot,
            "loads": [int(leg["unloaded_cages"]) for leg in legs],
            "combo_id": row["route"] if is_serial else None,
            "dep_minute": int(row["departure"]), "locked_day": max(lock_days[day, line, slot] for line in stops),
            "locked_minute": DECISION_MINUTE,
            "is_combo": is_serial,
        })
        if is_serial:
            serial_count.update((day, line, slot) for line in stops)
            for leg in legs:
                serial_cages[day, leg["line"], slot] += int(leg["unloaded_cages"])
        else:
            direct_count[day, row["route"], slot] += 1
            if row["vehicle_type"] == case.slots[row["route"],slot].kind:
                original_direct[day,row["route"],slot] += 1
    if mixed:
        locked = Counter((int(r["day"]),int(r["locked_on"]),r["vehicle"],int(r["slot"]),r["route"],r["kind"])
                         for r in read_rows(results / "d1_plan.csv"))
        if locked != executed:
            raise ValueError("前一天锁定的车辆、路线或车型与执行记录不符")
    orphan_segments = set(segments) - trip_keys
    if orphan_segments:
        raise ValueError(f"逐段表含有未关联趟次的记录：{sorted(orphan_segments)[:5]}")
    transfers = []
    seen_transfers = set()
    for row in _rows(results / "transfers.csv", text_fields=("vehicle", "origin", "destination"),
                     numbers=("day", "departure", "arrival", "distance_km")):
        day, vehicle = int(row["day"]), row["vehicle"]
        origin, destination = row["origin"], row["destination"]
        arc = case.transfers.get((origin, destination))
        if (day not in audit_days or vehicle not in case.vehicles or (day, vehicle) in seen_transfers
                or arc is None or (int(row["departure"]), int(row["arrival"]), int(row["distance_km"]))
                != (arc.departure, arc.arrival, arc.kilometers)):
            raise ValueError(f"调拨表异常：日{day} {vehicle} {origin}->{destination}，检查日期、车号、路径和时刻")
        seen_transfers.add((day, vehicle))
        transfers.append({"day": day, "vehicle": vehicle, "from_center": origin,
                          "to_center": destination, "dep_minute": arc.departure})
    commitments = []
    for row in lock_rows:
        day, route, slot = int(row["day"]), row["line"], int(row["slot"])
        retained, added, reduced, cages = (
            int(row[field]) for field in ("retained", "added_direct", "reduced", "actual_serial_cages")
        )
        key = day, route, slot
        covered = int(row["serial_coverage_committed"])
        if original_direct[key] < retained:
            raise ValueError(f"原车承诺被撤销或换型：{key}")
        if (min(retained, added, reduced, cages) < 0 or covered not in (0, 1)
                or retained + added != direct_count[key] or retained + reduced != case.slots[route, slot].scheduled
                or cages != serial_cages[key]):
            raise ValueError(f"承诺表的加减车数或串点笼量与班表、逐车明细不符：{key}")
        commitments.append({
            "target_day": day, "route": route, "slot": slot,
            "d2_lock_day": int(row["retention_locked_on"]), "d2_lock_minute": DECISION_MINUTE,
            "b_keep": retained, "z_combo": covered,
            "d1_lock_day": int(row["routes_locked_on"]), "d1_lock_minute": DECISION_MINUTE,
            "locked_direct_trips": retained + added,
            "locked_combo_covering_trips": serial_count[day, route, slot],
        })
    return {"owned": owned, "outsourced": outsourced, "transfers": transfers,
            "commitments": commitments, "lock_days": lock_days}


def reconcile_daily_ledger(
    results_dir: Path,
    recomputed_daily_costs: dict[int, dict[str, Decimal]],
    *,
    days,
    required: bool = True,
) -> tuple[list[dict], list[dict]]:
    """Verify every day's five cost categories and total in daily.csv against recomputed trip/transfer ledgers.

    Returns `(daily_differences, violations)` where every entry specifies the day, category, and exact yuan delta.
    """
    daily_path = results_dir / "daily.csv"
    if not daily_path.is_file():
        if not required:
            return [], []
        return [], [{
            "category": "missing_daily_ledger",
            "day": None,
            "entity": "daily.csv",
            "message": f"缺少逐日费用账本 {daily_path.name}",
        }]

    expected_days = [int(d) for d in days]
    try:
        raw_rows = read_rows(daily_path)
    except (OSError, UnicodeError, CsvError) as error:
        return [], [{
            "category": "invalid_daily_ledger",
            "day": None,
            "entity": "daily.csv",
            "message": f"daily.csv 无法读取：{error}",
        }]

    rows_by_day: dict[int, dict[str, str]] = {}
    violations: list[dict] = []
    differences: list[dict] = []
    for line, row in enumerate(raw_rows, 2):
        try:
            day_no = int(row["day"])
        except (KeyError, ValueError, TypeError):
            violations.append({
                "category": "invalid_daily_ledger",
                "day": None,
                "entity": f"daily.csv:{line}",
                "message": f"daily.csv 第 {line} 行缺少有效日序 day",
            })
            continue
        if day_no in rows_by_day:
            violations.append({
                "category": "duplicate_daily_row",
                "day": day_no,
                "entity": f"day-{day_no}",
                "message": f"daily.csv 重复记录第 {day_no} 天",
            })
            continue
        rows_by_day[day_no] = row

    if sorted(rows_by_day) != sorted(expected_days):
        missing = sorted(set(expected_days) - set(rows_by_day))
        extra = sorted(set(rows_by_day) - set(expected_days))
        violations.append({
            "category": "daily_days_mismatch",
            "day": None,
            "entity": "daily.csv",
            "message": f"daily.csv 日序不匹配：缺失 {missing[:5]}，多余 {extra[:5]}",
        })
        return differences, violations

    zero_day = {cn: Decimal("0") for _en, cn in DAILY_COST_ALIASES}
    for day_no in expected_days:
        row = rows_by_day[day_no]
        recomputed = recomputed_daily_costs.get(day_no, zero_day)
        parsed_day: dict[str, Decimal] = {}
        parse_failed = False
        for en, _cn in DAILY_COST_ALIASES:
            try:
                val = Decimal(row[en])
                if not val.is_finite():
                    raise InvalidOperation("non-finite")
                parsed_day[en] = val
            except (KeyError, InvalidOperation, TypeError):
                parse_failed = True
                violations.append({
                    "category": "invalid_daily_cost",
                    "day": day_no,
                    "entity": f"day-{day_no}:{en}",
                    "message": f"daily.csv 第 {day_no} 天科目 {en} 数值无效：{row.get(en)!r}",
                })
        if parse_failed:
            continue
        five_sum = sum((parsed_day[en] for en, _cn in DAILY_COST_ALIASES[:-1]), Decimal("0"))
        if five_sum != parsed_day["total"]:
            delta = five_sum - parsed_day["total"]
            differences.append({
                "day": day_no,
                "category": "total_sum_check",
                "recomputed": f"{five_sum:.2f}",
                "reported": f"{parsed_day['total']:.2f}",
                "diff": f"{delta:+.2f}",
            })
            violations.append({
                "category": "daily_total_inconsistent",
                "day": day_no,
                "entity": f"day-{day_no}:total",
                "message": f"第 {day_no} 天五项费用之和 {five_sum:.2f} 元 != 日报总额 {parsed_day['total']:.2f} 元（差额 {delta:+.2f} 元）",
            })
        for en, cn in DAILY_COST_ALIASES:
            expected_val = recomputed.get(cn, Decimal("0"))
            reported_val = parsed_day[en]
            diff = expected_val - reported_val
            if diff != 0:
                differences.append({
                    "day": day_no,
                    "category": en,
                    "recomputed": f"{expected_val:.2f}",
                    "reported": f"{reported_val:.2f}",
                    "diff": f"{diff:+.2f}",
                })
                violations.append({
                    "category": "daily_cost_mismatch",
                    "day": day_no,
                    "entity": f"day-{day_no}:{en}",
                    "message": f"第 {day_no} 天 {en} 费用不一致：逐车重算 {expected_val:.2f} 元 != 日报 {reported_val:.2f} 元（差额 {diff:+.2f} 元）",
                })
    return differences, violations


def reconcile_operational_metrics(
    results_dir: Path,
    case: Case,
    *,
    days=None,
    initial_vehicles=None,
    required: bool = True,
) -> tuple[list[dict], list[dict]]:
    """Recompute daily/summary operational KPIs and per-vehicle fleet streaks from raw trips/transfers.

    Guards against tampering with non-monetary counters (`on_time_cages`, `outside_trips`, `own_trips`,
    `own_load_rate`, `fleet.csv` `end_streak`, etc.) that leave monetary cost ledgers untouched.
    """
    daily_path = results_dir / "daily.csv"
    fleet_path = results_dir / "fleet.csv"
    summary_path = results_dir / "summary.json"
    if not required and (not daily_path.is_file() or not fleet_path.is_file()):
        return [], []

    audit_days = [int(d) for d in (range(1, case.days + 1) if days is None else days)]
    differences: list[dict] = []
    violations: list[dict] = []

    for fname in ("trips.csv", "transfers.csv", "daily.csv", "fleet.csv", "summary.json"):
        if not (results_dir / fname).is_file():
            violations.append({
                "category": "missing_metrics_ledger",
                "day": None,
                "entity": fname,
                "message": f"缺少业务指标核验所需账本 {fname}",
            })
    if violations:
        return differences, violations

    try:
        trips_by_day: dict[int, list[dict[str, str]]] = defaultdict(list)
        for row in read_rows(results_dir / "trips.csv"):
            trips_by_day[int(row["day"])].append(row)
        transfers_by_day: dict[int, dict[str, str]] = defaultdict(dict)
        for row in read_rows(results_dir / "transfers.csv"):
            transfers_by_day[int(row["day"])][row["vehicle"]] = row["destination"]
        daily_by_day: dict[int, dict[str, str]] = {}
        for row in read_rows(daily_path):
            daily_by_day[int(row["day"])] = row
        fleet_rows: dict[tuple[int, str], dict[str, str]] = {}
        for row in read_rows(fleet_path):
            fkey = (int(row["day"]), row["vehicle"])
            if fkey in fleet_rows:
                violations.append({
                    "category": "duplicate_fleet_row",
                    "day": fkey[0],
                    "entity": fkey[1],
                    "message": f"fleet.csv 重复记录日 {fkey[0]} 车辆 {fkey[1]}",
                })
            fleet_rows[fkey] = row
        summary = json.loads(summary_path.read_text(encoding="utf-8-sig"))
    except (OSError, UnicodeError, CsvError, ValueError, KeyError, TypeError) as error:
        violations.append({
            "category": "invalid_metrics_ledger",
            "day": None,
            "entity": "operational_metrics",
            "message": f"业务指标账本读取失败：{error}",
        })
        return differences, violations

    def _record_mismatch(scope: str, day_no: int | None, entity: str, field: str, reported, expected):
        differences.append({
            "scope": scope,
            "day": day_no,
            "entity": entity,
            "field": field,
            "reported": reported,
            "recomputed": expected,
        })
        violations.append({
            "category": "fleet_ledger_mismatch" if scope == "fleet" else "operational_metric_mismatch",
            "day": day_no,
            "entity": f"{entity}:{field}",
            "message": f"{scope} {entity} {field} 不一致：报表值 {reported!r} != 逐车重算 {expected!r}",
        })

    vehicles = case.vehicles if initial_vehicles is None else initial_vehicles
    state = {num: (v.center, v.streak) for num, v in vehicles.items()}
    totals: Counter[str] = Counter()

    for day_no in audit_days:
        day_trips = trips_by_day.get(day_no, [])
        owned = [r for r in day_trips if r["service"] != "outside"]
        outside = [r for r in day_trips if r["service"] == "outside"]
        moved = transfers_by_day.get(day_no, {})
        work = {r["vehicle"] for r in owned} | set(moved)
        own_q = sum(int(r["departing_cages"]) for r in owned)
        out_q = sum(int(r["departing_cages"]) for r in outside)
        expected_day = {
            "own_trips": len(owned),
            "own_cages": own_q,
            "own_capacity": sum(case.prices.capacity[r["vehicle_type"]] for r in owned),
            "serial_trips": sum(1 for r in owned if r["service"] == "serial"),
            "outside_trips": len(outside),
            "outside_cages": out_q,
            "on_time_cages": own_q + out_q,
            "on_time_slots": len(case.active(day_no)),
            "transfer_trips": len(moved),
            "working_vehicles": len(work),
            "resting_vehicles": len(state) - len(work),
        }
        day_row = daily_by_day.get(day_no)
        if day_row is None:
            _record_mismatch("daily", day_no, f"day-{day_no}", "row", None, "present")
        else:
            for field, exp_val in expected_day.items():
                rep_val = day_row.get(field)
                if str(rep_val) != str(exp_val):
                    _record_mismatch("daily", day_no, f"day-{day_no}", field, rep_val, exp_val)
        totals.update(expected_day)

        for vnum, (center, streak) in state.items():
            end_center = moved.get(vnum, center)
            end_streak = streak + 1 if vnum in work else 0
            rec = fleet_rows.pop((day_no, vnum), None)
            if rec is None:
                _record_mismatch("fleet", day_no, vnum, "row", None, "present")
            else:
                expected_fleet = {
                    "vehicle_type": vehicles[vnum].kind,
                    "start_center": center,
                    "end_center": end_center,
                    "start_streak": streak,
                    "end_streak": end_streak,
                    "worked": int(vnum in work),
                }
                for field, exp_val in expected_fleet.items():
                    rep_val = rec.get(field)
                    if str(rep_val) != str(exp_val):
                        _record_mismatch("fleet", day_no, vnum, field, rep_val, exp_val)
            state[vnum] = (end_center, end_streak)

    if fleet_rows:
        sample = sorted(fleet_rows)[:3]
        _record_mismatch("fleet", None, "extra_rows", "count", len(fleet_rows), f"0 (sample={sample})")

    for field, exp_val in totals.items():
        if not required and field not in summary:
            continue
        rep_val = summary.get(field)
        if str(rep_val) != str(exp_val):
            _record_mismatch("summary", None, "summary.json", field, rep_val, exp_val)

    expected_rates = {
        "on_time_rate": 1.0,
        "own_load_rate": totals["own_cages"] / totals["own_capacity"] if totals["own_capacity"] else 0.0,
    }
    for field, exp_rate in expected_rates.items():
        if not required and field not in summary:
            continue
        rep_raw = summary.get(field)
        try:
            ok = rep_raw is not None and abs(float(rep_raw) - exp_rate) <= 1e-9
        except (TypeError, ValueError):
            ok = False
        if not ok:
            _record_mismatch("summary", None, "summary.json", field, rep_raw, exp_rate)

    return differences, violations
