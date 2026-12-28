"""Execute locked plans, then audit their published trip and cage records."""

from collections import Counter, defaultdict
from dataclasses import dataclass, replace
from decimal import Decimal
from math import ceil

from .data import Case, Key, Route, Vehicle, require
from .model import Commitment, DayPlan, actual_loads


COST_KEYS = ("own", "outside", "underload", "overflow", "transfer")


@dataclass(frozen=True)
class Trip:
    vehicle: str
    route: Route
    loads: tuple[int, ...]
    outside: bool = False


def balanced_loads(total: tuple[int, ...], count: int) -> list[tuple[int, ...]]:
    """Rotate the remainders so the total per trip differs by at most one cage."""
    freight = [[] for _ in range(count)]
    shift = 0
    for cages in total:
        base, remainder = divmod(cages, count)
        line = [base] * count
        for step in range(remainder):
            line[(shift + step) % count] += 1
        for current, load in zip(freight, line):
            current.append(load)
        shift = (shift + remainder) % count
    return [tuple(load) for load in freight]


def dispatch_batch(case: Case, plan: DayPlan, actual: dict[Key, int], number: int, stats: list, time_limit: float,
                   *, forecast=False):
    grouped = defaultdict(list)
    for trip in plan.trips:
        if trip.route.slot == number:
            grouped[trip.route.center, trip.route.kind].append(trip)
    by_group = defaultdict(dict)
    for key, cages in actual.items():
        slot = case.slots[key]
        by_group[slot.center, slot.kind][key] = cages
    result = []
    for (center, kind), demand in sorted(by_group.items()):
        reserved = grouped.pop((center, kind), [])
        by_route = defaultdict(list)
        for record in reserved:
            by_route[record.route].append(record.vehicle)
        loads = actual_loads(
            case, demand, [r.route for r in reserved], time_limit, stats,
            f"{'情景' if forecast else '实绩'} 日{plan.day} 班{number} {center} {kind}",
        )
        remaining = Counter(demand)
        for route, vehicles in by_route.items():
            for vehicle, each in zip(vehicles, balanced_loads(loads[route.key], len(vehicles))):
                result.append(Trip(vehicle, route, each))
                for key, cages in zip(route.stops, each):
                    remaining[key] -= cages
        for key, cages in sorted(remaining.items()):
            capacity = case.prices.capacity[kind]
            trucks = ceil(cages / capacity)
            require(
                0 <= cages and trucks <= case.slots[key].outside_limit,
                f"外包缺口 日{plan.day} {key}：需 {cages} 笼，上限 {case.slots[key].outside_limit * capacity} 笼",
            )
            for truck in range(trucks):
                load = min(cages, capacity)
                result.append(Trip(f"EXT-{plan.day:02}-{key[0]}-{number}-{truck + 1}", case.routes[key], (load,), True))
                cages -= load
    require(not grouped, f"锁定路线不匹配实绩时窗：日{plan.day} 班{number}")
    return result


