"""Combine the two owned vehicle pools at D-1, then reload locked trips per slot."""

from collections import Counter, defaultdict
from dataclasses import replace
from math import ceil, gcd
from time import perf_counter

from .recourse import locked_loads

from .data import require
from .model import Model, NoIncumbent, AssignedTrip, DayPlan
from .replay import Trip, balanced_loads


def register_routes(case, day, provisional):
    """D-2 only. Complete orphaned coverage before sealing the commitment.

    V5 can register just the stops that received cargo in a draft. In strict
    registration a reduced stop on the path must also be registered even if it
    received zero in that draft. Choose the fewest additions, then shortest.
    """
    require(provisional.recorded_day == max(0, day - 2), "invalid registration day")
    paths = [r for r in case.eligible(day, True) if r.serial]
    covered = set(provisional.covered)
    for k in sorted(provisional.covered):
        candidates = [r for r in paths if k in r.stops]
        require(candidates, f"no serial candidate for {k}")

        def missing(r):
            return {s for s in r.stops if not provisional.retained[s] and s not in covered}

        best = min(candidates, key=lambda r: (len(missing(r)), r.kilometers, r.name))
        covered.update(missing(best))
    return replace(provisional, covered=frozenset(covered), strict_d2_cover=True)


def capacity_cuts(case, m, demand, capacities):
    """Round up capacity required in consecutive intervals of each line group.
    Each vehicle intersecting that interval is counted exactly once. For the
    official routes the 60-cage unit tightens the continuous relaxation.
    """
    groups = defaultdict(list)
    unit = gcd(*case.prices.capacity.values())
    for k in sorted(demand):
        slot = case.slots[k]
        groups[slot.center, slot.kind, slot.slot].append(k)
    for keys in groups.values():
        for i in range(len(keys)):
            terms = {}
            total = 0
            for key in keys[i:]:
                total += demand[key]
                terms.update(capacities[key])
                m.constrain([(n, cap // unit) for n, cap in terms.items()], low=ceil(total / unit))


def dispatch(
    case,
    routes,
    demand,
    stats,
    tag,
    *,
    pool=None,
    commitment=None,
    fixed=None,
    buffer=0.08,
    limit=0.45,
    all_new=False,
    fixed_types=False,
    enhanced=False,
):
    """D-1 gets integer trip counts. D0 fixes all owned trips and solves loads only.

    Aggregate by (path, vehicle type). Once counts are fixed, flow has integral
    capacities and supplies. Keep explicit integer loads in the actual replay.
    No cross-center transfers. Outsourcing is direct on the original type.
    """
    planning = fixed is None
    m, p = Model(), case.prices
    supply, fleet, cover = defaultdict(list), defaultdict(list), defaultdict(list)
    variables, loads, outsourced = {}, {}, {}
    capacities = defaultdict(list)
    for r in routes:
        for kind, cap in p.capacity.items():
            pair = (r.key, kind)
            original = kind == r.kind
            if fixed_types and not original:
                continue
            keep = commitment.retained[r.key] if original and not r.serial else 0
            if planning:
                if not commitment.permits(case, r):
                    continue
                low, high = keep, min(pool[kind], max(1, ceil(sum(demand[k] for k in r.stops) / cap)))
            else:
                low = high = fixed[pair]
            if not high:
                require(not keep, "locked trip unavailable")
                continue
            selected = replace(r, kind=kind)
            n = variables[pair] = m.var(low, high, cost=p.trip(selected))
            fleet[kind].append((n, 1))
            flow = []
            for k in r.stops:
                q = m.var(0, demand[k], integer=not planning)
                supply[k].append((q, 1))
                flow.append((q, 1))
                capacities[k].append((n, cap))
                if enhanced:
                    # At least one cage per stop on EVERY booked truck.
                    m.constrain([(q, 1), (n, -1)], low=0)
                if r.serial:
                    cover[k].append((n, 1))
            loads[pair] = flow
            m.constrain(flow + [(n, -cap)], high=0)
            threshold = ceil(p.threshold(kind))
            if not original or all_new:
                minimum = min(cap, threshold + (ceil(cap * buffer) if planning else 0))
                # Retained direct trips may still pay the original low-load charge.
                m.constrain(flow + [(n, -minimum)], low=-keep * (minimum - int(enhanced)))
            loss = m.var(cost=p.underload_per_cage, integer=False)
            m.constrain(flow + [(loss, 1), (n, -threshold)], low=0)
    for k, qty in demand.items():
        r = case.routes[k]
        if k in commitment.covered:
            m.constrain(cover[k], low=1)
        n = m.var(0, case.slots[k].outside_limit, cost=p.trip(r) * p.outside_multiple)
        q = m.var(0, qty, cost=p.overflow_per_cage, integer=not planning)
        m.constrain([(q, 1), (n, -p.capacity[r.kind])], high=0)
        m.equal(supply[k] + [(q, 1)], qty)
        outsourced[k] = q
        capacities[k].append((n, p.capacity[r.kind]))
    if planning:
        if enhanced:
            capacity_cuts(case, m, demand, capacities)
        for kind, terms in fleet.items():
            m.constrain(terms, high=pool[kind])
    x = m.solve(limit, 0.003 if planning else 0, tag, stats, single_thread=True)
    counts = Counter({pair: int(x[n]) for pair, n in variables.items() if x[n]})
    if planning:
        return counts
    return (
        {pair: tuple(int(x[q]) for q, _ in terms) for pair, terms in loads.items()},
        {k: int(x[q]) for k, q in outsourced.items()},
    )


def make_plan(
    case,
    day,
    before,
    commitment,
    forecast,
    stats,
    *,
    buffer=0.08,
    all_new=False,
    limit=0.45,
    fixed_types=False,
    enhanced=False,
):
    if day == 1:
        require(not forecast, "day one has no D-1 decision")
    else:
        require(set(forecast) == set(case.active(day)), "incomplete forecast")
    vehicles = defaultdict(list)
    for v in sorted(before.values(), key=lambda v: (v.streak, v.number), reverse=True):
        if v.streak < 6:
            vehicles[v.center, v.kind].append(v.number)
    assignments = []
    for center in sorted({case.slots[k].center for k in case.active(day)}):
        pool = {kind: len(vehicles[center, kind]) for kind in case.prices.capacity}
        if day == 1:
            counts = Counter(
                {
                    (k, case.slots[k].kind): commitment.retained[k]
                    for k in case.active(day)
                    if case.slots[k].center == center
                }
            )
        else:
            routes = [r for r in case.eligible(day, True) if r.center == center]
            qty = {k: q for k, q in forecast.items() if case.slots[k].center == center}
            args = dict(
                pool=pool,
                commitment=commitment,
                buffer=buffer,
                all_new=all_new,
                fixed_types=fixed_types,
                enhanced=enhanced,
            )
            try:
                counts = dispatch(case, routes, qty, stats, f"plan-{day}-{center}", limit=limit, **args)
            except NoIncumbent as exc:
                if exc.status != 1:
                    raise
                counts = dispatch(
                    case, routes, qty, stats, f"retry-{day}-{center}", limit=max(limit * 2, 5), **args
                )
        for (key, kind), n in sorted(counts.items()):
            route = replace(case.routes[key], kind=kind)
            for _ in range(n):
                assignments.append(AssignedTrip(vehicles[center, kind].pop(), route))
    return DayPlan(day, day - 1, tuple(assignments))


def direct_split(total):
    """One native 30T and one added 14T. Allocate to both economic thresholds."""
    require(43 <= total <= 180, "outside feasible interval for 30T + 14T")
    small = min(60, max(42, total - 84))
    return total - small, small


def execute_slot(case, plan, commitment, slot, actual, stats, *, all_new=False, enhanced=False):
    require(set(actual) == {k for k in case.active(plan.day) if k[1] == slot}, "incomplete actual batch")
    by_pair = defaultdict(list)
    for a in plan.trips:
        if a.route.slot == slot:
            by_pair[a.route.key, a.route.kind].append(a)
    locked = Counter({key: len(values) for key, values in by_pair.items()})
    routes = [case.routes[k] for k in sorted({k for k, _ in locked})]
    loads, outside = {}, {}
    # After D-1 vehicle assignment, streams from different centers are independent.
    for center in sorted({case.slots[k].center for k in actual}) if enhanced else [None]:
        demand = {k: v for k, v in actual.items() if center is None or case.slots[k].center == center}
        tag = f"load-{plan.day}-{slot}-{center}"
        if enhanced:
            start = perf_counter()
            fleet = {pair: n for pair, n in locked.items() if case.routes[pair[0]].center == center}
            freight, extra, bill = locked_loads(case, demand, fleet, commitment, all_new)
            stats.append(dict(part=tag + "-flow", status=0, seconds=perf_counter() - start,
                              objective=bill, lower_bound=bill, gap=0, variables=sum(map(len, freight.values())),
                              repaired=False))
        else:
            freight, extra = dispatch(case, routes, demand, stats, tag, commitment=commitment,
                                      fixed=locked, limit=4, all_new=all_new)
        loads.update(freight)
        outside.update(extra)
    for k in sorted(actual):
        big, small = (k, "30T"), (k, "14T")
        if (case.slots[k].kind == "30T" and locked[big] == locked[small] == 1
                and case.prices.capacity == {"30T": 120, "14T": 60}
                and case.prices.threshold("14T") == 42 and case.prices.threshold("30T") == 84):
            total = loads[big][0] + loads[small][0]
            if not enhanced and total < 43:
                continue
            large_q, small_q = direct_split(total)
            loads[big], loads[small] = (large_q,), (small_q,)
    output = []
    for pair, group in by_pair.items():
        chunks = balanced_loads(loads[pair], len(group))
        path, kind = pair
        if all_new and not group[0].route.serial and kind == case.routes[path].kind:
            # Low-load charges are allowed for retained trips. Assign at least
            # the threshold to each new trip before charging any residual loss.
            keep = commitment.retained[path]
            minimum = ceil(case.prices.threshold(kind))
            if keep and sum(loads[pair]) < minimum * len(group):
                residual = sum(loads[pair]) - minimum * (len(group) - keep)
                require(residual >= 0, "not enough for additional direct trips")
                chunks = balanced_loads((residual,), keep) + [(minimum,)] * (len(group) - keep)
        for a, load in zip(group, chunks):
            output.append(Trip(a.vehicle, a.route, load))
    for k, q in sorted(outside.items()):
        r = case.routes[k]
        cap = case.prices.capacity[r.kind]
        for i in range(ceil(q / cap)):
            amount = min(cap, q)
            output.append(Trip(f"EXT-{plan.day:02}-{k[0]}-{slot}-{i+1}", r, (amount,), True))
            q -= amount
    return output
