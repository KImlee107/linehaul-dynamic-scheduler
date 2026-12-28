import type { CustomStopSpec, PhysicsMeta, StopEtaInfo, TimeRulesMeta, TopologyPayload, TopologyTripRow } from '../types/api';

export type RouteActionKind =
  | 'cut_outside'
  | 'fast_rescue'
  | 'serial'
  | 'swap_down'
  | 'swap_up'
  | 'balanced_mix'
  | 'direct'
  | 'outside'
  | 'underload';

export const DEFAULT_TIME_RULES: TimeRulesMeta = {
  large_speed_kmh: 65,
  small_speed_kmh: 80,
  day_dep_min: 360,
  night_dep_min: 1080,
  day_congestion: 1.0,
  night_congestion: 0.85,
  day_sla_min: 570,
  night_sla_min: 1290,
  return_curfew_min: 1440,
  late_penalty_per_min: 15,
};

export function fmtClock(min: number): string {
  const m = Math.round(min);
  const nextDay = m >= 1440;
  const wrapped = ((m % 1440) + 1440) % 1440;
  const hh = String(Math.floor(wrapped / 60)).padStart(2, '0');
  const mm = String(wrapped % 60).padStart(2, '0');
  return nextDay ? `次日${hh}:${mm}` : `${hh}:${mm}`;
}

export function minToTimeInput(min: number): string {
  const wrapped = ((Math.round(min) % 1440) + 1440) % 1440;
  return `${String(Math.floor(wrapped / 60)).padStart(2, '0')}:${String(wrapped % 60).padStart(2, '0')}`;
}

export function timeInputToMin(val: string, allowOverMidnight = false): number {
  const parts = val.split(':');
  if (parts.length !== 2) return 570;
  const hh = Math.max(0, Math.min(23, Number(parts[0]) || 0));
  const mm = Math.max(0, Math.min(59, Number(parts[1]) || 0));
  const total = hh * 60 + mm;
  return allowOverMidnight && total < 240 ? total + 1440 : total;
}

export function estimateStopSla(
  stop: CustomStopSpec,
  rules: TimeRulesMeta,
  unloadMin: number
) {
  const daySla = stop.day_sla_min ?? rules.day_sla_min;
  const nightSla = stop.night_sla_min ?? rules.night_sla_min;

  const calc = (kind: '30T' | '14T', isDay: boolean) => {
    const dep = isDay ? rules.day_dep_min : rules.night_dep_min;
    const baseSpd = kind === '14T' ? rules.small_speed_kmh : rules.large_speed_kmh;
    const effSpd = Math.max(25, baseSpd * (isDay ? rules.day_congestion : rules.night_congestion));
    const drv = Math.max(8, Math.round((stop.distance_km * 60) / effSpd));
    const arrive = dep + drv;
    const finish = arrive + unloadMin;
    const sla = isDay ? daySla : nightSla;
    const late = Math.max(0, finish - sla);
    const buffer = sla - finish;
    return { dep, effSpd, drv, arrive, finish, sla, late, buffer };
  };

  const dayCur = calc(stop.vehicle_type, true);
  const nightCur = calc(stop.vehicle_type, false);
  const dayFast = calc('14T', true);
  const nightFast = calc('14T', false);

  const worstLateMin = Math.max(dayCur.late, nightCur.late);
  const worstBuffer = Math.min(dayCur.buffer, nightCur.buffer);
  const worstStatus: 'ok' | 'tight' | 'late' =
    worstLateMin > 0 ? 'late' : worstBuffer < 15 ? 'tight' : 'ok';

  const dayRescueMin = Math.max(0, dayCur.finish - dayFast.finish);
  const nightRescueMin = Math.max(0, nightCur.finish - nightFast.finish);

  return {
    daySla,
    nightSla,
    dayCur,
    nightCur,
    dayFast,
    nightFast,
    worstLateMin,
    worstBuffer,
    worstStatus,
    fastRescueSavedMin: Math.max(dayRescueMin, nightRescueMin),
    latePenaltyDay: Math.round(dayCur.late * rules.late_penalty_per_min),
    latePenaltyNight: Math.round(nightCur.late * rules.late_penalty_per_min),
  };
}

