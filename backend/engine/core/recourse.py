"""Exact D0 loading for a fixed plan. No future batch and no change of truck.

Subtract one cage per visit. Remaining cages form a bipartite flow between
carrier groups and stops. With uniform underload and overflow prices the
economic priorities are nested: hard lower bounds, then threshold, then full
own capacity, then outside. An augmenting path may change destinations but
never reduces an earlier carrier's total. Thus each level reaches its max
flow before the next level is opened. The resulting underload and outside
cage totals do not depend on which feasible outside capacity vector is used.
We can minimize outside fixed fees separately by the capacitated Hall cuts.
"""
from collections import defaultdict
from dataclasses import replace
from decimal import Decimal
from heapq import heappop, heappush
from math import ceil

from .data import require


def external_cover(residual, carriers, unit, fees, limits):
    """Cheapest integer direct cover, at most seven destinations per group.

    For every set S of stations, capacity touching S plus the direct cover
    in S must meet its residual demand. The max-flow min-cut theorem makes
    these inequalities sufficient. Branch only on a violated cut: at least
    one of its stations must gain a truck in every feasible completion.
    """
    n = len(residual)
    cuts, least = [], [0] * n
    bounds = [min(limits[i], ceil(q / unit)) for i, q in enumerate(residual)]
    for mask in range(1, 1 << n):
        subset = tuple(i for i in range(n) if mask & (1 << i))
        gap = sum(residual[i] for i in subset) - sum(c for path, c in carriers if path & mask)
        if gap > 0:
            need = ceil(gap / unit)
            require(need <= sum(bounds[i] for i in subset), "outside capacity exhausted")
            if len(subset) == 1:
                least[subset[0]] = need
            else:
                cuts.append((subset, need))
    cuts.sort(key=lambda pair: (len(pair[0]), -pair[1], pair[0]))
    start = tuple(least)
    queue, seen = [(sum(x * fee for x, fee in zip(start, fees)), start)], {start}
    while queue:
        cost, current = heappop(queue)
        for subset, need in cuts:
            if sum(current[i] for i in subset) >= need:
                continue
            for i in subset:
                if current[i] < bounds[i]:
                    child = current[:i] + (current[i] + 1,) + current[i + 1:]
                    if child not in seen:
                        seen.add(child)
                        heappush(queue, (cost + fees[i], child))
            break
        else:
            return current
    raise ValueError("outside limit provides no feasible cut cover")


def allocate(qty, stops, hard, economy, caps, unit, fees, limits, counts=None):
    """Successive augmentations on an integral network. One native stream."""
    counts = counts if counts is not None else [1] * len(stops)
    visits = list(stops)
    left = list(qty)
    fixed = []
    for route, n in zip(visits, counts):
        fixed.append(n * len(route))
        for k in route:
            left[k] -= n
    require(min(left) >= 0, "minimum one cage per vehicle and stop unavailable")
    residual = tuple(left)
    loads = [dict.fromkeys(route, 0) for route in visits]
    total = fixed.copy()

    def fill(i, need, seen):
        # A depth-first augmenting path, alternating stop and carrier arcs.
        if i in seen:
            return 0
        seen.add(i)
        for k in visits[i]:
            if left[k]:
                amount = min(left[k], need)
                loads[i][k] += amount
                left[k] -= amount
                return amount
        for k in visits[i]:
            for j in range(len(loads)):
                if j in seen or not loads[j].get(k):
                    continue
                amount = fill(j, min(need, loads[j][k]), seen)
                if amount:
                    loads[j][k] -= amount
                    loads[i][k] += amount
                    return amount
        return 0

    def augment(i, bound):
        while total[i] < bound:
            sent = fill(i, bound - total[i], set())
            if not sent:
                break
            total[i] += sent

    for targets in (hard, economy, caps):
        for i, bound in enumerate(targets):
            augment(i, bound)
            require(total[i] >= hard[i], "minimum locked departure volume unavailable")
        if not any(left):
            break

    outside = [0] * len(qty)
    if any(left):
        carriers = [(sum(1 << k for k in route), cap - base)
                    for route, cap, base in zip(stops, caps, fixed)]
        chosen = external_cover(residual, carriers, unit, fees, limits)
        for k, count in enumerate(chosen):
            if count:
                i = len(loads)
                visits.append((k,))
                loads.append({k: 0})
                total.append(0)
                augment(i, count * unit)
                outside[k] = total[i]
        require(not any(left), "outside allocation incomplete")
    return [tuple(loads[i][k] + counts[i] for k in route) for i, route in enumerate(stops)], outside


def locked_loads(case, demand, locked, hold, protect):
    """Solve one center and slot; serial routes connect only like native types."""
    p = case.prices
    streams, pairs = defaultdict(list), defaultdict(list)
    for k in sorted(demand):
        streams[case.slots[k].kind].append(k)
    for pair, n in sorted(locked.items()):
        if n:
            pairs[case.routes[pair[0]].kind].append(pair)
    loads, outside, bill = {}, {}, Decimal(0)
    for native, keys in streams.items():
        index = {k: i for i, k in enumerate(keys)}
        visits, hard, economy, caps, counts = [], [], [], [], []
        for pair in pairs[native]:
            key, t = pair
            r = case.routes[key]
            n = locked[pair]
            keep = hold.retained[key] if t == native and not r.serial else 0
            threshold = ceil(p.threshold(t))
            minimum = threshold * (n - keep) + keep if protect or t != native else 0
            hard.append(max(minimum, n * len(r.stops)))
            visits.append(tuple(index[k] for k in r.stops))
            economy.append(n * threshold)
            caps.append(n * p.capacity[t])
            counts.append(n)
            bill += n * p.trip(replace(r, kind=t))
        fees = [p.trip(case.routes[k]) * p.outside_multiple for k in keys]
        unit = p.capacity[native]
        flow, extra = allocate([demand[k] for k in keys], visits, hard, economy, caps, unit,
                               fees, [case.slots[k].outside_limit for k in keys], counts)
        for pair, chunks, threshold in zip(pairs[native], flow, economy):
            loads[pair] = chunks
            bill += max(0, threshold - sum(chunks)) * p.underload_per_cage
        for k, qty, fee in zip(keys, extra, fees):
            outside[k] = qty
            bill += ceil(qty / unit) * fee + qty * p.overflow_per_cage
    return loads, outside, bill
