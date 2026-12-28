import type { PhysicsMeta, TopologyPayload, TopologyTripRow } from '../types/api';

export type RouteActionKind =
  | 'cut_outside'
  | 'serial'
  | 'swap_down'
  | 'swap_up'
  | 'balanced_mix'
  | 'direct'
  | 'outside'
  | 'underload';

export interface MergedCanvasRoute {
  id: string;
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
  trips: TopologyTripRow[];
}

export interface RouteTransformCard {
  id: string;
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
  optTrips: TopologyTripRow[];
  baseTrips: TopologyTripRow[];
}

export const ACTION_COLORS: Record<RouteActionKind, string> = {
  cut_outside: '#059669',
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
} {
  if (!optTopo) {
    return {
      cards: [],
      optRoutes: [],
      baseRoutes: [],
      shiftBaseCost: 0,
      shiftOptCost: 0,
      shiftSaving: 0,
    };
  }

  const cageKg = physics?.cage_weight_kg ?? optTopo.physics?.cage_weight_kg ?? 48.6;
  const hubNameMap = new Map(optTopo.hubs.map((h) => [h.id, h.name && h.name !== h.id ? h.name : h.id]));
  const stopNameMap = new Map(optTopo.stops.map((s) => [s.id, s.name && s.name !== s.id ? s.name : s.id]));

  const nameForStop = (sid: string) => stopNameMap.get(sid) ?? sid;
  const nameForHub = (hid: string) => hubNameMap.get(hid) ?? hid;

  // Group baseline trips by (hub, single stop) for exact before-cost lookup
  const baseByStop = new Map<string, TopologyTripRow[]>();
  const baseTripsAll = baseTopo?.trips ?? [];
  for (const t of baseTripsAll) {
    const key = t.stops[0] ?? t.route;
    const arr = baseByStop.get(key) ?? [];
    arr.push(t);
    baseByStop.set(key, arr);
  }

  // Group optimized trips by (hub, exact route stops signature)
  const optGroups = new Map<string, TopologyTripRow[]>();
  for (const t of optTopo.trips) {
    const sig = `${t.hub}::${t.stops.join('|')}`;
    const arr = optGroups.get(sig) ?? [];
    arr.push(t);
    optGroups.set(sig, arr);
  }

  // Merge baseline groups for cards: if a stop appears in a serial route, keep baseline trips matched once
  const optRoutes: MergedCanvasRoute[] = [];
  const cards: RouteTransformCard[] = [];
  const usedBaseStopSet = new Set<string>();

  for (const [sig, trips] of optGroups.entries()) {
    const first = trips[0];
    const hub = first.hub;
    const stops = first.stops;
    const stopNames = stops.map(nameForStop);
    const isSerial = stops.length >= 2 || trips.some((t) => t.category === 'serial');

    // Collect matching baseline trips for these stops
    const matchedBase: TopologyTripRow[] = [];
    for (const sid of stops) {
      if (!usedBaseStopSet.has(sid)) {
        usedBaseStopSet.add(sid);
        matchedBase.push(...(baseByStop.get(sid) ?? []));
      }
    }

    const optCost = round2(trips.reduce((s, t) => s + tripTotalCost(t), 0));
    const baseCost = round2(matchedBase.reduce((s, t) => s + tripTotalCost(t), 0));
    const savingYuan = round2(baseCost - optCost);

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
    if (isSerial) {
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
    const badgeText = isSerial
      ? `串点 · ${savingYuan > 0 ? `省¥${Math.round(savingYuan).toLocaleString()}` : fleetSummary}`
      : savingYuan >= 100
      ? `${fleetSummary} · 省¥${Math.round(savingYuan).toLocaleString()}`
      : optOut > 0
      ? `${fleetSummary} · 含外包`
      : fleetSummary;

    const color = ACTION_COLORS[actionKind];

    optRoutes.push({
      id: sig,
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
      trips,
    });

    const baseNote = baseOut > 0 ? ' · 爆仓外包' : matchedBase.some((t) => t.underload_cost > 0) ? ' · 低载受罚' : '';
    const beforeSummary = matchedBase.length
      ? `${summarizeTripsPlain(matchedBase, baseCap, baseCages)}${baseNote}`
      : '无固定发车';
    const afterSummary = summarizeTripsPlain(trips, optCap, optCages);

    cards.push({
      id: sig,
      hub,
      hubName: nameForHub(hub),
      stops,
      stopNames,
      title: stopNames.join(' → '),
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
      optTrips: trips,
      baseTrips: matchedBase,
    });
  }

  // Build merged baseline routes for "优化前（固定班次）" canvas view
  const baseGroups = new Map<string, TopologyTripRow[]>();
  for (const t of baseTripsAll) {
    const sig = `${t.hub}::${t.stops.join('|')}`;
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
    const actionKind: RouteActionKind = hasOut ? 'outside' : underCost > 0 ? 'underload' : 'direct';
    const fleetSummary = shortFleetLabel(trips);
    baseRoutes.push({
      id: `base::${sig}`,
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
      badgeText: hasOut
        ? `爆仓外包 · ¥${Math.round(totalCost).toLocaleString()}`
        : underCost > 0
        ? `低载罚金 ¥${Math.round(underCost)}`
        : `${fleetSummary} · 满载${totalCap > 0 ? Math.round((totalCages / totalCap) * 100) : 0}%`,
      actionKind,
      color: ACTION_COLORS[actionKind],
      savingYuan: 0,
      trips,
    });
  }

  cards.sort((a, b) => b.savingYuan - a.savingYuan);

  const shiftBaseCost = round2(baseTripsAll.reduce((s, t) => s + tripTotalCost(t), 0));
  const shiftOptCost = round2(optTopo.trips.reduce((s, t) => s + tripTotalCost(t), 0));

  return {
    cards,
    optRoutes,
    baseRoutes,
    shiftBaseCost,
    shiftOptCost,
    shiftSaving: round2(shiftBaseCost - shiftOptCost),
  };
}