export interface MergedCanvasRoute {
  id: string;
  slot: number;
  hub: string;
  hubName: string;
  stops: string[];
  stopNames: string[];
  tripCount: number;
  largeCount: number;
  smallCount: number;
  outsideCount: number;
  totalCages: number;
  totalCap: number;
  avgLoadRate: number;
  totalCost: number;
  underloadCost: number;
  overflowCost: number;
  isSerial: boolean;
  hasOutside: boolean;
  hasUnderload: boolean;
  fleetSummary: string;
  badgeText: string;
  actionKind: RouteActionKind;
  color: string;
  savingYuan: number;
  depMin: number;
  returnMin: number;
  stopEtas: StopEtaInfo[];
  maxLateMin: number;
  totalLateCost: number;
  speedKmh: number;
  trips: TopologyTripRow[];
}

export interface RouteTransformCard {
  id: string;
  slot: number;
  hub: string;
  hubName: string;
  stops: string[];
  stopNames: string[];
  title: string;
  totalCages: number;
  totalTons: number;
  actionKind: RouteActionKind;
  actionTag: string;
  beforeSummary: string;
  beforeCost: number;
  afterSummary: string;
  afterCost: number;
  savingYuan: number;
  highlightColor: string;
  optFleetCount: number;
  baseFleetCount: number;
  arrivalSummary: string;
  maxLateMin: number;
  baseMaxLateMin: number;
  optTrips: TopologyTripRow[];
  baseTrips: TopologyTripRow[];
}

export const ACTION_COLORS: Record<RouteActionKind, string> = {
  cut_outside: '#059669',
  fast_rescue: '#0891b2',
  serial: '#0284c7',
  swap_down: '#10b981',
  swap_up: '#7c3aed',
  balanced_mix: '#0071e3',
  direct: '#64748b',
  outside: '#dc2626',
  underload: '#d97706',
};

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function synthesizeTiming(
  trip: TopologyTripRow,
  stopKmMap: Map<string, number>,
  tr: TimeRulesMeta,
  unloadMin: number
) {
  if (trip.dep_min != null && trip.stop_etas && trip.stop_etas.length > 0 && trip.return_min != null) {
    return {
      depMin: trip.dep_min,
      stopEtas: trip.stop_etas,
      returnMin: trip.return_min,
      maxLateMin: trip.late_min ?? 0,
      lateCost: trip.late_cost ?? 0,
      speedKmh: trip.speed_kmh ?? (trip.vehicle_type === '14T' ? tr.small_speed_kmh : tr.large_speed_kmh),
    };
  }
  const isDay = trip.slot === 1;
  const depMin = isDay ? tr.day_dep_min : tr.night_dep_min;
  const baseSpd = trip.vehicle_type === '14T' ? tr.small_speed_kmh : tr.large_speed_kmh;
  const effSpd = Math.max(25, baseSpd * (isDay ? tr.day_congestion : tr.night_congestion));
  const defSla = isDay ? tr.day_sla_min : tr.night_sla_min;
  let curT = depMin;
  let maxLate = 0;
  const stopEtas: StopEtaInfo[] = [];
  for (let i = 0; i < trip.stops.length; i++) {
    const sid = trip.stops[i];
    const dist = i === 0 ? (stopKmMap.get(sid) ?? 90) : 42;
    const drv = Math.max(8, Math.round((dist * 60) / effSpd));
    const arr = curT + drv;
    const fin = arr + unloadMin;
    const sla = tr.stop_slas?.[sid]?.[isDay ? 'day_sla_min' : 'night_sla_min'] ?? defSla;
    const late = Math.max(0, fin - sla);
    if (late > maxLate) maxLate = late;
    stopEtas.push({ stop_id: sid, arrive_min: arr, finish_min: fin, sla_min: sla, late_min: late });
    curT = fin;
  }
  const lastKm = stopKmMap.get(trip.stops[trip.stops.length - 1]) ?? 90;
  const returnMin = curT + Math.max(8, Math.round((lastKm * 60) / effSpd));
  return {
    depMin,
    stopEtas,
    returnMin,
    maxLateMin: maxLate,
    lateCost: round2(maxLate * tr.late_penalty_per_min),
    speedKmh: Math.round(effSpd * 10) / 10,
  };
}

