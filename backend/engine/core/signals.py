"""Only public templates, explicitly released forecasts and closed days enter here."""
from collections import defaultdict
from datetime import timedelta
from dataclasses import dataclass, field
from math import ceil, erfc, sqrt
from statistics import median, pstdev

import numpy as np

from ..forecasting import _infer_paired_route
from .data import require
from .model import Commitment


@dataclass(frozen=True, slots=True)
class Signal:
    mean: float
    sigma: float
    floor: int
    masses: tuple = ()


@dataclass
class History:
    spreads: list = field(default_factory=list)
    pairs: int = 0
    concordant: int = 0
    maximum_error: float = 0.0
    within: list = field(default_factory=list)
    weekday_seen: int = 0
    weekend_seen: int = 0
    irregular: bool = False
    minimum_error: float = float("inf")

    def observe(self, case, actual, issued):
        ratios = [v / case.slots[k].reference for k, v in actual.items() if case.slots[k].reference]
        if ratios and sum(ratios):
            scale = sum(ratios) / len(ratios)
            # Learn only from completed days. Promotions and deep troughs
            # reveal no information about ordinary weekday/weekend levels.
            if .68 <= scale <= 1.15:
                weekday = (case.start_date + timedelta(days=len(self.spreads))).weekday() < 5
                if weekday and abs(scale - 1) <= .07:
                    self.weekday_seen += 1
                elif not weekday and abs(scale - .78) <= .06:
                    self.weekend_seen += 1
                else:
                    self.irregular = True
            self.spreads.append(pstdev(ratios) / scale)
            by_line = defaultdict(list)
            for k, q in actual.items():
                if case.slots[k].reference:
                    by_line[k[0]].append(q / case.slots[k].reference)
            diffs = [(x[0] - x[1])**2 for x in by_line.values() if len(x) == 2]
            if diffs:
                self.within.append(sqrt(sum(diffs) / (2 * len(diffs))) / scale)
        if issued:
            # Use D-1 only: a missed campaign in a D-2 publication is a
            # revision, not evidence about the precision of the last release.
            self.minimum_error = min(self.minimum_error, min(
                ((abs(f - actual[k]) + 0.5) / actual[k] for k, f in issued[0].items() if actual[k]),
                default=float("inf")))
            self.maximum_error = max(self.maximum_error, max(
                ((abs(f - actual[k]) - 0.5) / actual[k] for k, f in issued[0].items() if actual[k]),
                default=0.0))
        for table in issued:
            errors = defaultdict(list)
            for k, v in table.items():
                if v != actual[k]:
                    errors[k[0]].append(v - actual[k])
            for residuals in errors.values():
                if len(residuals) == 2:
                    self.pairs += 1
                    self.concordant += residuals[0] * residuals[1] > 0

    @property
    def independent(self):
        return self.pairs >= 60 and self.concordant < 0.7 * self.pairs

    def uniform_support(self, error):
        return self.independent and self.maximum_error <= error / 100 + 1e-10

    @property
    def paired(self):
        return self.pairs >= 60 and self.concordant >= 0.9 * self.pairs


def level(case, raw):
    """Identify a published volume regime without referring to the date."""
    ratio = sum(raw.values()) / max(1, sum(case.slots[k].reference for k in raw))
    closest = min((0.55, 0.78, 1.0, 2.4), key=lambda x: abs(x - ratio))
    return closest if abs(ratio - closest) <= 0.045 * closest else ratio


def recovery_level(case, day, history):
    """Reserve for a campaign reverting to its ordinary public weekday level."""
    weekday = (case.start_date + timedelta(days=day - 1)).weekday() < 5
    if (weekday and history and history.weekday_seen >= 3
            and history.weekend_seen and not history.irregular):
        return 1.
    return .78


def support_width(spread, error):
    """Planning support for a low-scatter or a perturbed reference regime."""
    if spread < 0.05:
        return max(0.105, 3.3 * spread)
    return max(0.165, 2.65 * spread, error / 100)


def forward_width(history, error):
    """Worst median spread after the single history update before D-1."""
    if not history or not history.spreads:
        return support_width(0.04, error)
    return min(1., support_width(median([*history.spreads, float("inf")]), error))