def audit_day(
    case: Case, start: dict[str, Vehicle], plan: DayPlan, commitment: Commitment,
    observed: dict[Key, int], trips: list[Trip], *, mixed=False,
):
    day = plan.day
    active = set(case.active(day))
    require(set(observed) == active == set(commitment.retained), f"班次/实绩/承诺不匹配：日{day}")
    expected_recorded = 0 if day == 1 else day - 1
    require(plan.recorded_day == expected_recorded, f"加车锁定提前期错误：日{day}")
    require(commitment.recorded_day == (0 if day <= 2 else day - 2), f"减车锁定提前期错误：日{day}")
    locked_trips = Counter((trip.vehicle, trip.route) for trip in plan.trips)
    actual_trips = Counter((trip.vehicle, trip.route) for trip in trips if not trip.outside)
    require(locked_trips == actual_trips, f"实际自有趟次偏离锁定：日{day}")
    direct = Counter(trip.route.key for trip in plan.trips if not trip.route.serial
                     and trip.route.kind == case.slots[trip.route.key].kind)
    covered = {key for trip in plan.trips if trip.route.serial for key in trip.route.stops}
    require(
        all(direct[key] >= count for key, count in commitment.retained.items()) and covered >= commitment.covered,
        f"撤销已承诺班次或串点覆盖：日{day}",
    )
    require(all(commitment.permits(case, trip.route) for trip in plan.trips),
            f"严格模式不允许提前两天纯减班的站点再被串点路线覆盖：日{day}")
    if day == 1:
        require(
            not covered and not plan.moves and len(plan.trips) == sum(commitment.retained.values())
            and all(direct[key] == count for key, count in commitment.retained.items()),
            "第 1 天须执行期初全部锁定",
        )
    if day <= 2:
        require(
            all(count == case.initial_locks[day, *key] for key, count in commitment.retained.items()),
            f"期初承诺被修改：日{day}",
        )

    prices = case.prices
    cost = Counter({key: Decimal(0) for key in COST_KEYS})
    available_center = {number: v.center for number, v in start.items()}
    available_at = Counter()
    working = set()
    driven = set()
    for move in plan.moves:
        arc = move.transfer
        v = start.get(move.vehicle)
        require(
            v is not None and v.streak < 6 and move.vehicle not in working
            and arc == case.transfers.get(arc.key) and v.center == arc.origin
            and 0 <= arc.departure < arc.arrival <= arc.deadline <= 1440,
            f"调拨不合规：日{day} {move.vehicle} {arc.key}",
        )
        working.add(move.vehicle)
        available_center[move.vehicle] = arc.destination
        available_at[move.vehicle] = arc.arrival
        cost["transfer"] += prices.transfer_per_km * arc.kilometers

    delivered = Counter()
    outside_counts = Counter()
    metrics = Counter()
    for trip in trips:
        route = trip.route
        capacity = prices.capacity[route.kind]
        load = sum(trip.loads)
        template = case.routes[route.key]
        if route.kind != template.kind:
            require(mixed and day >= 2 and not trip.outside and load >= prices.threshold(route.kind),
                    f"违规换型或换型后未达装载率下限：日{day} {trip.vehicle}")
        require(
            route == replace(template, kind=route.kind)
            and set(route.stops) <= active and len(trip.loads) == len(route.stops)
            and all(type(q) is int and 0 <= q for q in trip.loads) and load <= capacity
            and route.finish[-1] <= route.return_at <= 1440,
            f"路线、载笼量或返场错误：日{day} {trip.vehicle} {route.key} 载笼={load}/{capacity}",
        )
        onboard = load
        for key, unload, finish in zip(route.stops, trip.loads, route.finish):
            slot = case.slots[key]
            require(
                slot.ready <= route.departure <= finish <= slot.deadline
                and 0 <= unload <= onboard <= capacity,
                f"分段时效或容量不合规：日{day} {trip.vehicle} {route.key} {key} 载笼={onboard}/{capacity}",
            )
            delivered[key] += unload
            onboard -= unload
        fee = prices.trip(route)
        if trip.outside:
            require(not route.serial and load > 0, f"外包需按直达运输正笼量：日{day} {route.key}")
            outside_counts[route.key] += 1
            cost["outside"] += fee * prices.outside_multiple
            cost["overflow"] += load * prices.overflow_per_cage
            metrics["outside_trips"] += 1
            metrics["outside_cages"] += load
        else:
            v = start.get(trip.vehicle)
            require(
                v is not None and v.streak < 6 and trip.vehicle not in driven and v.kind == route.kind
                and available_center[trip.vehicle] == route.center and available_at[trip.vehicle] <= route.departure,
                f"车位、车型、休息日或发车时刻不合规：日{day} {trip.vehicle} {route.key}",
            )
            driven.add(trip.vehicle)
            working.add(trip.vehicle)
            cost["own"] += fee
            cost["underload"] += max(Decimal(0), prices.threshold(route.kind) - load) * prices.underload_per_cage
            metrics["own_trips"] += 1
            metrics["own_cages"] += load
            metrics["own_capacity"] += capacity
            metrics["serial_trips"] += int(route.serial)
    require(all(delivered[key] == observed[key] for key in active), f"货笼不守恒：日{day}")
    require(
        all(outside_counts[key] <= case.slots[key].outside_limit for key in outside_counts),
        f"外包趟次超限：日{day}",
    )
    metrics["on_time_cages"] = sum(delivered.values())
    metrics["on_time_slots"] = len(active)
    metrics["transfer_trips"] = len(plan.moves)
    metrics["working_vehicles"] = len(working)
    metrics["resting_vehicles"] = len(start) - len(working)
    cost["total"] = sum(cost[key] for key in COST_KEYS)
    end = {
        number: replace(v, center=available_center[number], streak=v.streak + 1 if number in working else 0)
        for number, v in start.items()
    }
    return end, cost, metrics
