"""Sparse time-expanded vehicle allocation and fixed-route cargo recourse."""

from collections import Counter, defaultdict, deque
from dataclasses import dataclass
from decimal import Decimal
from functools import lru_cache
from itertools import combinations
from math import ceil, inf
from time import perf_counter
import warnings

import numpy as np
from scipy.optimize import Bounds, LinearConstraint, milp
from scipy.sparse import coo_array

from .data import Case, Key, Route, Transfer, Vehicle, require


@dataclass(frozen=True)
class Commitment:
    recorded_day: int
    retained: dict[Key, int]
    covered: frozenset[Key] = frozenset()
    proposed_paths: frozenset[Key] = frozenset()
    strict_d2_cover: bool = False

    def permits(self, case, route):
        """In the strict experiment even a zero-load visit counts as coverage."""
        return not (self.strict_d2_cover and route.serial and any(
            self.retained[k] < case.slots[k].scheduled and k not in self.covered
            for k in route.stops
        ))


@dataclass(frozen=True)
class Request:
    day: int
    demand: dict[Key, int]
    commitment: Commitment | None = None
    scenarios: tuple[tuple[float, dict[Key, int]], ...] = ()


@dataclass(frozen=True)
class AssignedTrip:
    vehicle: str
    route: Route


@dataclass(frozen=True)
class AssignedMove:
    vehicle: str
    transfer: Transfer


@dataclass(frozen=True)
class DayPlan:
    day: int
    recorded_day: int
    trips: tuple[AssignedTrip, ...]
    moves: tuple[AssignedMove, ...] = ()


@dataclass
class Draft:
    counts: Counter
    serial_cages: Counter
    actions: list


class NoIncumbent(RuntimeError):
    def __init__(self, context, result):
        super().__init__(f"求解无可行解 [{context}]：{result.message}")
        self.status = result.status


class Model:
    def __init__(self):
        self.cost = []
        self.lower = []
        self.upper = []
        self.integer = []
        self.row_lower = []
        self.row_upper = []
        self.row = []
        self.col = []
        self.value = []

    def var(self, low=0, high=inf, cost=0, integer=True):
        require(low <= high, f"变量上下界冲突：{low}, {high}")
        index = len(self.cost)
        self.cost.append(float(cost))
        self.lower.append(low)
        self.upper.append(high)
        self.integer.append(int(integer))
        return index

    def constrain(self, terms, low=-inf, high=inf):
        index = len(self.row_lower)
        self.row_lower.append(low)
        self.row_upper.append(high)
        for col, value in terms:
            if value:
                self.row.append(index)
                self.col.append(col)
                self.value.append(value)

    def equal(self, terms, rhs):
        self.constrain(terms, rhs, rhs)

    def matrix(self):
        return coo_array(
            (np.asarray(self.value, dtype=float),
             (np.asarray(self.row, dtype=np.int32), np.asarray(self.col, dtype=np.int32))),
            shape=(len(self.row_lower), len(self.cost)),
        ).tocsc()

    def solve(self, time_limit, gap, context, stats, *, matrix=None, relax=False, single_thread=False):
        if matrix is None:
            matrix = self.matrix()
        started = perf_counter()
        integrality = (
            np.zeros(len(self.cost), dtype=np.int32)
            if relax else np.asarray(self.integer, dtype=np.int32)
        )
        lower, upper = np.asarray(self.lower), np.asarray(self.upper)
        row_lower, row_upper = np.asarray(self.row_lower), np.asarray(self.row_upper)
        constraints = LinearConstraint(matrix, row_lower, row_upper)
        options = {"time_limit": time_limit, "mip_rel_gap": gap}
        if single_thread:
            options["threads"] = 1
        with warnings.catch_warnings():
            if single_thread:
                # SciPy passes this native HiGHS option through unchanged.
                warnings.filterwarnings("ignore", message="Unrecognized options detected.*threads.*",
                                        category=RuntimeWarning)
            result = milp(
                self.cost, integrality=integrality,
                bounds=Bounds(lower, upper), constraints=constraints, options=options,
            )
        if not relax:
            stats.append({
                "part": context, "status": int(result.status), "seconds": perf_counter() - started,
                "objective": result.fun, "lower_bound": getattr(result, "mip_dual_bound", None),
                "gap": getattr(result, "mip_gap", None), "variables": len(self.cost), "repaired": False,
            })
        if result.x is None:
            raise NoIncumbent(context, result)
        if relax:
            return float(result.fun), int(result.status)
        solution = result.x
        mask = np.asarray(self.integer, dtype=bool)
        require(
            bool(np.all(np.abs(solution[mask] - np.rint(solution[mask])) < 1e-4)),
            f"求解结果含非整数动作：{context}",
        )
        solution[mask] = np.rint(solution[mask])

        def feasible(values):
            rows = matrix @ values
            return (np.all(values >= lower - 1e-5) and np.all(values <= upper + 1e-5)
                    and np.all(rows >= row_lower - 1e-5) and np.all(rows <= row_upper + 1e-5))

        remaining = time_limit - (perf_counter() - started)
        if not feasible(solution) and np.any(~mask):
            # A small integer tolerance can be amplified by coefficients such as 120 cages.
            # Keep a small grace window (0.2s) even at the time_limit boundary to restore feasibility.
            repair_budget = max(0.2, remaining)
            repaired = milp(
                self.cost, bounds=Bounds(np.where(mask, solution, lower), np.where(mask, solution, upper)),
                constraints=constraints, options={"time_limit": repair_budget},
            )
            if repaired.x is not None:
                repaired.x[mask] = solution[mask]
                if feasible(repaired.x):
                    solution = repaired.x
                    objective = float(np.dot(self.cost, solution))
                    record = stats[-1]
                    record.update(part=context + "（取整修复）", objective=objective,
                                  seconds=perf_counter() - started, repaired=True)
                    if repaired.status != 0 or abs(objective - result.fun) > 1e-3:
                        record["status"] = 1
                    if record["lower_bound"] is not None:
                        record["lower_bound"] = min(objective, record["lower_bound"])
                        record["gap"] = (objective - record["lower_bound"]) / max(1e-10, abs(objective))
        require(
            bool(feasible(solution)),
            f"取整后的解不满足约束：{context}",
        )
        return solution