def envelope(case, raw, error, history=None, *, advance=False):
    """Estimate joint lower support, widening it as observed dispersion grows.

    The first term is the rounded published error envelope. For stable regular
    regimes, historical within-day scatter supplies a second conservative
    planning estimate. Do not extrapolate the reference prior to surge days.
    """
    factor = level(case, raw)
    # A noisy near-normal publication can follow an overestimated peak.
    # Use the weekend reference unless the ratio is close to a normal day.
    if 0.71 <= factor <= 1.1 and factor not in (0.78, 1.0):
        factor = 1. if 0.92 <= factor <= 1.08 else 0.78
    stable = history is not None and history.spreads and factor in (0.55, 0.78, 1.0)
    deviation = support_width(median(history.spreads), error) if stable else 1.0
    if advance and stable:
        deviation = max(deviation, forward_width(history, error))
    noise = (0.0101 if history and history.uniform_support(error) else 0.0155) * error
    result = {}
    for k, value in raw.items():
        published = max(0, ceil((value - 0.5) / (1 + noise)))
        prior = round(case.slots[k].reference * factor * (1 - deviation))
        plausible = int((value + 0.5) / (1 - noise))
        result[k] = max(published, prior if prior <= plausible else 0)
    # If positive error violates the reference support on either shift,
    # a shared negative sign supplies a sharper lower bound on both.
    amplitude = .0045 * error
    if (stable and history.paired and history.minimum_error >= amplitude
            and history.maximum_error <= noise):
        negative = {k[0] for k, value in raw.items() if (1 + amplitude) * result[k] > value + .5}
        for k, value in raw.items():
            if k[0] in negative:
                result[k] = max(result[k], ceil((value - .5) / (1 - amplitude)))
    return result


def bounded_posteriors(keys, refs, tables, floors, error, sd, within):
    """Two shifts can share a line shock despite independent forecast noise."""
    grids, distances, weights = [], [], []
    for k, ref in zip(keys, refs):
        upper = int((min(r[k] for r in tables) + 0.5) / (1 - 1.01 * error))
        grid = np.arange(floors[k], max(floors[k], upper) + 1, dtype=float)
        grids.append(grid)
        distances.append((grid - ref) / max(1.0, sd * ref))
        weights.append(np.maximum(1., grid) ** -len(tables))
    rho = min(.92, max(0., 1 - (within / sd)**2))
    if len(keys) == 2 and rho > 0:
        a, b = distances[0][:, None], distances[1][None, :]
        z = (a**2 - 2 * rho * a * b + b**2) / (1 - rho**2)
        matrix = (np.exp(-0.5 * np.minimum(900, z)) * weights[0][:, None]) * weights[1][None, :]
        likelihoods = (matrix.sum(axis=1), matrix.sum(axis=0))
    else:
        likelihoods = [w * np.exp(-0.5 * np.minimum(900, z**2)) for w, z in zip(weights, distances)]
    return [(grid, x / x.sum()) for grid, x in zip(grids, likelihoods)]


def combined_bounds(case, d1, d2, error, history):
    """Use the intersection only when the publication regimes are compatible."""
    scale = level(case, d1)
    use_both = bool(d2) and abs(level(case, d2) - scale) <= 0.20 * scale
    floor1 = envelope(case, d1, error, history)
    floor2 = envelope(case, d2, error, history) if use_both else {}
    return use_both, {k: max(floor1[k], floor2.get(k, 0)) for k in d1}


def estimate(case, d1, d2, error, history):
    """Integer posteriors when paired signs are supported, shrinkage otherwise.

    The floor is a planning envelope, separate from the point estimate. Account
    for integer rounding, the published 0.5..1.5 noise range and normalization.
    Large revisions invalidate the older lead. Execution never sees this data.
    """
    e = error / 100
    scale = level(case, d1)
    use_both, floors = combined_bounds(case, d1, d2, error, history)
    prior_sd = max(0.022, min(0.22, median(history.spreads) if history.spreads else 0.04))
    width = prior_sd * sqrt(1.5)
    within = median(history.within) if history.within else prior_sd
    groups = defaultdict(list)
    for k in sorted(d1):
        groups[k[0]].append(k)
    signals = {}
    for keys in groups.values():
        refs = [case.slots[k].reference * scale for k in keys]
        post = None
        if history.uniform_support(error):
            post = bounded_posteriors(keys, refs, [d1, d2] if use_both else [d1],
                                      floors, e, prior_sd, within)
        elif use_both and history.paired and len(keys) == 2 and min(refs) > 0:
            post = _infer_paired_route(np.asarray(refs), [(d1[k], d2[k]) for k in keys], e, width)
        for i, k in enumerate(keys):
            values = [d1[k], d2[k]] if use_both else [d1[k]]
            floor = floors[k]
            if post is not None:
                grid, mass = post[i]
                mean = float(grid @ mass)
                sd = sqrt(max(0, float(((grid - mean) ** 2) @ mass)))
            else:
                noise = e if history.paired or history.pairs < 60 else e / sqrt(3)
                w = prior_sd**2 / (prior_sd**2 + noise**2 / len(values))
                mean = w * sum(values) / len(values) + (1 - w) * refs[i]
                sd = mean * prior_sd * sqrt(1 - w)
            masses = ()
            if post is not None and case.slots[k].kind == "14T" and mean <= case.prices.capacity["14T"]:
                masses = tuple((int(q), float(w)) for q, w in zip(grid, mass) if w > 1.e-12)
            signals[k] = Signal(max(mean, floor), max(sd, 0.35), floor, masses)
    return signals