function summarizeTripsPlain(trips: TopologyTripRow[], capSum: number, cagesSum: number): string {
  const nL = trips.filter((t) => t.category !== 'outside' && t.vehicle_type === '30T').length;
  const nS = trips.filter((t) => t.category !== 'outside' && t.vehicle_type === '14T').length;
  const nOut = trips.filter((t) => t.category === 'outside').length;
  const parts: string[] = [];
  if (nL > 0) parts.push(`${nL}大`);
  if (nS > 0) parts.push(`${nS}小`);
  if (nOut > 0) parts.push(`${nOut}外包`);
  const head = parts.length ? parts.join('+') : '0车';
  const loadPct = capSum > 0 ? Math.round((cagesSum / capSum) * 100) : 0;
  return `${head}（满载${loadPct}%）`;
}

function shortFleetLabel(trips: TopologyTripRow[]): string {
  const nL = trips.filter((t) => t.category !== 'outside' && t.vehicle_type === '30T').length;
  const nS = trips.filter((t) => t.category !== 'outside' && t.vehicle_type === '14T').length;
  const nOut = trips.filter((t) => t.category === 'outside').length;
  const parts: string[] = [];
  if (nL > 0) parts.push(`${nL}大`);
  if (nS > 0) parts.push(`${nS}小`);
  if (nOut > 0) parts.push(`${nOut}外`);
  return parts.length ? parts.join('+') : '0车';
}

function tripTotalCost(t: TopologyTripRow): number {
  return t.trip_cost + t.underload_cost + t.overflow_cost;
}