def direct_cost(case: Case, route: Route, demand: int, count: int):
    prices = case.prices
    capacity = prices.capacity[route.kind]
    own = min(demand, count * capacity)
    outside = demand - own
    outside_count = ceil(outside / capacity)
    fee = prices.trip(route)
    underload = max(Decimal(0), prices.threshold(route.kind) * count - own)
    return (
        fee * count + fee * prices.outside_multiple * outside_count
        + underload * prices.underload_per_cage + outside * prices.overflow_per_cage
    )


@lru_cache(maxsize=8192)
def cheapest_direct(case: Case, key: Key, cages: int) -> float:
    slot = case.slots[key]
    capacity = case.prices.capacity[slot.kind]
    lower = max(0, ceil(cages / capacity) - slot.outside_limit)
    upper = ceil(cages / capacity)
    return float(min(direct_cost(case, case.routes[key], cages, n) for n in range(lower, upper + 1)))


def pooled_trip_saving(case: Case, route: Route, remaining: dict[Key, int]):
    """Price one serial trip and optimally price independent service for its residual demand."""
    capacity = case.prices.capacity[route.kind]
    best = np.full(capacity + 1, np.inf)
    best[0] = 0
    choices = []
    standalone = 0.0
    for key in route.stops:
        demand = remaining[key]
        rest = [cheapest_direct(case, key, demand - load) for load in range(min(demand, capacity) + 1)]
        standalone += rest[0]
        current = np.full(capacity + 1, np.inf)
        used = np.zeros(capacity + 1, dtype=int)
        for load, cost in enumerate(rest):
            shifted = best[:capacity + 1 - load] + cost
            improve = shifted < current[load:] - 1e-8
            current[load:][improve] = shifted[improve]
            used[load:][improve] = load
        best = current
        choices.append(used)
    threshold = float(case.prices.threshold(route.kind))
    price = float(case.prices.trip(route))
    costs = best + price + np.maximum(0, threshold - np.arange(capacity + 1)) * float(case.prices.underload_per_cage)
    total = int(costs.argmin())
    saving = standalone - costs[total]
    allocation = {}
    for key, picked in zip(reversed(route.stops), reversed(choices)):
        load = int(picked[total])
        allocation[key] = load
        total -= load
    return float(saving), allocation