def pair_marginals(case, raw, factor, error, history):
    """Infer the two shifts jointly from a single D-2 publication."""
    if not history or not history.spreads:
        return {}
    independent = history.uniform_support(error)
    if not (history.paired or independent):
        return {}
    from ..forecasting import _paired_d1_likelihood

    spread = max(.022, min(.22, median(history.spreads)))
    within = median(history.within) if history.within else spread
    rho = min(.92, max(0., 1. - (within / spread)**2))
    groups, marginals = defaultdict(list), {}
    for key in sorted(raw):
        if case.slots[key].kind == "14T":
            groups[key[0]].append(key)
    for keys in groups.values():
        if len(keys) != 2:
            continue
        if independent:
            refs = [case.slots[k].reference * factor for k in keys]
            floors = {k: max(1, ceil((raw[k] - .5) / (1 + .0101 * error))) for k in keys}
            post = bounded_posteriors(keys, refs, [raw], floors, error / 100, spread, within)
            for k, (grid, mass) in zip(keys, post):
                marginals[k] = tuple((int(q), float(w)) for q, w in zip(grid, mass) if w > 1.e-12)
            continue
        grids, normalized, likelihoods = [], [], []
        for key in keys:
            ref = factor * case.slots[key].reference
            sigma = max(.5, ref * spread)
            grid = np.arange(max(1, int(ref - 4 * sigma)), ceil(ref + 4 * sigma) + 1)
            grids.append(grid)
            normalized.append((grid - ref) / sigma)
            likelihoods.append(np.array([_paired_d1_likelihood(grid, raw[key], error / 100, sign)
                                         for sign in (-1, 1)]))
        x, y = normalized[0][:, None], normalized[1][None, :]
        z = (x*x - 2*rho*x*y + y*y) / (1 - rho**2)
        weights = np.exp(-.5*z) * (likelihoods[0].T @ likelihoods[1])
        norm = weights.sum()
        if norm > 1.e-12:
            for k, grid, axis in zip(keys, grids, (1, 0)):
                marginals[k] = tuple((int(q), float(w)) for q, w in zip(grid, weights.sum(axis=axis) / norm)
                                     if w > 1.e-12)
    return marginals


def prefer_native_pair(case, path, a, b):
    """Value keeping both direct trucks versus registering a shared 14T stop.

    D-2 cannot know what D-1 will reveal. Credit registration with the
    optimistic cost of choosing its best D-1 recourse for each possible
    volume. If even that option costs more, keep the original two trips.
    This comparison is only for unrestricted native 14T additions.
    """
    p = case.prices
    cap = p.capacity[path.kind]
    if not a or not b or any(q > cap for q, _ in (*a, *b)):
        return False
    first, second = (float(p.trip(case.routes[k])) for k in path.stops)
    shared = float(p.trip(path))
    fee = float(p.underload_per_cage)
    target = float(p.threshold(path.kind))
    multiple = float(p.outside_multiple)
    handling = float(p.overflow_per_cage)
    benefit = 0.
    for x, wx in a:
        for y, wy in b:
            q = x + y
            direct = first + second + fee * (max(0., target - x) + max(0., target - y))
            if q <= cap:
                combo = shared + fee * max(0., target - q)
            else:
                # One serial trip plus either a direct to one of the
                # destinations, another serial, or native emergency capacity.
                loss = max(0., 2 * target - q)
                # A direct or emergency truck to X alone still leaves
                # all of Y and at least one cage of X on the serial.
                support_x = first if y < cap else float("inf")
                support_y = second if x < cap else float("inf")
                emergency = min(support_x, support_y, first + second)
                combo = shared + min(
                    support_x + fee * max(loss, target - (x - 1)),
                    support_y + fee * max(loss, target - (y - 1)),
                    shared + fee * loss if min(x, y) >= 2 else float("inf"),
                    multiple * emergency + (q - cap) * handling,
                )
            benefit += wx * wy * (combo - direct)
    return benefit > 1.e-9


def prefer_pair_direct(case, path, a, b):
    """Keep two originals if cheaper than one serial plus expected emergency cost."""
    p = case.prices
    cap = p.capacity[path.kind]
    threshold = float(p.threshold(path.kind))
    fees = [float(p.trip(case.routes[k])) for k in path.stops]
    outside = min(fees) * float(p.outside_multiple)
    loss, overflow = float(p.underload_per_cage), float(p.overflow_per_cage)
    direct, serial = sum(fees), float(p.trip(path))
    for mass in (a, b):
        direct += loss * sum(w * max(0, threshold - q) for q, w in mass)
    for x, wx in a:
        for y, wy in b:
            if x + y > cap:
                serial += wx * wy * (outside + overflow * (x + y - cap))
    return direct <= serial


