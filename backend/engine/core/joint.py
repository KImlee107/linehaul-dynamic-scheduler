"""D-1 mixed type planning. All decisions use distributions at the lock time."""
from collections import Counter, defaultdict
from dataclasses import replace
from math import ceil, erfc, gcd, sqrt

from .data import require
from .flex import refine
from .model import Model


def day_limit(streaks, tomorrow):
    """Least-streak-first sends no more than N - tomorrow five-day drivers."""
    spare = max(0, len(streaks) - tomorrow)
    return min(sum(x < 6 - offset for x in streaks) + offset * spare for offset in range(7))


def peak_reserve(prices, streaks, tomorrow):
    """Charge the marginal cost of losing a needed vehicle to mandatory rest.

    Idle today or already on day six means available tomorrow. If the native
    large pool is saturated, allow shared capacity to absorb its excess.
    This is a soft D-1 price. It cannot force an infeasible cover.
    """
    cap = prices.capacity
    projected = tomorrow.copy()
    projected["14T"] += max(0, projected["30T"] - len(streaks["30T"]) * cap["30T"])
    reserve = {}
    for kind, days in streaks.items():
        size = len(days)
        need = min(size, ceil(projected[kind] / cap[kind]))
        cheap = sum(x < 5 for x in days) + size - need
        if cheap < sum(x < 6 for x in days):
            premium = (prices.outside_multiple - 1) * prices.minimum[kind]
            reserve[kind] = cheap, float(premium + prices.overflow_per_cage * cap[kind] / 2)
    return reserve


def trip_risk(prices, mean, sigma, capacity):
    """Expected fee of the first unserved native-large overflow truck."""
    if sigma <= 0:
        probability = float(mean > capacity)
    else:
        probability = 0.5 * erfc((capacity + .5 - mean) / (sqrt(2) * sigma))
    return float(prices.minimum["30T"] * prices.outside_multiple) * probability


def worth_second(prices, mean, sigma, fee, a=(), b=()):
    cap = prices.capacity["14T"]
    threshold = float(prices.threshold("14T"))
    if a and b:
        # Integrate both marginal integer distributions, retaining separated
        # modes around the single-truck threshold.
        outside = fee * float(prices.outside_multiple)
        overflow = float(prices.overflow_per_cage)
        loss = float(prices.underload_per_cage)
        expected = 0.
        for x, wx in a:
            for y, wy in b:
                q = x + y
                extra = (outside + (q - cap) * overflow) if q > cap else 0.
                shortage = max(0, 2 * threshold - q) - max(0, threshold - q)
                expected += wx * wy * (extra - shortage * loss)
        return expected >= fee
    penalty = max(0, 2 * threshold - mean) * float(prices.underload_per_cage)
    miss = .5 * erfc((cap + .5 - mean) / (sqrt(2) * max(.01, sigma)))
    overflow = float(prices.overflow_per_cage) * max(1., mean - cap)
    return fee + penalty <= miss * (float(prices.outside_multiple) * fee + overflow)


def rounded_demands(case, signals):
    """Largest remainders preserve the center, slot and native stream total."""
    groups = defaultdict(list)
    for k in sorted(signals):
        slot = case.slots[k]
        groups[slot.center, slot.slot, slot.kind].append(k)
    qty = {k: int(s.mean) for k, s in signals.items()}
    for keys in groups.values():
        mean = sum(signals[k].mean for k in keys)
        target = round(mean)
        if case.slots[keys[0]].kind == "14T" and len(keys) == 2:
            # Compare a second native hire including underload with the
            # expected emergency charge at the cheaper of the two stops.
            cap = case.prices.capacity["14T"]
            sigma = sqrt(sum(signals[k].sigma**2 for k in keys))
            fee = min(float(case.prices.trip(case.routes[k])) for k in keys)
            if target > cap and not worth_second(case.prices, mean, sigma, fee,
                                                 signals[keys[0]].masses, signals[keys[1]].masses):
                target = max(cap, sum(signals[k].floor for k in keys))
                while sum(qty[k] for k in keys) > target:
                    eligible = [k for k in keys if qty[k] > signals[k].floor]
                    qty[max(eligible, key=lambda k: qty[k] - signals[k].mean)] -= 1
        gap = target - sum(qty[k] for k in keys)
        for k in sorted(keys, key=lambda k: (qty[k] - signals[k].mean, k))[:gap]:
            qty[k] += 1
    return qty, list(groups.values())