def economic_candidates(case: Case, group, pinned, demand, limit):
    candidates = [route for route in group if route not in pinned]
    remaining = dict(demand)

    def subtract(allocation):
        for key, cages in allocation.items():
            remaining[key] -= cages

    for route in pinned:
        saving, allocation = pooled_trip_saving(case, route, remaining)
        if saving > 0:
            subtract(allocation)
    selected = []
    for _ in range(min(len(candidates), max(0, limit - len(pinned)))):
        priced = [(pooled_trip_saving(case, route, remaining), route) for route in candidates]
        (saving, allocation), chosen = min(priced, key=lambda item: (-item[0][0], item[1].key))
        selected.append(chosen)
        candidates.remove(chosen)
        if saving > 0:
            subtract(allocation)
    return selected


def screen_routes(case: Case, routes, request: Request, limit: int | None, economic_screen=False):
    if limit is None:
        return routes
    fixed = request.commitment
    all_direct = [route for route in routes if not route.serial]
    groups = defaultdict(list)
    for route in routes:
        if route.serial:
            groups[route.center, route.kind, route.slot].append(route)
    keep = []
    for group in groups.values():
        if not group:
            continue
        capacity = case.prices.capacity[group[0].kind]
        pinned = [
            route for route in group
            if fixed and (
                route.key in fixed.proposed_paths
                or (not fixed.proposed_paths and fixed.covered.intersection(route.stops))
            )
        ]
        if economic_screen:
            keep.extend(pinned)
            keep.extend(economic_candidates(case, group, pinned, request.demand, limit))
            continue

        def score(route):
            tail = sorted(
                (min(request.demand[key], (request.demand[key] % capacity) or capacity), key)
                for key in route.stops
            )
            volume = 0
            saved = Decimal(0)
            for residual, key in tail:
                take = min(residual, capacity - volume)
                if take:
                    q = request.demand[key]
                    before = direct_cost(case, case.routes[key], q, ceil(q / capacity))
                    after = direct_cost(case, case.routes[key], q - take, ceil((q - take) / capacity))
                    saved += before - after
                    volume += take
            price = case.prices.trip(route)
            underload = max(Decimal(0), case.prices.threshold(route.kind) - volume)
            return saved - price - underload * case.prices.underload_per_cage

        ranked = sorted((route for route in group if route not in pinned), key=lambda r: (-score(r), r.key))
        keep.extend(pinned)
        keep.extend(ranked[:max(0, limit - len(pinned))])
    return all_direct + keep


def add_trip_covers(model, case, routes, demand, counts, outside_counts):
    """Round the capacity of each same-vehicle, same-window demand subset."""
    serving = defaultdict(set)
    for route in routes:
        for key in route.stops:
            serving[key].add(counts[route.key])
    groups = defaultdict(list)
    for key, cages in sorted(demand.items()):
        if cages:
            slot = case.slots[key]
            groups[slot.center, slot.kind, slot.slot].append(key)
    for (_, kind, _), keys in groups.items():
        capacity = case.prices.capacity[kind]
        subsets = [(key,) for key in keys]
        subsets.extend(combinations(keys, 2))
        if len(keys) > 2:
            subsets.append(tuple(keys))
        for subset in subsets:
            trip_vars = set().union(*(serving[key] for key in subset))
            trip_vars.update(outside_counts[key] for key in subset)
            model.constrain(
                [(index, 1) for index in sorted(trip_vars)],
                low=ceil(sum(demand[key] for key in subset) / capacity),
            )


