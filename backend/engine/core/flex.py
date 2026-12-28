"""Compare alternative routes for the same fleet before D-1 is sealed.

For every subset of destinations, account for the mandatory one-cage drops
outside it. The two lower profiles describe hard load and economic thresholds.
This is a neighborhood search on the D-1 forecast, never a D0 substitution.
"""
from collections import Counter, defaultdict
from functools import lru_cache
from math import ceil, erfc, sqrt

import numpy as np


@lru_cache(maxsize=10)
def masks(n):
    return ((np.arange(1 << n)[:, None] >> np.arange(n)) & 1).astype(np.int32)


@lru_cache(maxsize=2048)
def profile(n, stops, cap, hard, threshold):
    visits = masks(n)[:, stops].sum(axis=1)
    inside = visits == len(stops)
    # Every listed destination receives a positive integer shipment.
    return np.array([np.where(visits, cap - (len(stops) - visits), 0),
                     np.where(inside, max(hard, len(stops)), visits),
                     np.where(inside, threshold, visits)])


def refine(case, counts, routes, signals, groups, qty, hold, protect):
    """Trade small mileage premiums for lower overflow risk at fixed fleet size."""
    by_key = defaultdict(list)
    for r in routes:
        if hold.permits(case, r):
            by_key[r.stops[0]].append(r)
    p = case.prices
    selected = defaultdict(list)
    for (k, t), amount in counts.items():
        r = case.routes[k]
        keep = hold.retained[k] if not r.serial and t == r.kind else 0
        selected[r.slot, r.kind].extend((r, t, i < keep) for i in range(amount))
    for keys in groups:
        size = len(keys)
        if size < 3 or size > 9:
            continue
        trips = selected[keys[0][1], case.slots[keys[0]].kind]
        # Concentrate on cheap local insurance when total own capacity suffices.
        if sum(p.capacity[t] for _, t, _ in trips) < sum(qty[k] for k in keys):
            continue
        index = {k: i for i, k in enumerate(keys)}
        base = masks(size)
        bounds = base @ np.array([[signals[k].mean, signals[k].sigma**2, signals[k].floor, qty[k]]
                                   for k in keys])
        mean, variance, safe, target = bounds.T
        std = np.sqrt(np.maximum(variance, 0.01))
        candidates = [r for k in keys for r in by_key[k]]
        visits = Counter(k for r, _, _ in trips if r.serial for k in r.stops)

        def view(r, t, retained=False):
            threshold = ceil(p.threshold(t))
            minimum = threshold if r.kind != t or (protect and not retained) else 0
            return profile(size, tuple(index[k] for k in r.stops), p.capacity[t], minimum, threshold)

        def risk(values):
            z = (mean[1:-1] - values[0, 1:-1] - 0.5) / std[1:-1]
            # Price the dominant exposed subset. A much smaller secondary
            # score breaks ties between routes with the same worst exposure.
            fee = float(p.minimum["30T"] * p.outside_multiple)
            worst = z.max()
            tail = .5 * erfc(-worst / sqrt(2)) if worst > -4 else 0.
            return fee * tail + .01 * np.maximum(0, z + 3).sum()

        current = sum(view(r, t, kept) for r, t, kept in trips)
        if np.any(current[0] < target):
            continue
        score = risk(current)
        for pos, (r, kind, kept) in enumerate(trips):
            if score <= 1e-10:
                break
            if kept:
                continue
            others = current - view(r, kind, kept)
            needed = {k for k in r.stops if r.serial and visits[k] == 1 and k in hold.covered}
            best, optimum = r, score
            lost = (current[2] - target).max()
            price = max(p.minimum[kind], p.rate[kind] * r.kilometers)
            for alt in candidates:
                if alt == r or (needed and (not alt.serial or not needed.issubset(alt.stops))):
                    continue
                premium = float(max(p.minimum[kind], p.rate[kind] * alt.kilometers) - price)
                if premium > optimum:
                    continue
                trial = others + view(alt, kind)
                if (np.any(trial[0] < target) or np.any(trial[1] > safe)
                        or (trial[2] - target).max() > lost):
                    continue
                value = risk(trial)
                if value + premium < optimum - 1e-10:
                    score, best, current, optimum = value, alt, trial, value + premium
            if best != r:
                trips[pos] = best, kind, kept
                counts[r.key, kind] -= 1
                counts[best.key, kind] += 1
                if r.serial:
                    visits.subtract(r.stops)
                if best.serial:
                    visits.update(best.stops)
        if score < 10:
            continue
        # One route alone sometimes cannot move without dropping a promised
        # endpoint. Try a simultaneous repair of two unfrozen routes.
        options = {}
        for t in sorted({kind for _, kind, keep in trips if not keep}):
            options[t] = [(a, view(a, t), float(max(p.minimum[t], p.rate[t] * a.kilometers)),
                           set(a.stops) if a.serial else set()) for a in candidates]
        best_pair, best_score = None, score
        lost = (current[2] - target).max()
        for i, (a, ta, keep_a) in enumerate(trips):
            if keep_a:
                continue
            for b, tb, keep_b in trips[:i]:
                if keep_b:
                    continue
                needed = Counter(k for r in (a, b) if r.serial for k in r.stops)
                missing = {k for k, n in needed.items() if visits[k] == n and k in hold.covered}
                rest = current - view(a, ta) - view(b, tb)
                price = sum(float(max(p.minimum[t], p.rate[t] * r.kilometers))
                            for r, t in [(a, ta), (b, tb)])
                for s, vs, cs, ls in options[ta]:
                    add = missing - ls
                    for t, vt, ct, lt in options[tb]:
                        premium = cs + ct - price
                        if premium >= best_score or not add.issubset(lt):
                            continue
                        alt = rest + vs + vt
                        if (np.any(alt[0] < target) or np.any(alt[1] > safe)
                                or np.any(alt[2] - target > lost)):
                            continue
                        value = risk(alt) + premium
                        if value < best_score - 1.e-8:
                            best_score, best_pair = value, ((a, s, ta), (b, t, tb))
        if best_pair:
            for old, new, t in best_pair:
                counts[old.key, t] -= 1
                counts[new.key, t] += 1
    return +counts