export function buildRouteTransformCards(
  optTopo: TopologyPayload | null,
  baseTopo: TopologyPayload | null,
  physics?: PhysicsMeta
): {
  cards: RouteTransformCard[];
  optRoutes: MergedCanvasRoute[];
  baseRoutes: MergedCanvasRoute[];
  shiftBaseCost: number;
  shiftOptCost: number;
  shiftSaving: number;
  onTimePct: number;
  lateRouteCount: number;
} {
  if (!optTopo) {
    return {
      cards: [],
      optRoutes: [],
      baseRoutes: [],
      shiftBaseCost: 0,
      shiftOptCost: 0,
      shiftSaving: 0,
      onTimePct: 100,
      lateRouteCount: 0,
    };
  }

  const effPhysics = physics ?? optTopo.physics;
  const cageKg = effPhysics?.cage_weight_kg ?? 48.6;
  const unloadMin = effPhysics?.unload_min ?? 18;
  const tr: TimeRulesMeta = { ...DEFAULT_TIME_RULES, ...(effPhysics?.time_rules ?? {}) };

  const hubNameMap = new Map(optTopo.hubs.map((h) => [h.id, h.name && h.name !== h.id ? h.name : h.id]));
  const stopNameMap = new Map(optTopo.stops.map((s) => [s.id, s.name && s.name !== s.id ? s.name : s.id]));
  const stopKmMap = new Map(optTopo.stops.map((s) => [s.id, s.km]));

  const nameForStop = (sid: string) => stopNameMap.get(sid) ?? sid;
  const nameForHub = (hid: string) => hubNameMap.get(hid) ?? hid;

  // Group baseline trips by (slot, single stop)
  const baseBySlotStop = new Map<string, TopologyTripRow[]>();
  const baseTripsAll = baseTopo?.trips ?? [];
  for (const t of baseTripsAll) {
    const key = `${t.slot}::${t.stops[0] ?? t.route}`;
    const arr = baseBySlotStop.get(key) ?? [];
    arr.push(t);
    baseBySlotStop.set(key, arr);
  }

  // Group optimized trips by (slot, hub, exact route stops signature)
  const optGroups = new Map<string, TopologyTripRow[]>();
  for (const t of optTopo.trips) {
    const sig = `s${t.slot}::${t.hub}::${t.stops.join('|')}`;
    const arr = optGroups.get(sig) ?? [];
    arr.push(t);
    optGroups.set(sig, arr);
  }

  const optRoutes: MergedCanvasRoute[] = [];
  const cards: RouteTransformCard[] = [];
  const usedBaseKeys = new Set<string>();
  let lateRouteCount = 0;

  for (const [sig, trips] of optGroups.entries()) {
    const first = trips[0];
    const slot = first.slot;
    const hub = first.hub;
    const stops = first.stops;
    const stopNames = stops.map(nameForStop);
    const isSerial = stops.length >= 2 || trips.some((t) => t.category === 'serial');

    const matchedBase: TopologyTripRow[] = [];
    for (const sid of stops) {
      const bk = `${slot}::${sid}`;
      if (!usedBaseKeys.has(bk)) {
        usedBaseKeys.add(bk);
        matchedBase.push(...(baseBySlotStop.get(bk) ?? []));
      }
    }

    const optCost = round2(trips.reduce((s, t) => s + tripTotalCost(t), 0));
    const baseCost = round2(matchedBase.reduce((s, t) => s + tripTotalCost(t), 0));
    const savingYuan = round2(baseCost - optCost);

    const optTiming = synthesizeTiming(first, stopKmMap, tr, unloadMin);
    const baseMaxLate = matchedBase.reduce(
      (m, bt) => Math.max(m, synthesizeTiming(bt, stopKmMap, tr, unloadMin).maxLateMin),
      0
    );
    const maxLate = trips.reduce((m, ot) => Math.max(m, synthesizeTiming(ot, stopKmMap, tr, unloadMin).maxLateMin), 0);
    // Use fastest truck timing if mixed fleet dispatched on the same stop (or conservative max)
    const fastestTrip = [...trips].sort((a, b) => (a.vehicle_type === '14T' ? -1 : 1) - (b.vehicle_type === '14T' ? -1 : 1))[0];
    const fastTiming = synthesizeTiming(fastestTrip, stopKmMap, tr, unloadMin);
    const isLateRoute = maxLate > 0;
    if (isLateRoute) lateRouteCount += 1;

    const optOut = trips.filter((t) => t.category === 'outside').length;
    const baseOut = matchedBase.filter((t) => t.category === 'outside').length;
    const optDown = trips.filter((t) => t.category === 'swap_down').length;
    const optUp = trips.filter((t) => t.category === 'swap_up').length;
    const optCap = trips.reduce((s, t) => s + t.capacity, 0);
    const optCages = trips.reduce((s, t) => s + t.cages, 0);
    const baseCap = matchedBase.reduce((s, t) => s + t.capacity, 0);
    const baseCages = matchedBase.reduce((s, t) => s + t.cages, 0);
    const optUnderCost = round2(trips.reduce((s, t) => s + t.underload_cost, 0));
    const optOverCost = round2(trips.reduce((s, t) => s + t.overflow_cost, 0));

    let actionKind: RouteActionKind = 'direct';
    let actionTag = '保持直达';
    if (isLateRoute) {
      actionKind = 'outside';
      actionTag = `超时 +${maxLate}分`;
    } else if (baseMaxLate > 0 && maxLate === 0) {
      actionKind = 'fast_rescue';
      actionTag = '快车抢时效';
    } else if (isSerial) {
      actionKind = 'serial';
      actionTag = '顺路多站串点';
    } else if (baseOut > optOut) {
      actionKind = 'cut_outside';
      actionTag = optOut === 0 ? '砍掉高价外包' : `减少${baseOut - optOut}辆外包`;
    } else if (optDown > 0) {
      actionKind = 'swap_down';
      actionTag = '大换小降本';
    } else if (optUp > 0) {
      actionKind = 'swap_up';
      actionTag = '小换大降本';
    } else if (savingYuan > 50) {
      actionKind = 'balanced_mix';
      actionTag = '均衡配载省钱';
    }

    const fleetSummary = shortFleetLabel(trips);
    const badgeText = isLateRoute
      ? `迟到+${maxLate}分`
      : isSerial
      ? `串点 · ${savingYuan > 0 ? `省¥${Math.round(savingYuan).toLocaleString()}` : fleetSummary}`
      : savingYuan >= 100
      ? `${fleetSummary} · 省¥${Math.round(savingYuan).toLocaleString()}`
      : optOut > 0
      ? `${fleetSummary} · 含外包`
      : fleetSummary;

    const color = ACTION_COLORS[actionKind];
    const finLast = optTiming.stopEtas[optTiming.stopEtas.length - 1]?.finish_min ?? optTiming.depMin;
    const arrivalSummary = isLateRoute
      ? `${fmtClock(finLast)}（迟到+${maxLate}分）`
      : baseMaxLate > 0
      ? `${fmtClock(fastTiming.stopEtas[fastTiming.stopEtas.length - 1]?.finish_min ?? finLast)} 准点（救回+${baseMaxLate}分）`
      : `${fmtClock(finLast)} 准点`;

    optRoutes.push({
      id: sig,
      slot,
      hub,
      hubName: nameForHub(hub),
      stops,
      stopNames,
      tripCount: trips.length,
      largeCount: trips.filter((t) => t.category !== 'outside' && t.vehicle_type === '30T').length,
      smallCount: trips.filter((t) => t.category !== 'outside' && t.vehicle_type === '14T').length,
      outsideCount: optOut,
      totalCages: optCages,
      totalCap: optCap,
      avgLoadRate: optCap > 0 ? Math.round((optCages / optCap) * 100) : 0,
      totalCost: optCost,
      underloadCost: optUnderCost,
      overflowCost: optOverCost,
      isSerial,
      hasOutside: optOut > 0,
      hasUnderload: optUnderCost > 0,
      fleetSummary,
      badgeText,
      actionKind,
      color,
      savingYuan,
      depMin: optTiming.depMin,
      returnMin: Math.max(...trips.map((t) => synthesizeTiming(t, stopKmMap, tr, unloadMin).returnMin)),
      stopEtas: optTiming.stopEtas,
      maxLateMin: maxLate,
      totalLateCost: round2(maxLate * tr.late_penalty_per_min),
      speedKmh: optTiming.speedKmh,
      trips,
    });

    const baseNote = baseOut > 0 ? ' · 爆仓外包' : baseMaxLate > 0 ? ` · 迟到+${baseMaxLate}分` : matchedBase.some((t) => t.underload_cost > 0) ? ' · 低载受罚' : '';
    const beforeSummary = matchedBase.length
      ? `${summarizeTripsPlain(matchedBase, baseCap, baseCages)}${baseNote}`
      : '无固定发车';
    const afterSummary = summarizeTripsPlain(trips, optCap, optCages);

    cards.push({
      id: sig,
      slot,
      hub,
      hubName: nameForHub(hub),
      stops,
      stopNames,
      title: `${stopNames.join(' → ')}`,
      totalCages: optCages,
      totalTons: round2((optCages * cageKg) / 1000),
      actionKind,
      actionTag,
      beforeSummary,
      beforeCost: baseCost,
      afterSummary,
      afterCost: optCost,
      savingYuan,
      highlightColor: color,
      optFleetCount: trips.length,
      baseFleetCount: matchedBase.length,
      arrivalSummary,
      maxLateMin: maxLate,
      baseMaxLateMin: baseMaxLate,
      optTrips: trips,
      baseTrips: matchedBase,
    });
  }

  // Build merged baseline routes
  const baseGroups = new Map<string, TopologyTripRow[]>();
  for (const t of baseTripsAll) {
    const sig = `s${t.slot}::${t.hub}::${t.stops.join('|')}`;
    const arr = baseGroups.get(sig) ?? [];
    arr.push(t);
    baseGroups.set(sig, arr);
  }
  const baseRoutes: MergedCanvasRoute[] = [];
  for (const [sig, trips] of baseGroups.entries()) {
    const first = trips[0];
    const hasOut = trips.some((t) => t.category === 'outside');
    const underCost = round2(trips.reduce((s, t) => s + t.underload_cost, 0));
    const overCost = round2(trips.reduce((s, t) => s + t.overflow_cost, 0));
    const totalCost = round2(trips.reduce((s, t) => s + tripTotalCost(t), 0));
    const totalCages = trips.reduce((s, t) => s + t.cages, 0);
    const totalCap = trips.reduce((s, t) => s + t.capacity, 0);
    const bTiming = synthesizeTiming(first, stopKmMap, tr, unloadMin);
    const maxLate = trips.reduce((m, t) => Math.max(m, synthesizeTiming(t, stopKmMap, tr, unloadMin).maxLateMin), 0);
    const actionKind: RouteActionKind = hasOut || maxLate > 0 ? 'outside' : underCost > 0 ? 'underload' : 'direct';
    const fleetSummary = shortFleetLabel(trips);
    baseRoutes.push({
      id: `base::${sig}`,
      slot: first.slot,
      hub: first.hub,
      hubName: nameForHub(first.hub),
      stops: first.stops,
      stopNames: first.stops.map(nameForStop),
      tripCount: trips.length,
      largeCount: trips.filter((t) => t.category !== 'outside' && t.vehicle_type === '30T').length,
      smallCount: trips.filter((t) => t.category !== 'outside' && t.vehicle_type === '14T').length,
      outsideCount: trips.filter((t) => t.category === 'outside').length,
      totalCages,
      totalCap,
      avgLoadRate: totalCap > 0 ? Math.round((totalCages / totalCap) * 100) : 0,
      totalCost,
      underloadCost: underCost,
      overflowCost: overCost,
      isSerial: false,
      hasOutside: hasOut,
      hasUnderload: underCost > 0,
      fleetSummary,
      badgeText: maxLate > 0
        ? `超时+${maxLate}分`
        : hasOut
        ? `爆仓外包 · ¥${Math.round(totalCost).toLocaleString()}`
        : underCost > 0
        ? `低载罚金 ¥${Math.round(underCost)}`
        : `${fleetSummary} · 满载${totalCap > 0 ? Math.round((totalCages / totalCap) * 100) : 0}%`,
      actionKind,
      color: ACTION_COLORS[actionKind],
      savingYuan: 0,
      depMin: bTiming.depMin,
      returnMin: bTiming.returnMin,
      stopEtas: bTiming.stopEtas,
      maxLateMin: maxLate,
      totalLateCost: round2(maxLate * tr.late_penalty_per_min),
      speedKmh: bTiming.speedKmh,
      trips,
    });
  }

  cards.sort((a, b) => b.savingYuan - a.savingYuan);

  const shiftBaseCost = round2(baseTripsAll.reduce((s, t) => s + tripTotalCost(t), 0));
  const shiftOptCost = round2(optTopo.trips.reduce((s, t) => s + tripTotalCost(t), 0));
  const onTimePct = optRoutes.length > 0 ? Math.round(((optRoutes.length - lateRouteCount) / optRoutes.length) * 1000) / 10 : 100;

  return {
    cards,
    optRoutes,
    baseRoutes,
    shiftBaseCost,
    shiftOptCost,
    shiftSaving: round2(shiftBaseCost - shiftOptCost),
    onTimePct,
    lateRouteCount,
  };
}