def add_freight(model, case, routes, demand, counts, *, weight=1, integer_cages=True, capacity_cuts=False):
    """Link demanded cages to whole trips, with integer outside vehicle counts."""
    prices = case.prices
    per_slot = defaultdict(list)
    loads = {}
    for route in routes:
        x = counts[route.key]
        capacity = prices.capacity[route.kind]
        route_loads = []
        for key in route.stops:
            index = model.var(high=demand[key], integer=integer_cages)
            loads[route.key, key] = index
            per_slot[key].append(index)
            route_loads.append(index)
            if capacity_cuts and demand[key] < capacity:
                model.constrain([(index, 1), (x, -demand[key])], high=0)
        usable = min(capacity, sum(demand[key] for key in route.stops)) if capacity_cuts else capacity
        model.constrain([(i, 1) for i in route_loads] + [(x, -usable)], high=0)
        underload = model.var(cost=float(prices.underload_per_cage) * weight, integer=False)
        model.constrain(
            [(i, 1) for i in route_loads] + [(x, -float(prices.threshold(route.kind))), (underload, 1)],
            low=0,
        )
    outside_counts = {}
    for key, cages in demand.items():
        slot = case.slots[key]
        capacity = prices.capacity[slot.kind]
        outside = model.var(high=cages, cost=float(prices.overflow_per_cage) * weight, integer=integer_cages)
        trucks = model.var(
            high=min(slot.outside_limit, ceil(cages / capacity)),
            cost=float(prices.trip(case.routes[key]) * prices.outside_multiple) * weight,
        )
        outside_counts[key] = trucks
        model.equal([(index, 1) for index in per_slot[key]] + [(outside, 1)], cages)
        usable = min(capacity, cages) if capacity_cuts else capacity
        model.constrain([(outside, 1), (trucks, -usable)], high=0)
    if capacity_cuts:
        add_trip_covers(model, case, routes, demand, counts, outside_counts)
    return loads


def route_tiebreak(route: Route) -> float:
    """Infinitesimal lexicographic tie-break favoring wider equal-cost multi-stop coverage.

    Values: 1-stop=+1.0e-4, 2-stop=+0.7e-4, 3-stop=+0.4e-4, 4-stop=+0.1e-4 yuan.
    Step (3e-5) is 30x above HiGHS mip_abs_gap (1e-6), while total shift effect (<0.002 yuan)
    cannot alter any true 0.01-yuan freight difference.
    """
    return max(1e-5, 1e-4 - 3e-5 * (len(route.stops) - 1))


def build_vehicles(model, requests, departures, initial, centers, transfers, case, *, streak_tiebreak=False):
    moves = defaultdict(list)
    work = defaultdict(list)
    actions = defaultdict(list)
    for arc in transfers:
        moves[arc.origin].append(arc)

    prev = defaultdict(list)
    for request in requests:
        day = request.day
        next_state = defaultdict(list)
        for center in centers:
            for streak in range(7):
                rest = model.var()
                next_state[center, 0].append(rest)
                outbound = [rest]
                if streak < 6:
                    streak_pen = (2e-5 * streak) if streak_tiebreak else 0.0
                    local = model.var(cost=streak_pen)
                    outbound.append(local)
                    next_state[center, streak + 1].append(local)
                    work[day, center].append((0, local))
                    actions[day].append((center, streak, None, local, None))
                    for arc in moves[center]:
                        moving = model.var(cost=float(case.prices.transfer_per_km * arc.kilometers) + streak_pen)
                        loads = model.var()
                        outbound.append(moving)
                        next_state[arc.destination, streak + 1].append(moving)
                        work[day, arc.destination].append((arc.arrival, loads))
                        model.constrain([(loads, 1), (moving, -1)], high=0)
                        actions[day].append((center, streak, arc, moving, loads))
                model.equal(
                    [(index, 1) for index in outbound] + [(index, -1) for index in prev[center, streak]],
                    initial[center, streak] if day == requests[0].day else 0,
                )
        for center in centers:
            trips = departures[day, center]
            waiting = work[day, center]
            model.equal(
                [(index, count) for _, index, count in trips] + [(index, -1) for _, index in waiting],
                0,
            )
            if trips and waiting:
                last_arrival = max(arrival for arrival, _ in waiting)
                for departure in sorted({minute for minute, _, _ in trips if minute < last_arrival}):
                    model.constrain(
                        [(index, count) for minute, index, count in trips if minute <= departure]
                        + [(index, -1) for arrival, index in waiting if arrival <= departure],
                        high=0,
                    )
        prev = next_state
    return actions


def validate_window(requests):
    require(bool(requests), "优化窗口为空")
    require(
        [request.day for request in requests] == list(range(requests[0].day, requests[-1].day + 1)),
        "优化窗口须为连续日序",
    )


def fleet_groups(case, transfer, coupling):
    for kind in sorted(case.prices.capacity):
        centers = sorted({slot.center for slot in case.slots.values() if slot.kind == kind})
        if not centers:
            continue
        size = len(centers) if transfer and coupling == "ring" else (2 if transfer else 1)
        for index in range(0, len(centers), size):
            yield kind, centers[index:index + size]