def capacity_envelope(m, prices, groups, signals, qty, incident, error):
    """Valid integer covers plus a risk price for exposed proper subsets.

    A truck touching two members of a subset only counts once. The exposure
    term is an objective preference, not a claim that the forecast is exact.
    """
    unit = gcd(*prices.capacity.values())
    biggest = max(prices.capacity.values())
    for keys in groups:
        for i in range(len(keys)):
            terms = {}
            load = 0
            mean = variance = 0.0
            for j in range(i, len(keys)):
                k = keys[j]
                terms.update(incident[k])
                load += qty[k]
                mean += signals[k].mean
                variance += signals[k].sigma**2
                units = ceil(load / unit)
                coverage = [(n, cap // unit) for n, cap in terms.items()]
                # Risk policy for a stand-alone downgrade, including one serial
                # visit if it is the only truck able to pick up this station.
                if i == j and units == 1 and max(terms.values()) > unit and (
                    mean + max(2, (1.25 + error / 20) * sqrt(variance)) > unit
                ):
                    units = 2
                m.constrain(coverage, low=units)
                if load % biggest and load % biggest <= biggest - unit:
                    m.constrain([(n, 1) for n in terms], low=ceil(load / biggest))
                if (len(keys) >= 3 and j - i + 1 == len(keys) and unit * units - mean < sqrt(variance)
                        and mean < biggest * len(keys)):
                    risk = trip_risk(prices, mean, sqrt(variance), unit * units)
                    slack = m.var(0, 1, cost=risk, integer=False)
                    m.constrain(coverage + [(slack, 1)], low=units + 1)
                if j - i + 1 < len(keys) and unit * units - mean < 2.5 * sqrt(variance):
                    tail = 0.5 * erfc((unit * units + 0.5 - mean) / sqrt(2 * variance))
                    slack = m.var(0, 1, cost=650 * tail, integer=False)
                    m.constrain(coverage + [(slack, 1)], low=units + 1)


def upgrade_allowed(route, signals, error, busy):
    """Only long, well-supported small-truck serials may draw large vehicles."""
    threshold = 96 + max(0, error - 10) * 0.6
    return (busy and route.serial and route.kind == "14T"
            and sum(signals[k].mean for k in route.stops) >= threshold
            and sum(signals[k].floor for k in route.stops) >= 84)


def schedule(case, routes, signals, pool, hold, stats, tag, *,
             error, protect=False, fixed_types=False, limit=8.0, reserve=None):
    """One center, jointly for both departures. The second flow witnesses
    feasibility of all hard minima even at the simultaneous lower envelope.
    """
    m, p = Model(), case.prices
    qty, groups = rounded_demands(case, signals)
    fleet, pickups, floors = defaultdict(list), defaultdict(list), defaultdict(list)
    coverage, capacity, variables = defaultdict(list), defaultdict(list), {}
    large = sum(s.mean for k, s in signals.items() if case.slots[k].kind == "30T")
    needed = ceil(large / p.capacity["30T"])
    busy = needed >= pool["30T"] and needed > 0
    up, down = [], []
    for r in routes:
        if not hold.permits(case, r):
            continue
        amount = sum(qty[k] for k in r.stops)
        safe_volume = sum(signals[k].floor for k in r.stops)
        for kind in sorted(p.capacity):
            native = kind == r.kind
            if not native and (fixed_types or (kind == "30T" and not upgrade_allowed(r, signals, error, busy))):
                continue
            cap = p.capacity[kind]
            threshold = ceil(p.threshold(kind))
            keep = hold.retained[r.key] if native and not r.serial else 0
            hard = protect or not native
            high = min(pool[kind], max(keep, ceil(amount / cap)))
            if r.serial:
                high = min(high, min(signals[k].floor for k in r.stops))
            if hard:
                high = min(high, keep + safe_volume // threshold)
            require(high >= keep, "retained vehicle unavailable")
            if not high:
                continue
            # Favor flexible routes among economically equivalent choices.
            price = float(p.trip(replace(r, kind=kind))) - 0.001 * (len(r.stops) - 1)
            n = variables[r.key, kind] = m.var(keep, high, cost=price)
            fleet[kind].append((n, 1))
            if not native:
                (up if kind == "30T" else down).append(n)
            loads, minimum_flow = [], []
            for k in r.stops:
                y = m.var(0, min(qty[k], high * cap), integer=False)
                pickups[k].append((y, 1))
                loads.append((y, 1))
                capacity[k].append((n, cap))
                m.constrain([(y, 1), (n, -1)], low=0)
                if r.serial:
                    coverage[k].append((n, 1))
                if hard and r.serial:
                    z = m.var(0, signals[k].floor, integer=False)
                    m.constrain([(z, 1), (n, -1)], low=0)
                    minimum_flow.append((z, 1))
                    floors[k].append((z, 1))
                else:
                    floors[k].append((n, threshold if hard else 1))
            m.constrain(loads + [(n, -cap)], high=0)
            if hard:
                m.constrain(loads + [(n, -threshold)], low=-keep * (threshold - 1))
                if minimum_flow:
                    m.equal(minimum_flow + [(n, -threshold)], 0)
            if not hard or keep:
                loss = m.var(cost=p.underload_per_cage, integer=False)
                m.constrain(loads + [(loss, 1), (n, -threshold)], low=0)
    for k, q in sorted(qty.items()):
        route = case.routes[k]
        if k in hold.covered:
            m.constrain(coverage[k], low=1)
        if floors[k]:
            keep = hold.retained[k] if protect else 0
            m.constrain(floors[k], high=signals[k].floor + keep * (ceil(p.threshold(route.kind)) - 1))
        cap = p.capacity[route.kind]
        n = m.var(0, min(case.slots[k].outside_limit, ceil(q / cap)), cost=p.trip(route) * p.outside_multiple)
        y = m.var(0, q, cost=p.overflow_per_cage, integer=False)
        m.constrain([(y, 1), (n, -cap)], high=0)
        m.equal(pickups[k] + [(y, 1)], q)
        capacity[k].append((n, cap))
    if up:
        # In each center the reverse move is mandatory. At full native
        # demand, the common 30T capacity row forces a real slot release.
        m.constrain([(n, 1) for n in up] + [(n, -1) for n in down], high=0)
    for kind, terms in fleet.items():
        m.constrain(terms, high=pool[kind])
        if reserve and kind in reserve:
            cheap, price = reserve[kind]
            if pool[kind] > cheap:
                excess = m.var(0, pool[kind] - cheap, cost=price, integer=False)
                m.constrain(terms + [(excess, -1)], high=cheap)
    capacity_envelope(m, p, groups, signals, qty, capacity, error)
    x = m.solve(limit, 0.0001, tag, stats, single_thread=True)
    counts = Counter({pair: int(x[n]) for pair, n in variables.items() if x[n]})
    return refine(case, counts, routes, signals, groups, qty, hold, protect)


def safe_schedule(case, routes, lower, pool, hold, protect, fixed_types=False):
    """Deterministic D-1 recovery with neither solver nor changes to locks.

    Cover one native stream at a time. For each subset of its stations,
    reserve one cage per visit plus all residual minima of trucks confined
    to that subset. These are the Hall inequalities for mandatory freight.
    Backtrack on capacity or pool conflicts. Extra demand can use the
    separate original direct emergency quota at D0.
    """
    from functools import lru_cache
    import numpy as np
    from .flex import masks, profile

    available, remaining = pool.copy(), lower.copy()
    orders = Counter()
    streams = defaultdict(list)
    for k in sorted(lower):
        slot = case.slots[k]
        streams[slot.slot, slot.kind].append(k)
        n = hold.retained[k]
        if n:
            available[slot.kind] -= n
            orders[k, slot.kind] = n
            remaining[k] -= n
    if min(available.values()) < 0 or min(remaining.values(), default=0) < 0:
        return None

    groups = []
    for (_, native), keys in sorted(streams.items()):
        required = hold.covered.intersection(keys)
        if not required:
            continue
        index = {k: i for i, k in enumerate(keys)}
        supply = masks(len(keys)) @ np.array([remaining[k] for k in keys])
        choices = defaultdict(list)
        for r in routes:
            if not r.serial or r.stops[0] not in index or not hold.permits(case, r):
                continue
            for t in (native, "14T") if native == "30T" and not fixed_types else (native,):
                cap = case.prices.capacity[t]
                target = ceil(case.prices.threshold(t))
                need = target if protect or t != native else len(r.stops)
                pattern = tuple(index[k] for k in r.stops)
                minimum = profile(len(keys), pattern, cap, need, target)[1]
                if np.any(minimum > supply):
                    continue
                entry = ((t != native, -len(required.intersection(r.stops)), r.kilometers, r.key),
                         t, r, minimum)
                for k in r.stops:
                    if k in required:
                        choices[k].append(entry)
        for paths in choices.values():
            paths.sort(key=lambda e: e[0])
        groups.append((required, supply, choices))

    @lru_cache(maxsize=None)
    def visit(i, big, small):
        if i == len(groups):
            return ()
        required, supply, choices = groups[i]

        def search(todo, left, n30, n14):
            if not todo:
                return visit(i + 1, n30, n14)
            # Try the most constrained stop first. A route with no newly
            # covered stop cannot make a minimum-load cover more feasible.
            key = min(todo, key=lambda k: (len(choices[k]), k))
            for _, t, route, minimum in choices[key]:
                if not (n30 if t == "30T" else n14) or np.any(minimum > left):
                    continue
                tail = search(todo.difference(route.stops), left - minimum,
                              n30 - (t == "30T"), n14 - (t == "14T"))
                if tail is not None:
                    return ((route.key, t),) + tail
            return None

        return search(required, supply, big, small)

    serial = visit(0, available["30T"], available["14T"])
    if serial is None:
        return None
    orders.update(serial)
    return orders