def prefer_direct(case, path, raw, factor, error, spread, history, marginals):
    """Compare two locked natives with one 14T serial plus expected overflow."""
    p = case.prices
    keys = path.stops
    if all(k in marginals for k in keys):
        return prefer_pair_direct(case, path, *(marginals[k] for k in keys))
    cap = p.capacity[path.kind]
    prior = max(.02, spread)
    noise = error / 100 / (sqrt(3) if history and history.independent else 1)
    w = prior**2 / (prior**2 + noise**2)
    point = [(1 - w) * factor * case.slots[k].reference + w * raw[k] for k in keys]
    sigma = max(.5, sqrt(sum(q*q for q in point) * (1 - w)) * prior)
    total = sum(point)
    miss = 0.5 * erfc((cap + 0.5 - total) / (sqrt(2) * sigma))
    fees = [float(p.trip(case.routes[k])) for k in keys]
    extra = min(fees) * float(p.outside_multiple) + max(1., total - cap) * float(p.overflow_per_cage)
    loss = sum(max(0, float(p.threshold(path.kind)) - q) for q in point) * float(p.underload_per_cage)
    return sum(fees) + loss <= float(p.trip(path)) + miss * extra


def register(case, day, raw, error, protect, history=None, *, fixed_types=False, price_native_pairs=True):
    """Choose D-2 reductions and exactly which stops must receive serial service."""
    require(day >= 3 and set(raw) == set(case.active(day)), "bad D-2 publication")
    factor = level(case, raw)
    floor = envelope(case, raw, error, history, advance=True)
    spread = median(history.spreads) if history and history.spreads else 0.04
    retained = {k: case.slots[k].scheduled for k in raw}
    groups = defaultdict(list)
    for r in case.eligible(day, True):
        if r.serial:
            groups[r.center, r.slot, r.kind].append(r)
    price_pairs = ((protect or price_native_pairs) and factor <= 1.5
                   and any(kind == "14T" for _, _, kind in groups))
    marginals = pair_marginals(case, raw, factor, error, history) if price_pairs else {}
    covered = set()
    for (_, _, kind), paths in groups.items():
        keys = sorted({k for r in paths for k in r.stops})
        if min(raw[k] for k in keys) < 3:
            continue
        expected = factor * sum(case.slots[k].reference for k in keys)
        cap = case.prices.capacity[kind]
        if kind == "14T" and len(keys) == 2:
            # Serial hire is an unnecessary mileage premium when even a
            # conservative joint prediction needs two trucks. Keep the originals.
            if factor <= 1.5:
                path = paths[0]
                if protect:
                    keep = prefer_direct(case, path, raw, factor, error, spread, history, marginals)
                elif all(k in marginals for k in path.stops):
                    keep = prefer_native_pair(case, path, *(marginals[k] for k in path.stops))
                else:
                    keep = expected >= 1.09 * cap
                if keep:
                    continue
            # Never rely on a transient spike to meet tomorrow's hard minimum.
            if protect and factor > 1.5:
                # A campaign can end early. An upgrade opportunity must also
                # support one native 14T after a return to ordinary volume.
                cold = recovery_level(case, day, history) * (1 - forward_width(history, error))
                if sum(int(case.slots[k].reference * cold) for k in keys) < case.prices.threshold(kind):
                    continue
        if protect:
            threshold = min(ceil(case.prices.threshold(t)) for t in case.prices.capacity)
            usable = {k for r in paths if sum(floor[j] for j in r.stops) >= threshold
                      for k in r.stops}
            if len(usable) < len(keys):
                continue
            # Prefer a native disjoint cover. At most one small reserve per
            # departure can support a light large-truck stream.
            can_share = kind == "30T" and history is not None and not fixed_types
            feasible = {frozenset(): (0, 0, ())}
            for r in paths:
                volume = sum(floor[k] for k in r.stops)
                if volume < threshold:
                    continue
                extra = int(volume < case.prices.threshold(kind))
                for subset, (small, n, names) in list(feasible.items()):
                    if small + extra > int(can_share) or not subset.isdisjoint(r.stops):
                        continue
                    new = subset.union(r.stops)
                    candidate = (small + extra, n + 1, names + (r.name,))
                    if new not in feasible or candidate < feasible[new]:
                        feasible[new] = candidate
            keys = sorted(min(feasible, key=lambda z: (-len(z), feasible[z])))
        for k in keys:
            retained[k] = 0
            covered.add(k)
    return Commitment(day - 2, retained, frozenset(covered), strict_d2_cover=True)