def planning_routes(case, request, kind, centers, serial, delay_limit, candidate_limit, economic_screen):
    routes = [
        route for route in case.eligible(request.day, serial, delay_limit)
        if route.kind == kind and route.center in centers
        and (request.commitment is None or request.commitment.permits(case, route))
    ]
    return screen_routes(case, routes, request, candidate_limit, economic_screen)


def add_planning_freight(model, case, routes, request, capacity_cuts, *, coverage_tiebreak=False):
    demand = {route.key: request.demand[route.key] for route in routes if not route.serial}
    scenarios = (
        [(weight, {key: values[key] for key in demand}) for weight, values in request.scenarios]
        if request.scenarios else [(1.0, demand)]
    )
    guarded = [demand, *(values for _, values in scenarios)]
    fixed = request.commitment
    direct_only = not any(route.serial for route in routes)
    counts = {}
    covers = defaultdict(list)
    for route in routes:
        capacity = case.prices.capacity[route.kind]
        must_run = 0 if fixed is None or route.serial else fixed.retained[route.key]
        largest = max(sum(values[key] for key in route.stops) for values in guarded)
        limit = max(must_run, ceil(largest / capacity))
        if fixed and route.serial and fixed.covered.intersection(route.stops):
            limit = max(1, limit)
        base_trip_cost = 0.0 if direct_only else (
            float(case.prices.trip(route)) + (route_tiebreak(route) if coverage_tiebreak else 0.0)
        )
        counts[route.key] = x = model.var(low=must_run, high=limit, cost=base_trip_cost)
        if route.serial:
            for key in route.stops:
                covers[key].append(x)
        if direct_only:
            min_cages = max(values[route.key] for values in guarded) - case.slots[route.key].outside_limit * capacity
            start = max(must_run, ceil(min_cages / capacity))
            choices = [
                (n, model.var(
                    high=1,
                    cost=sum(weight * float(direct_cost(case, route, values[route.key], n))
                             for weight, values in scenarios),
                ))
                for n in range(start, limit + 1)
            ]
            model.equal([(index, 1) for _, index in choices], 1)
            model.equal([(x, -1)] + [(index, n) for n, index in choices], 0)
    if fixed:
        for key in sorted(fixed.covered.intersection(demand)):
            model.constrain([(index, 1) for index in covers[key]], low=1)
    loads = {}
    if not direct_only:
        # With integer vehicle counts, each cargo assignment is a capacitated min-cost flow.
        loads = add_freight(
            model, case, routes, demand, counts,
            weight=0 if request.scenarios else 1, integer_cages=False, capacity_cuts=capacity_cuts,
        )
        if request.scenarios:
            for weight, values in scenarios:
                add_freight(
                    model, case, routes, values, counts,
                    weight=weight, integer_cages=False, capacity_cuts=capacity_cuts,
                )
    return counts, loads


def optimize(
    case: Case, requests: list[Request], vehicles: dict[str, Vehicle], *,
    serial: bool, transfer: bool, delay_limit: int | None, time_limit: float, gap: float, stats: list,
    coupling: str = "pairs",
    candidate_limit: int | None = None, capacity_cuts: bool = False, economic_screen: bool = False,
    coverage_tiebreak: bool = False, streak_tiebreak: bool = False,
) -> dict[int, Draft]:
    validate_window(requests)
    drafts = {request.day: Draft(Counter(), Counter(), []) for request in requests}
    for kind, centers in fleet_groups(case, transfer, coupling):
        model = Model()
        arcs = [arc for arc in case.transfers.values() if arc.origin in centers and arc.destination in centers] if transfer else []
        occupancy = Counter((v.center, v.streak) for v in vehicles.values() if v.kind == kind and v.center in centers)
        routes_by_day = {}
        counts = {}
        all_loads = {}
        departures = defaultdict(list)
        for request in requests:
            day = request.day
            routes = planning_routes(case, request, kind, centers, serial, delay_limit, candidate_limit, economic_screen)
            routes_by_day[day] = routes
            local_counts, all_loads[day] = add_planning_freight(
                model, case, routes, request, capacity_cuts, coverage_tiebreak=coverage_tiebreak,
            )
            for route in routes:
                index = local_counts[route.key]
                counts[day, route.key] = index
                departures[day, route.center].append((route.departure, index, 1))
        actions = build_vehicles(
            model, requests, departures, occupancy, centers, arcs, case, streak_tiebreak=streak_tiebreak,
        )
        context = f"计划 {requests[0].day}–{requests[-1].day} {kind} {'+'.join(centers)}"
        solution = model.solve(time_limit, gap, context, stats)
        for request in requests:
            day = request.day
            draft = drafts[day]
            for route in routes_by_day[day]:
                draft.counts[route.key] = int(solution[counts[day, route.key]])
                if route.serial:
                    for key in route.stops:
                        draft.serial_cages[key] += int(round(solution[all_loads[day][route.key, key]]))
            for center, streak, arc, index, working in actions[day]:
                if solution[index]:
                    draft.actions.append((
                        kind, center, streak, arc, int(solution[index]),
                        int(solution[working]) if working is not None else int(solution[index]),
                    ))
    return drafts


def nominal_commitment(case: Case, day: int, draft: Draft, as_of_day: int, *, strict_d2_cover=False) -> Commitment:
    retained = {key: min(case.slots[key].scheduled, draft.counts[key]) for key in case.active(day)}
    # In strict mode register every reduced stop on the actual D-2 draft,
    # including pass-through stops. Otherwise filtering tomorrow's routes can
    # remove the very route that witnesses an existing promise.
    visits = {stop for route, n in draft.counts.items() if n and case.routes[route].serial
              for stop in case.routes[route].stops} if strict_d2_cover else set()
    covered = frozenset(
        key for key, count in retained.items()
        if count < case.slots[key].scheduled and (draft.serial_cages[key] > 0 or key in visits)
    )
    proposed_paths = frozenset(
        key for key, count in draft.counts.items()
        if count and case.routes[key].serial and covered.intersection(case.routes[key].stops)
    )
    return Commitment(as_of_day, retained, covered, proposed_paths, strict_d2_cover=strict_d2_cover)


def assign(case: Case, day: int, draft: Draft, vehicles: dict[str, Vehicle], recorded_day: int) -> DayPlan:
    pools = defaultdict(deque)
    for vehicle in sorted(vehicles.values(), key=lambda v: v.number):
        pools[vehicle.kind, vehicle.center, vehicle.streak].append(vehicle.number)
    ready = defaultdict(list)
    moves = []
    for kind, center, streak, arc, count, working in draft.actions:
        pool = pools[kind, center, streak]
        require(len(pool) >= count, f"聚合流无法映射到车号：{day}, {center}, {kind}, {streak}")
        selected = [pool.popleft() for _ in range(count)]
        if arc is None:
            ready[kind, center].extend((0, number) for number in selected)
        else:
            moves.extend(AssignedMove(number, arc) for number in selected)
            ready[kind, arc.destination].extend((arc.arrival, number) for number in selected[:working])
    for group, items in ready.items():
        ready[group] = deque(sorted(items))
    trips = []
    ordered = sorted(
        (case.routes[key] for key, count in draft.counts.items() if count),
        key=lambda route: (route.departure, route.key),
    )
    for route in ordered:
        pool = ready[route.kind, route.center]
        for _ in range(draft.counts[route.key]):
            require(bool(pool) and pool[0][0] <= route.departure, f"没有按时可用的车辆：{day}, {route.key}")
            _, vehicle = pool.popleft()
            trips.append(AssignedTrip(vehicle, route))
    require(not any(ready.values()), f"载货状态流与发车数不一致：{day}")
    return DayPlan(day, recorded_day, tuple(trips), tuple(moves))


def actual_loads(case: Case, actual: dict[Key, int], routes: list[Route], time_limit: float, stats: list, context: str):
    counts = Counter(route.key for route in routes)
    routes_by_key = {route.key: route for route in routes}
    price = case.prices
    if not any(route.serial for route in routes):
        return {key: (min(cages, counts[key] * price.capacity[case.slots[key].kind]),) for key, cages in actual.items()}
    model = Model()
    fixed = {key: model.var(low=count, high=count) for key, count in counts.items()}
    loads = add_freight(model, case, list(routes_by_key.values()), actual, fixed)
    solution = model.solve(time_limit, 0, context, stats)
    return {
        key: tuple(int(solution[loads[key, stop]]) for stop in route.stops)
        for key, route in routes_by_key.items()
    }
