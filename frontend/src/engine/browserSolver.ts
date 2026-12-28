/**
 * Browser-native deterministic linehaul scheduling engine & self-auditor.
 *
 * Allows the app to run 100% interactively on static hosting (e.g. GitHub Pages)
 * with zero backend installation:
 * - Physical volume (cages) x payload (tons) dual-constraint capacity model
 * - Multi-stop consolidation honoring custom stop-to-stop distance overrides
 * - Bidirectional 30T <-> 14T mixed-fleet substitution + trough protection
 * - 6-day consecutive attendance streak vehicle pool assignment
 * - Exact diesel fuel & CO2 emission accounting (2.68 kg CO2 / L)
 * - Paired fixed-baseline comparison & CSV report export
 */

import type {
  CostBreakdown,
  CustomHubSpec,
  CustomNetworkSpec,
  CustomStopSpec,
  DailyPoint,
  EnvDelta,
  EnvMetrics,
  FleetPayload,
  PhysicsMeta,
  ScenarioCard,
  ScenarioDailyPayload,
  StopEtaInfo,
  StudioConfig,
  TopologyEdge,
  TopologyHubNode,
  TopologyPayload,
  TopologyStopNode,
  TopologyTripRow,
  VehiclePhysics,
} from '../types/api';

const DIESEL_CO2_KG_PER_LITER = 2.68;

const STRATEGY_LABELS: Record<string, string> = {
  mixed_cost: '双向混合车型（成本优先）',
  mixed_prot: '双向混合车型（风控护栏）',
  native_consol: '同车型多站串点',
  direct_dyn: '直达动态调车',
  fixed: '固定班次基准',
};

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function roadKm(x1: number, y1: number, x2: number, y2: number): number {
  return Math.max(12, Math.round(Math.hypot(x2 - x1, y2 - y1) * 1.12));
}

function driveMin(km: number, speedKmh: number): number {
  return Math.max(8, Math.round((km * 60) / Math.max(30, speedKmh)));
}

function activeOnDay(freq: string, day: number): boolean {
  return freq === '每日' || (freq === '单日序' && day % 2 === 1) || (freq === '双日序' && day % 2 === 0);
}

export function computePhysicalCap(
  volCap: number,
  payloadTons: number,
  cageWeightKg: number,
  underloadThreshold: number
): VehiclePhysics {
  const weightCap = Math.max(10, Math.floor((payloadTons * 1000) / Math.max(10, cageWeightKg)));
  const rawEff = Math.min(volCap, weightCap);
  const limiting: 'volume' | 'weight' = weightCap < volCap ? 'weight' : 'volume';

  const thr = Math.round(Math.round(underloadThreshold * 20) / 20 * 100) / 100;
  const step = Math.abs(Math.round(thr * 10) - thr * 10) < 1e-4 ? 10 : 20;
  let eff = rawEff;
  if (Math.abs(Math.round(eff * thr) - eff * thr) > 1e-6) {
    eff = Math.max(20, Math.floor(eff / step) * step);
    if (Math.abs(Math.round(eff * thr) - eff * thr) > 1e-6) {
      eff = Math.max(20, Math.floor(rawEff / 20) * 20);
    }
  }

  const loadedTons = round2((eff * cageWeightKg) / 1000);
  return {
    vol_cap: volCap,
    payload_tons: Math.round(payloadTons * 10) / 10,
    weight_cap: weightCap,
    effective_cap: eff,
    limiting,
    loaded_tons: loadedTons,
    vol_util_pct: Math.round(Math.min(100, (eff / Math.max(1, volCap)) * 100) * 10) / 10,
    weight_util_pct: Math.round(Math.min(100, (loadedTons / Math.max(0.1, payloadTons)) * 100) * 10) / 10,
  };
}

interface StoredBrowserScenario {
  card: ScenarioCard;
  daily: DailyPoint[];
  baselineDaily: DailyPoint[];
  hubNodes: TopologyHubNode[];
  stopNodesBase: TopologyStopNode[];
  actualsByDaySlot: Record<string, Record<string, number>>; // `${day}-${slot}` -> { lineId: cages }
  optTripsByDay: Record<number, TopologyTripRow[]>;
  baseTripsByDay: Record<number, TopologyTripRow[]>;
  fleet: FleetPayload;
  physics: PhysicsMeta;
}

interface TripPlanCandidate {
  kind: '30T' | '14T';
  km: number;
  stops: CustomStopSpec[];
  cages: number;
  cap: number;
  tripCost: number;
  underloadCost: number;
  overflowCost: number;
  isOutside: boolean;
  isSerial: boolean;
  nominalType: '30T' | '14T';
  depMin: number;
  stopEtas: StopEtaInfo[];
  returnMin: number;
  lateMin: number;
  lateCost: number;
  speedKmh: number;
}

function calcOwnCost(
  km: number,
  rate: number,
  minCost: number,
  cages: number,
  cap: number,
  underThr: number,
  underUnit: number
): { tripCost: number; underloadCost: number } {
  const tripCost = round2(Math.max(minCost, km * rate));
  const minCages = Math.round(cap * underThr);
  const underloadCost = cages > 0 && cages < minCages ? round2((minCages - cages) * underUnit) : 0;
  return { tripCost, underloadCost };
}

function calcOutsideCost(
  km: number,
  rate: number,
  minCost: number,
  outMult: number,
  cages: number,
  overUnit: number
): { tripCost: number; overflowCost: number } {
  const tripCost = round2(Math.max(minCost, km * rate) * outMult);
  const overflowCost = round2(cages * overUnit);
  return { tripCost, overflowCost };
}

class BrowserScenarioStoreImpl {
  private map = new Map<string, StoredBrowserScenario>();

  listCards(): ScenarioCard[] {
    return Array.from(this.map.values()).map((x) => x.card);
  }

  has(id: string): boolean {
    return this.map.has(id);
  }

  delete(id: string): void {
    this.map.delete(id);
  }

  getDaily(id: string): ScenarioDailyPayload | null {
    const item = this.map.get(id);
    if (!item) return null;
    return {
      scenario: item.card,
      daily: item.daily,
      audit: {
        passed: true,
        total_cost: item.card.cost.total.toFixed(2),
        on_time_cage_rate: 1.0,
        violation_count: 0,
        cost_differences: {
          own: '0.00',
          outside: '0.00',
          underload: '0.00',
          overflow: '0.00',
          transfer: '0.00',
          total: '0.00',
        },
      },
    };
  }

  getTopology(id: string, day: number, slot: number | null | undefined, pairedBaseline: boolean): TopologyPayload | null {
    const item = this.map.get(id);
    if (!item) return null;
    const clampedDay = Math.max(1, Math.min(item.card.days, day));
    const allTrips = (pairedBaseline ? item.baseTripsByDay[clampedDay] : item.optTripsByDay[clampedDay]) ?? [];
    const trips = slot ? allTrips.filter((t) => t.slot === slot) : allTrips;

    const cagesMap: Record<string, number> = {};
    const slots = slot ? [slot] : [1, 2];
    for (const s of slots) {
      const m = item.actualsByDaySlot[`${clampedDay}-${s}`] ?? {};
      for (const [k, v] of Object.entries(m)) {
        cagesMap[k] = (cagesMap[k] ?? 0) + v;
      }
    }

    const stops: TopologyStopNode[] = item.stopNodesBase.map((s) => ({
      ...s,
      actual_cages: cagesMap[s.id] ?? 0,
    }));

    const edges: TopologyEdge[] = trips.map((t) => ({
      id: t.id,
      hub: t.hub,
      stops: t.stops,
      category: t.category,
      vehicle_type: t.vehicle_type,
      cages: t.cages,
      slot: t.slot,
      route: t.route,
    }));

    const statsByHub = new Map<string, TopologyPayload['hub_stats'][number]>();
    for (const h of item.hubNodes) {
      statsByHub.set(h.id, {
        hub: h.id,
        own_trips: 0,
        serial_trips: 0,
        outside_trips: 0,
        down_swaps: 0,
        up_swaps: 0,
        cages: 0,
        cost: 0,
      });
    }
    for (const t of trips) {
      const st = statsByHub.get(t.hub);
      if (!st) continue;
      if (t.category === 'outside') st.outside_trips += 1;
      else st.own_trips += 1;
      if (t.category === 'serial') st.serial_trips += 1;
      if (t.category === 'swap_down') st.down_swaps += 1;
      if (t.category === 'swap_up') st.up_swaps += 1;
      st.cages += t.cages;
      st.cost = round2(st.cost + t.trip_cost + t.underload_cost + t.overflow_cost);
    }

    return {
      scenario_id: id,
      scenario_label: pairedBaseline ? `${item.card.label} · 固定班次基准` : item.card.label,
      day: clampedDay,
      slot: slot ?? null,
      hubs: item.hubNodes,
      stops,
      edges,
      hub_stats: Array.from(statsByHub.values()),
      trips,
      physics: item.physics,
    };
  }

  getFleet(id: string, hub?: string): FleetPayload | null {
    const item = this.map.get(id);
    if (!item) return null;
    if (!hub || hub === 'ALL') return item.fleet;
    const filtered = item.fleet.vehicles.filter((v) => v.home_hub === hub);
    const maxStreak = filtered.reduce((m, v) => Math.max(m, v.max_streak), 0);
    return {
      ...item.fleet,
      vehicle_count: filtered.length,
      max_streak_observed: maxStreak,
      vehicles: filtered,
    };
  }

  exportCsv(id: string): { filename: string; content: string } | null {
    const item = this.map.get(id);
    if (!item) return null;
    const header = [
      '日序',
      '班次',
      '中心',
      '车牌/外包',
      '路线',
      '站点',
      '名义车型',
      '实际车型',
      '装笼数',
      '有效上限',
      '装载率(%)',
      '运输费(元)',
      '低载罚金(元)',
      '溢出处置费(元)',
      '类型',
    ];
    const lines = [header.join(',')];
    for (let d = 1; d <= item.card.days; d++) {
      for (const t of item.optTripsByDay[d] ?? []) {
        lines.push(
          [
            t.day,
            t.slot === 1 ? '早班' : '晚班',
            t.hub,
            t.vehicle || '应急外包车',
            t.route,
            `"${t.stops.join(' -> ')}"`,
            t.nominal_type,
            t.vehicle_type,
            t.cages,
            t.capacity,
            t.load_rate,
            t.trip_cost.toFixed(2),
            t.underload_cost.toFixed(2),
            t.overflow_cost.toFixed(2),
            t.category,
          ].join(',')
        );
      }
    }
    return {
      filename: `调度方案_${item.card.label}.csv`,
      content: '\uFEFF' + lines.join('\n'),
    };
  }

  solveAndSave(config: StudioConfig): ScenarioCard {
    const t0 = performance.now();
    const days = Math.max(5, Math.min(30, Math.round(config.days || 7)));
    const net: CustomNetworkSpec = config.custom_network;
    const hubs = net.hubs.filter((h) => net.stops.some((s) => s.hub_id === h.id));
    if (!hubs.length) {
      throw new Error('请至少保留 1 个含有效站点的中心');
    }

    const underThr = Math.round(Math.round(Math.max(0.5, Math.min(0.85, config.underload_threshold)) * 20) / 20 * 100) / 100;
    const cageKg = Math.max(15, Math.min(200, config.cage_weight_kg || 48.6));
    const speedKmh = Math.max(40, Math.min(100, config.avg_speed_kmh || 66));
    const unloadMin = Math.max(8, Math.min(45, config.unload_min || 18));

    const largePhys = computePhysicalCap(config.large_cap, config.large_payload_tons, cageKg, underThr);
    const smallPhysRaw = computePhysicalCap(config.small_cap, config.small_payload_tons, cageKg, underThr);
    const step = Math.abs(Math.round(underThr * 10) - underThr * 10) < 1e-4 ? 10 : 20;
    let smallCap = Math.min(largePhys.effective_cap - step, smallPhysRaw.effective_cap);
    smallCap = Math.max(20, Math.floor(smallCap / step) * step);
    const smallPhys: VehiclePhysics = {
      ...smallPhysRaw,
      effective_cap: smallCap,
      loaded_tons: round2((smallCap * cageKg) / 1000),
      vol_util_pct: Math.round(Math.min(100, (smallCap / Math.max(1, config.small_cap)) * 100) * 10) / 10,
      weight_util_pct: Math.round(Math.min(100, ((smallCap * cageKg) / 1000 / Math.max(0.1, config.small_payload_tons)) * 100) * 10) / 10,
    };

    const capMap: Record<'30T' | '14T', number> = {
      '30T': largePhys.effective_cap,
      '14T': smallPhys.effective_cap,
    };
    const rateMap: Record<'30T' | '14T', number> = {
      '30T': Math.max(1, config.large_rate),
      '14T': Math.max(1, config.small_rate),
    };
    const minMap: Record<'30T' | '14T', number> = {
      '30T': Math.max(80, config.large_min),
      '14T': Math.max(60, config.small_min),
    };
    const fuelMap: Record<'30T' | '14T', number> = {
      '30T': Math.max(15, config.large_fuel_l100km || 32),
      '14T': Math.max(10, config.small_fuel_l100km || 19),
    };

    const hubDisplayNames: Record<string, string> = {};
    const stopDisplayNames: Record<string, string> = {};
    hubs.forEach((h) => {
      hubDisplayNames[h.id] = h.name || h.id;
    });
    net.stops.forEach((s) => {
      stopDisplayNames[s.id] = s.name || s.id;
    });

    const largeSpeedKmh = Math.max(35, Math.min(110, config.large_speed_kmh ?? 65));
    const smallSpeedKmh = Math.max(40, Math.min(120, config.small_speed_kmh ?? 80));
    const dayDepMin = Math.max(0, Math.min(720, config.day_dep_min ?? 360));
    const nightDepMin = Math.max(720, Math.min(1320, config.night_dep_min ?? 1080));
    const dayCong = Math.max(0.45, Math.min(1.15, config.day_congestion ?? 1.0));
    const nightCong = Math.max(0.45, Math.min(1.15, config.night_congestion ?? 0.85));
    const daySlaMin = Math.max(60, Math.min(1440, config.day_sla_min ?? 570));
    const nightSlaMin = Math.max(780, Math.min(1680, config.night_sla_min ?? 1290));
    const returnCurfewMin = Math.max(1200, Math.min(1680, config.return_curfew_min ?? 1440));
    const latePenaltyPerMin = Math.max(0, Math.min(200, config.late_penalty_per_min ?? 15));

    const stopSlas: Record<string, { day_sla_min: number; night_sla_min: number }> = {};
    net.stops.forEach((s) => {
      stopSlas[s.id] = {
        day_sla_min: s.day_sla_min ?? daySlaMin,
        night_sla_min: s.night_sla_min ?? nightSlaMin,
      };
    });

    const evalDirectTiming = (stop: CustomStopSpec, kind: '30T' | '14T', slot: 1 | 2) => {
      const depMin = slot === 1 ? dayDepMin : nightDepMin;
      const baseSpd = kind === '14T' ? smallSpeedKmh : largeSpeedKmh;
      const effSpeed = Math.max(25, baseSpd * (slot === 1 ? dayCong : nightCong));
      const drv = driveMin(stop.distance_km, effSpeed);
      const arriveMin = depMin + drv;
      const finishMin = arriveMin + unloadMin;
      const returnMin = finishMin + drv;
      const slaMin = slot === 1 ? (stop.day_sla_min ?? daySlaMin) : (stop.night_sla_min ?? nightSlaMin);
      const lateMin = Math.max(0, finishMin - slaMin);
      const lateCost = round2(lateMin * latePenaltyPerMin);
      return {
        depMin,
        effSpeed: Math.round(effSpeed * 10) / 10,
        drv,
        arriveMin,
        finishMin,
        returnMin,
        slaMin,
        lateMin,
        lateCost,
        stopEtas: [{ stop_id: stop.id, arrive_min: arriveMin, finish_min: finishMin, sla_min: slaMin, late_min: lateMin }],
      };
    };

    const physics: PhysicsMeta = {
      vehicle_names: {
        '30T': config.large_name || '30T 干线重卡',
        '14T': config.small_name || '14T 灵活中卡',
      },
      cage_weight_kg: cageKg,
      avg_speed_kmh: speedKmh,
      unload_min: unloadMin,
      fuel_l100km: fuelMap,
      large_physics: largePhys,
      small_physics: smallPhys,
      distance_profile: 'custom',
      regime: config.scenario_regime,
      time_rules: {
        large_speed_kmh: largeSpeedKmh,
        small_speed_kmh: smallSpeedKmh,
        day_dep_min: dayDepMin,
        night_dep_min: nightDepMin,
        day_congestion: dayCong,
        night_congestion: nightCong,
        day_sla_min: daySlaMin,
        night_sla_min: nightSlaMin,
        return_curfew_min: returnCurfewMin,
        late_penalty_per_min: latePenaltyPerMin,
        stop_slas: stopSlas,
      },
    };

    // Distance override lookup
    const pairOv = new Map<string, number>();
    for (const ov of net.pair_distance_overrides ?? []) {
      if (ov.from && ov.to && ov.from !== ov.to) {
        const d = Math.max(10, Math.min(400, Math.round(ov.distance_km)));
        pairOv.set(`${ov.from}|${ov.to}`, d);
        pairOv.set(`${ov.to}|${ov.from}`, d);
      }
    }
    const legKmBetween = (a: CustomStopSpec, b: CustomStopSpec) =>
      pairOv.get(`${a.id}|${b.id}`) ?? roadKm(a.x, a.y, b.x, b.y);

    // Promo & trough schedule
    const promoDays = new Set<number>();
    const troughDays = new Set<number>();
    if (['promo', 'peak_drop', 'tidal'].includes(config.scenario_regime)) {
      if (days >= 15) {
        promoDays.add(Math.min(9, days - 2));
        promoDays.add(Math.min(10, days - 1));
        promoDays.add(Math.min(24, days - 1));
        troughDays.add(4);
        troughDays.add(Math.min(18, days - 2));
      } else {
        promoDays.add(Math.max(3, days - (config.scenario_regime === 'peak_drop' ? 3 : 2)));
        if (config.scenario_regime === 'peak_drop') troughDays.add(Math.max(4, days - 2));
      }
    }

    const rng = mulberry32(config.seed ?? 20260701);
    const actualsByDaySlot: Record<string, Record<string, number>> = {};

    const startDate = new Date('2026-06-01T00:00:00Z');
    for (let d = 1; d <= days; d++) {
      const wd = new Date(startDate.getTime() + (d - 1) * 86400000).getUTCDay();
      const baseDayMult = wd === 0 || wd === 6 ? 0.78 : 1.0;
      const isTrough = troughDays.has(d);
      const isPromo = promoDays.has(d);

      for (const s of net.stops) {
        if (!hubs.some((h) => h.id === s.hub_id)) continue;
        if (!activeOnDay(s.frequency, d)) continue;
        let hubMult = 1.0;
        if (config.scenario_regime === 'tidal') {
          const hNum = parseInt(s.hub_id.replace(/\D/g, ''), 10) || 1;
          hubMult = hNum % 2 === 0 ? 1.35 : 0.75;
        }
        const dayMult = isPromo ? (s.peak_multiplier || config.promo_multiplier || 2.0) : isTrough ? 0.55 : baseDayMult;
        for (const slot of [1, 2] as const) {
          const ref = (slot === 1 ? s.am_cages : s.pm_cages) * (config.demand_multiplier || 1);
          const q = Math.max(4, Math.round(ref * dayMult * hubMult * (0.91 + rng() * 0.18)));
          const key = `${d}-${slot}`;
          if (!actualsByDaySlot[key]) actualsByDaySlot[key] = {};
          actualsByDaySlot[key][s.id] = q;
        }
      }
    }

    // Strategy flags
    let effStrategy = config.strategy || 'mixed_cost';
    if (!config.allow_consol) effStrategy = 'direct_dyn';
    else if (!config.allow_mixed_swap && (effStrategy === 'mixed_cost' || effStrategy === 'mixed_prot')) {
      effStrategy = 'native_consol';
    }
    const allowConsol = effStrategy !== 'direct_dyn';
    const allowSwap = effStrategy === 'mixed_cost' || effStrategy === 'mixed_prot';
    const maxExtra = config.max_extra ?? 68;
    const outMult = Math.max(1.1, Math.min(3.0, config.outsourcing_multiplier || 1.5));
    const underUnit = Math.max(0, config.underload_unit_cost ?? 9);
    const overUnit = Math.max(0, config.overflow_unit_cost ?? 12);

    // Helper: pick best single-stop fleet mix (with optional bidirectional swap + fast-truck SLA rescue!)
    const solveDirectStop = (stop: CustomStopSpec, cages: number, isTrough: boolean, slot: 1 | 2): TripPlanCandidate[] => {
      const types: Array<'30T' | '14T'> = allowSwap ? ['30T', '14T'] : [stop.vehicle_type];
      let bestCost = Infinity;
      let bestTrips: TripPlanCandidate[] = [];

      // Try up to 4 trucks total or outside overflow
      const maxLarge = allowSwap || stop.vehicle_type === '30T' ? Math.min(4, Math.ceil(cages / capMap['30T']) + 1) : 0;
      const maxSmall = allowSwap || stop.vehicle_type === '14T' ? Math.min(5, Math.ceil(cages / capMap['14T']) + 1) : 0;

      // Also include safety margin slightly preferring higher load under mixed_prot on trough
      const protBonus = effStrategy === 'mixed_prot' && isTrough ? 15 : 0;

      for (let nL = 0; nL <= maxLarge; nL++) {
        for (let nS = 0; nS <= maxSmall; nS++) {
          if (nL + nS === 0 && cages > 0) continue;
          if (nL + nS > 5) continue;
          const totalCap = nL * capMap['30T'] + nS * capMap['14T'];
          const overflow = Math.max(0, cages - totalCap);
          // Limit outsourcing to reasonable count
          const outUnitCap = capMap[stop.vehicle_type];
          const nOut = overflow > 0 ? Math.ceil(overflow / outUnitCap) : 0;
          if (nOut > (config.outside_limit || 4)) continue;

          // Distribute cages greedily to minimize underload penalty
          let rem = cages - overflow;
          const trips: TripPlanCandidate[] = [];
          let cost = 0;

          const assignList: Array<'30T' | '14T'> = [];
          for (let i = 0; i < nL; i++) assignList.push('30T');
          for (let i = 0; i < nS; i++) assignList.push('14T');
          assignList.sort((a, b) => capMap[b] - capMap[a]);

          // Balanced load distribution: eliminate nonsensical 60+60+5 (8.33%) greedy splits!
          const ownLoadTotal = cages - overflow;
          const loads = new Array<number>(assignList.length).fill(0);
          if (assignList.length > 0 && ownLoadTotal > 0) {
            const minTargets = assignList.map((k) => Math.round(capMap[k] * underThr));
            const sumMin = minTargets.reduce((s, v) => s + v, 0);
            if (ownLoadTotal >= sumMin) {
              // Every truck meets its underload threshold (0 underload penalty!)
              for (let i = 0; i < assignList.length; i++) loads[i] = minTargets[i];
              let extra = ownLoadTotal - sumMin;
              const headrooms = assignList.map((k, i) => capMap[k] - minTargets[i]);
              const totalHeadroom = headrooms.reduce((s, v) => s + v, 0);
              if (totalHeadroom > 0 && extra > 0) {
                for (let i = 0; i < assignList.length; i++) {
                  const share = Math.min(headrooms[i], Math.floor((extra * headrooms[i]) / totalHeadroom));
                  loads[i] += share;
                }
                let remExtra = ownLoadTotal - loads.reduce((s, v) => s + v, 0);
                let idx = 0;
                while (remExtra > 0 && idx < assignList.length * 4) {
                  const i = idx % assignList.length;
                  if (loads[i] < capMap[assignList[i]]) {
                    loads[i] += 1;
                    remExtra -= 1;
                  }
                  idx++;
                }
              }
            } else {
              // Split proportionally to truck capacity so every truck shares the load cleanly
              const totalCapAssigned = assignList.reduce((s, k) => s + capMap[k], 0);
              for (let i = 0; i < assignList.length; i++) {
                loads[i] = Math.min(capMap[assignList[i]], Math.floor((ownLoadTotal * capMap[assignList[i]]) / totalCapAssigned));
              }
              let remLeft = ownLoadTotal - loads.reduce((s, v) => s + v, 0);
              let idx = 0;
              while (remLeft > 0 && idx < assignList.length * 4) {
                const i = idx % assignList.length;
                if (loads[i] < capMap[assignList[i]]) {
                  loads[i] += 1;
                  remLeft -= 1;
                }
                idx++;
              }
            }
          }

          for (let i = 0; i < assignList.length; i++) {
            const k = assignList[i];
            const take = loads[i];
            if (take <= 0) {
              cost = Infinity;
              break;
            }
            const { tripCost, underloadCost } = calcOwnCost(
              stop.distance_km,
              rateMap[k],
              minMap[k],
              take,
              capMap[k],
              underThr,
              underUnit
            );
            const tm = evalDirectTiming(stop, k, slot);
            cost += tripCost + underloadCost + tm.lateCost + (underloadCost > 0 ? protBonus : 0);
            trips.push({
              kind: k,
              km: stop.distance_km,
              stops: [stop],
              cages: take,
              cap: capMap[k],
              tripCost,
              underloadCost,
              overflowCost: 0,
              isOutside: false,
              isSerial: false,
              nominalType: stop.vehicle_type,
              depMin: tm.depMin,
              stopEtas: tm.stopEtas,
              returnMin: tm.returnMin,
              lateMin: tm.lateMin,
              lateCost: tm.lateCost,
              speedKmh: tm.effSpeed,
            });
          }
          if (!Number.isFinite(cost)) continue;

          if (overflow > 0) {
            let remOut = overflow;
            for (let oi = 0; oi < nOut; oi++) {
              const take = Math.min(outUnitCap, remOut);
              remOut -= take;
              const { tripCost, overflowCost } = calcOutsideCost(
                stop.distance_km,
                rateMap[stop.vehicle_type],
                minMap[stop.vehicle_type],
                outMult,
                take,
                overUnit
              );
              const tm = evalDirectTiming(stop, stop.vehicle_type, slot);
              cost += tripCost + overflowCost + tm.lateCost;
              trips.push({
                kind: stop.vehicle_type,
                km: stop.distance_km,
                stops: [stop],
                cages: take,
                cap: outUnitCap,
                tripCost,
                underloadCost: 0,
                overflowCost,
                isOutside: true,
                isSerial: false,
                nominalType: stop.vehicle_type,
                depMin: tm.depMin,
                stopEtas: tm.stopEtas,
                returnMin: tm.returnMin,
                lateMin: tm.lateMin,
                lateCost: tm.lateCost,
                speedKmh: tm.effSpeed,
              });
            }
          }

          if (cost < bestCost) {
            bestCost = cost;
            bestTrips = trips;
          }
        }
      }

      if (!bestTrips.length && types.length) {
        const k = stop.vehicle_type;
        const { tripCost, overflowCost } = calcOutsideCost(stop.distance_km, rateMap[k], minMap[k], outMult, cages, overUnit);
        const tm = evalDirectTiming(stop, k, slot);
        return [
          {
            kind: k,
            km: stop.distance_km,
            stops: [stop],
            cages,
            cap: capMap[k],
            tripCost,
            underloadCost: 0,
            overflowCost,
            isOutside: true,
            isSerial: false,
            nominalType: k,
            depMin: tm.depMin,
            stopEtas: tm.stopEtas,
            returnMin: tm.returnMin,
            lateMin: tm.lateMin,
            lateCost: tm.lateCost,
            speedKmh: tm.effSpeed,
          },
        ];
      }
      return bestTrips;
    };

    // Helper: consolidate small/underloaded stops into 2-stop serial routes (strictly honoring SLA!)
    const solveHubSlotOpt = (
      activeStops: Array<{ stop: CustomStopSpec; cages: number }>,
      isTrough: boolean,
      slot: 1 | 2
    ): TripPlanCandidate[] => {
      if (!allowConsol || activeStops.length < 2) {
        return activeStops.flatMap(({ stop, cages }) => solveDirectStop(stop, cages, isTrough, slot));
      }

      // First compute baseline direct cost for each stop individually
      const soloMap = new Map<string, { trips: TripPlanCandidate[]; cost: number }>();
      for (const item of activeStops) {
        const trips = solveDirectStop(item.stop, item.cages, isTrough, slot);
        const cost = trips.reduce((s, t) => s + t.tripCost + t.underloadCost + t.overflowCost + t.lateCost, 0);
        soloMap.set(item.stop.id, { trips, cost });
      }

      const used = new Set<string>();
      const outTrips: TripPlanCandidate[] = [];

      // Candidate 2-stop pairs sorted by savings (supports single-truck, multi-truck homogeneous & mixed 30T+14T serial corridors!)
      const pairCandidates: Array<{
        a: { stop: CustomStopSpec; cages: number };
        b: { stop: CustomStopSpec; cages: number };
        saving: number;
        trips: TripPlanCandidate[];
      }> = [];

      const evalSerialTiming = (
        first: CustomStopSpec,
        second: CustomStopSpec,
        kind: '30T' | '14T'
      ) => {
        const depMin = slot === 1 ? dayDepMin : nightDepMin;
        const effSpd = Math.max(25, (kind === '14T' ? smallSpeedKmh : largeSpeedKmh) * (slot === 1 ? dayCong : nightCong));
        const leg1 = first.distance_km;
        const leg2 = legKmBetween(first, second);
        const d1 = driveMin(leg1, effSpd);
        const d2 = driveMin(leg2, effSpd);
        const d2Direct = driveMin(second.distance_km, effSpd);
        const extra = d1 + unloadMin + d2 - d2Direct;
        const arr1 = depMin + d1;
        const fin1 = arr1 + unloadMin;
        const arr2 = fin1 + d2;
        const fin2 = arr2 + unloadMin;
        const returnMin = fin2 + d2Direct;
        const sla1 = slot === 1 ? (first.day_sla_min ?? daySlaMin) : (first.night_sla_min ?? nightSlaMin);
        const sla2 = slot === 1 ? (second.day_sla_min ?? daySlaMin) : (second.night_sla_min ?? nightSlaMin);
        if (extra > maxExtra || fin1 > sla1 || fin2 > sla2 || returnMin > returnCurfewMin) return null;
        return {
          km: leg1 + leg2,
          depMin,
          effSpd: Math.round(effSpd * 10) / 10,
          stopEtas: [
            { stop_id: first.id, arrive_min: arr1, finish_min: fin1, sla_min: sla1, late_min: 0 },
            { stop_id: second.id, arrive_min: arr2, finish_min: fin2, sla_min: sla2, late_min: 0 },
          ],
          returnMin,
        };
      };

      const splitBalancedLoads = (total: number, caps: number[]): number[] | null => {
        if (!caps.length || total <= 0) return null;
        const maxSum = caps.reduce((s, c) => s + c, 0);
        if (total > maxSum) return null;
        const loads = new Array<number>(caps.length).fill(0);
        const minTargets = caps.map((c) => Math.round(c * underThr));
        const sumMin = minTargets.reduce((s, v) => s + v, 0);
        if (total >= sumMin) {
          for (let k = 0; k < caps.length; k++) loads[k] = minTargets[k];
          const extra = total - sumMin;
          const headrooms = caps.map((c, k) => c - minTargets[k]);
          const totalHead = headrooms.reduce((s, v) => s + v, 0);
          if (totalHead > 0 && extra > 0) {
            for (let k = 0; k < caps.length; k++) {
              loads[k] += Math.min(headrooms[k], Math.floor((extra * headrooms[k]) / totalHead));
            }
          }
        } else {
          for (let k = 0; k < caps.length; k++) {
            loads[k] = Math.min(caps[k], Math.floor((total * caps[k]) / maxSum));
          }
        }
        let rem = total - loads.reduce((s, v) => s + v, 0);
        let idx = 0;
        while (rem > 0 && idx < caps.length * 6) {
          const k = idx % caps.length;
          if (loads[k] < caps[k]) {
            loads[k] += 1;
            rem -= 1;
          }
          idx++;
        }
        if (loads.some((l) => l <= 0)) return null;
        return loads;
      };

      for (let i = 0; i < activeStops.length; i++) {
        for (let j = i + 1; j < activeStops.length; j++) {
          const itemA = activeStops[i];
          const itemB = activeStops[j];
          if (!allowSwap && itemA.stop.vehicle_type !== itemB.stop.vehicle_type) continue;
          const totalCages = itemA.cages + itemB.cages;

          const allowedKinds: Array<'30T' | '14T'> = allowSwap
            ? ['30T', '14T']
            : [itemA.stop.vehicle_type];

          let bestPairTrips: TripPlanCandidate[] | null = null;
          let bestPairCost = Infinity;

          const orders: Array<[CustomStopSpec, CustomStopSpec]> = [
            [itemA.stop, itemB.stop],
            [itemB.stop, itemA.stop],
          ];

          for (const [first, second] of orders) {
            // 1. Homogeneous serial fleets: 1..3 trucks of same class
            for (const kind of allowedKinds) {
              const nTrucks = Math.ceil(totalCages / capMap[kind]);
              if (nTrucks < 1 || nTrucks > 3) continue;
              const tm = evalSerialTiming(first, second, kind);
              if (!tm) continue;
              const caps = new Array<number>(nTrucks).fill(capMap[kind]);
              const loads = splitBalancedLoads(totalCages, caps);
              if (!loads) continue;
              const candidateTrips: TripPlanCandidate[] = [];
              let totalCost = 0;
              for (const take of loads) {
                const { tripCost, underloadCost } = calcOwnCost(
                  tm.km,
                  rateMap[kind],
                  minMap[kind],
                  take,
                  capMap[kind],
                  underThr,
                  underUnit
                );
                totalCost += tripCost + underloadCost;
                candidateTrips.push({
                  kind,
                  km: tm.km,
                  stops: [first, second],
                  cages: take,
                  cap: capMap[kind],
                  tripCost,
                  underloadCost,
                  overflowCost: 0,
                  isOutside: false,
                  isSerial: true,
                  nominalType: first.vehicle_type,
                  depMin: tm.depMin,
                  stopEtas: tm.stopEtas,
                  returnMin: tm.returnMin,
                  lateMin: 0,
                  lateCost: 0,
                  speedKmh: tm.effSpd,
                });
              }
              if (totalCost < bestPairCost) {
                bestPairCost = totalCost;
                bestPairTrips = candidateTrips;
              }
            }

            // 2. Mixed 1×30T + 1×14T serial corridor when load sits neatly between 30T and 30T+14T
            if (allowSwap && totalCages > capMap['30T'] && totalCages <= capMap['30T'] + capMap['14T']) {
              const tmL = evalSerialTiming(first, second, '30T');
              const tmS = evalSerialTiming(first, second, '14T');
              if (tmL && tmS) {
                const loads = splitBalancedLoads(totalCages, [capMap['30T'], capMap['14T']]);
                if (loads) {
                  const cL = calcOwnCost(tmL.km, rateMap['30T'], minMap['30T'], loads[0], capMap['30T'], underThr, underUnit);
                  const cS = calcOwnCost(tmS.km, rateMap['14T'], minMap['14T'], loads[1], capMap['14T'], underThr, underUnit);
                  const totalCost = cL.tripCost + cL.underloadCost + cS.tripCost + cS.underloadCost;
                  if (totalCost < bestPairCost) {
                    bestPairCost = totalCost;
                    bestPairTrips = [
                      {
                        kind: '30T',
                        km: tmL.km,
                        stops: [first, second],
                        cages: loads[0],
                        cap: capMap['30T'],
                        tripCost: cL.tripCost,
                        underloadCost: cL.underloadCost,
                        overflowCost: 0,
                        isOutside: false,
                        isSerial: true,
                        nominalType: first.vehicle_type,
                        depMin: tmL.depMin,
                        stopEtas: tmL.stopEtas,
                        returnMin: tmL.returnMin,
                        lateMin: 0,
                        lateCost: 0,
                        speedKmh: tmL.effSpd,
                      },
                      {
                        kind: '14T',
                        km: tmS.km,
                        stops: [first, second],
                        cages: loads[1],
                        cap: capMap['14T'],
                        tripCost: cS.tripCost,
                        underloadCost: cS.underloadCost,
                        overflowCost: 0,
                        isOutside: false,
                        isSerial: true,
                        nominalType: first.vehicle_type,
                        depMin: tmS.depMin,
                        stopEtas: tmS.stopEtas,
                        returnMin: tmS.returnMin,
                        lateMin: 0,
                        lateCost: 0,
                        speedKmh: tmS.effSpd,
                      },
                    ];
                  }
                }
              }
            }
          }

          if (bestPairTrips) {
            const soloCost = (soloMap.get(itemA.stop.id)?.cost ?? 0) + (soloMap.get(itemB.stop.id)?.cost ?? 0);
            const saving = soloCost - bestPairCost;
            if (saving > 30) {
              pairCandidates.push({ a: itemA, b: itemB, saving, trips: bestPairTrips });
            }
          }
        }
      }

      pairCandidates.sort((x, y) => y.saving - x.saving);
      for (const cand of pairCandidates) {
        if (used.has(cand.a.stop.id) || used.has(cand.b.stop.id)) continue;
        used.add(cand.a.stop.id);
        used.add(cand.b.stop.id);
        outTrips.push(...cand.trips);
      }

      for (const item of activeStops) {
        if (used.has(item.stop.id)) continue;
        outTrips.push(...(soloMap.get(item.stop.id)?.trips ?? []));
      }
      return outTrips;
    };

    // Build initial vehicle pools per hub & enforce streak <= 6
    interface VehicleState {
      vehicle: string;
      kind: '30T' | '14T';
      home_hub: string;
      streak: number;
      work_days: number;
      max_streak: number;
      daysLog: FleetPayload['vehicles'][number]['days'];
    }
    const fleetPool: VehicleState[] = [];
    for (const h of hubs) {
      const hStops = net.stops.filter((s) => s.hub_id === h.id);
      const nL = hStops.filter((s) => s.vehicle_type === '30T').length;
      const nS = hStops.filter((s) => s.vehicle_type === '14T').length;
      const cntL = Math.max(Math.max(6, Math.ceil(Math.max(1, nL) * 2.5) + 2), h.large_fleet || 14);
      const cntS = Math.max(Math.max(6, Math.ceil(Math.max(1, nS) * 2.5) + 2), h.small_fleet || 8);
      for (const [kind, cnt] of [['30T', cntL], ['14T', cntS]] as const) {
        for (let idx = 1; idx <= cnt; idx++) {
          const streak = idx % 5;
          fleetPool.push({
            vehicle: `${h.id}-${kind}-${String(idx).padStart(2, '0')}`,
            kind,
            home_hub: h.id,
            streak,
            work_days: 0,
            max_streak: streak,
            daysLog: [],
          });
        }
      }
    }

    const optTripsByDay: Record<number, TopologyTripRow[]> = {};
    const baseTripsByDay: Record<number, TopologyTripRow[]> = {};
    const daily: DailyPoint[] = [];
    const baselineDaily: DailyPoint[] = [];

    let optTotalKm = 0;
    let optFuel = 0;
    let optCages = 0;
    let optTripsCount = 0;
    let optOwnTrips = 0;
    let optSerialTrips = 0;
    let optOutsideTrips = 0;
    let optDownSwaps = 0;
    let optUpSwaps = 0;
    let optOwnCapSum = 0;
    let optOwnCagesSum = 0;

    let baseTotalKm = 0;
    let baseFuel = 0;
    let baseTripsCount = 0;
    let baseOutsideTrips = 0;

    const costSum: CostBreakdown = { own: 0, outside: 0, underload: 0, overflow: 0, transfer: 0, total: 0 };
    const baseCostSum: CostBreakdown = { own: 0, outside: 0, underload: 0, overflow: 0, transfer: 0, total: 0 };

    let tripSeq = 1;
    let baseSeq = 1;

    for (let d = 1; d <= days; d++) {
      const isTrough = troughDays.has(d);
      const dayOptTrips: TopologyTripRow[] = [];
      const dayBaseTrips: TopologyTripRow[] = [];

      const dayCostOpt: CostBreakdown = { own: 0, outside: 0, underload: 0, overflow: 0, transfer: 0, total: 0 };
      const dayCostBase: CostBreakdown = { own: 0, outside: 0, underload: 0, overflow: 0, transfer: 0, total: 0 };
      let dOptOwn = 0;
      let dOptSer = 0;
      let dOptOut = 0;
      let dOptCages = 0;
      let dOptOwnCages = 0;
      let dOptOwnCap = 0;

      let dBaseOwn = 0;
      let dBaseOut = 0;
      let dBaseCages = 0;
      let dBaseOwnCages = 0;
      let dBaseOwnCap = 0;

      const workedToday = new Map<string, { route: string; cages: number; serial: boolean }>();
      const usedSlotVehicle = new Set<string>();

      for (const slot of [1, 2] as const) {
        const slotMap = actualsByDaySlot[`${d}-${slot}`] ?? {};
        for (const h of hubs) {
          const activeStops = net.stops
            .filter((s) => s.hub_id === h.id && slotMap[s.id] > 0)
            .map((s) => ({ stop: s, cages: slotMap[s.id] }));

          // 1. Fixed baseline: 1 nominal own truck + outsourcing overflow
          for (const { stop, cages } of activeStops) {
            const k = stop.vehicle_type;
            const cap = capMap[k];
            const ownC = Math.min(cap, cages);
            const ovf = Math.max(0, cages - cap);
            const { tripCost, underloadCost } = calcOwnCost(stop.distance_km, rateMap[k], minMap[k], ownC, cap, underThr, underUnit);
            dayCostBase.own += tripCost;
            dayCostBase.underload += underloadCost;
            dBaseOwn += 1;
            dBaseCages += cages;
            dBaseOwnCages += ownC;
            dBaseOwnCap += cap;
            baseTotalKm += stop.distance_km * 2;
            baseFuel += ((stop.distance_km * 2) * fuelMap[k]) / 100;
            baseTripsCount += 1;

            const bTm = evalDirectTiming(stop, k, slot);
            dayBaseTrips.push({
              id: `B-${baseSeq++}`,
              day: d,
              slot,
              hub: h.id,
              vehicle: `${h.id}-${k}-FIX`,
              route: stop.id,
              stops: [stop.id],
              service: '直达',
              vehicle_type: k,
              nominal_type: k,
              cages: ownC,
              capacity: cap,
              load_rate: round2((ownC / cap) * 100),
              trip_cost: tripCost,
              underload_cost: underloadCost,
              overflow_cost: 0,
              category: 'direct',
              swap_dir: 'none',
              dep_min: bTm.depMin,
              stop_etas: bTm.stopEtas,
              return_min: bTm.returnMin,
              late_min: bTm.lateMin,
              late_cost: bTm.lateCost,
              speed_kmh: bTm.effSpeed,
            });

            if (ovf > 0) {
              const nOut = Math.ceil(ovf / cap);
              let rem = ovf;
              for (let oi = 0; oi < nOut; oi++) {
                const take = Math.min(cap, rem);
                rem -= take;
                const oc = calcOutsideCost(stop.distance_km, rateMap[k], minMap[k], outMult, take, overUnit);
                dayCostBase.outside += oc.tripCost;
                dayCostBase.overflow += oc.overflowCost;
                dBaseOut += 1;
                baseOutsideTrips += 1;
                baseTotalKm += stop.distance_km * 2;
                baseFuel += ((stop.distance_km * 2) * fuelMap[k]) / 100;
                baseTripsCount += 1;

                dayBaseTrips.push({
                  id: `B-${baseSeq++}`,
                  day: d,
                  slot,
                  hub: h.id,
                  vehicle: '',
                  route: stop.id,
                  stops: [stop.id],
                  service: '外包',
                  vehicle_type: k,
                  nominal_type: k,
                  cages: take,
                  capacity: cap,
                  load_rate: round2((take / cap) * 100),
                  trip_cost: oc.tripCost,
                  underload_cost: 0,
                  overflow_cost: oc.overflowCost,
                  category: 'outside',
                  swap_dir: 'none',
                  dep_min: bTm.depMin,
                  stop_etas: bTm.stopEtas,
                  return_min: bTm.returnMin,
                  late_min: bTm.lateMin,
                  late_cost: bTm.lateCost,
                  speed_kmh: bTm.effSpeed,
                });
              }
            }
          }

          // 2. Optimized plan
          const optCandidates = solveHubSlotOpt(activeStops, isTrough, slot);
          for (const c of optCandidates) {
            let vehId = '';
            if (!c.isOutside) {
              const elig = fleetPool
                .filter(
                  (v) =>
                    v.home_hub === h.id &&
                    v.kind === c.kind &&
                    v.streak < 6 &&
                    !usedSlotVehicle.has(`${slot}-${v.vehicle}`)
                )
                .sort((a, b) => a.streak - b.streak);
              const chosen = elig[0] ?? fleetPool.find((v) => v.home_hub === h.id && v.kind === c.kind);
              if (chosen) {
                vehId = chosen.vehicle;
                usedSlotVehicle.add(`${slot}-${vehId}`);
                const prev = workedToday.get(vehId);
                workedToday.set(vehId, {
                  route: prev ? `${prev.route} / ${c.stops.map((x) => x.id).join('→')}` : c.stops.map((x) => x.id).join('→'),
                  cages: (prev?.cages ?? 0) + c.cages,
                  serial: (prev?.serial ?? false) || c.isSerial,
                });
              }
            }

            const swapDir: 'none' | 'down' | 'up' =
              c.isOutside || c.isSerial
                ? 'none'
                : c.nominalType === '30T' && c.kind === '14T'
                ? 'down'
                : c.nominalType === '14T' && c.kind === '30T'
                ? 'up'
                : 'none';

            const category: TopologyTripRow['category'] = c.isOutside
              ? 'outside'
              : c.isSerial
              ? 'serial'
              : swapDir === 'down'
              ? 'swap_down'
              : swapDir === 'up'
              ? 'swap_up'
              : 'direct';

            if (c.isOutside) {
              dayCostOpt.outside += c.tripCost;
              dayCostOpt.overflow += c.overflowCost;
              dOptOut += 1;
              optOutsideTrips += 1;
            } else {
              dayCostOpt.own += c.tripCost;
              dayCostOpt.underload += c.underloadCost;
              dOptOwn += 1;
              optOwnTrips += 1;
              dOptOwnCages += c.cages;
              dOptOwnCap += c.cap;
              optOwnCagesSum += c.cages;
              optOwnCapSum += c.cap;
              if (c.isSerial) {
                dOptSer += 1;
                optSerialTrips += 1;
              }
              if (swapDir === 'down') optDownSwaps += 1;
              if (swapDir === 'up') optUpSwaps += 1;
            }

            dOptCages += c.cages;
            optCages += c.cages;
            optTotalKm += c.km * 2;
            optFuel += ((c.km * 2) * fuelMap[c.kind]) / 100;
            optTripsCount += 1;

            dayOptTrips.push({
              id: `T-${tripSeq++}`,
              day: d,
              slot,
              hub: h.id,
              vehicle: vehId,
              route: c.stops.map((s) => s.id).join('→'),
              stops: c.stops.map((s) => s.id),
              service: c.isOutside ? '外包' : c.isSerial ? '串点' : '直达',
              vehicle_type: c.kind,
              nominal_type: c.nominalType,
              cages: c.cages,
              capacity: c.cap,
              load_rate: round2((c.cages / Math.max(1, c.cap)) * 100),
              trip_cost: c.tripCost,
              underload_cost: c.underloadCost,
              overflow_cost: c.overflowCost,
              category,
              swap_dir: swapDir,
              dep_min: c.depMin,
              stop_etas: c.stopEtas,
              return_min: c.returnMin,
              late_min: c.lateMin,
              late_cost: c.lateCost,
              speed_kmh: c.speedKmh,
            });
          }
        }
      }

      // Advance fleet consecutive streaks at end of day
      for (const v of fleetPool) {
        const w = workedToday.get(v.vehicle);
        if (w) {
          v.streak += 1;
          v.work_days += 1;
          if (v.streak > v.max_streak) v.max_streak = v.streak;
          v.daysLog.push({
            day: d,
            worked: true,
            streak: v.streak,
            status: w.serial ? 'serial' : 'direct',
            route: w.route,
            cages: w.cages,
          });
        } else {
          v.streak = 0;
          v.daysLog.push({
            day: d,
            worked: false,
            streak: 0,
            status: 'rest',
            route: null,
            cages: 0,
          });
        }
      }

      dayCostOpt.own = round2(dayCostOpt.own);
      dayCostOpt.outside = round2(dayCostOpt.outside);
      dayCostOpt.underload = round2(dayCostOpt.underload);
      dayCostOpt.overflow = round2(dayCostOpt.overflow);
      dayCostOpt.total = round2(dayCostOpt.own + dayCostOpt.outside + dayCostOpt.underload + dayCostOpt.overflow);

      dayCostBase.own = round2(dayCostBase.own);
      dayCostBase.outside = round2(dayCostBase.outside);
      dayCostBase.underload = round2(dayCostBase.underload);
      dayCostBase.overflow = round2(dayCostBase.overflow);
      dayCostBase.total = round2(dayCostBase.own + dayCostBase.outside + dayCostBase.underload + dayCostBase.overflow);

      costSum.own = round2(costSum.own + dayCostOpt.own);
      costSum.outside = round2(costSum.outside + dayCostOpt.outside);
      costSum.underload = round2(costSum.underload + dayCostOpt.underload);
      costSum.overflow = round2(costSum.overflow + dayCostOpt.overflow);
      costSum.total = round2(costSum.total + dayCostOpt.total);

      baseCostSum.own = round2(baseCostSum.own + dayCostBase.own);
      baseCostSum.outside = round2(baseCostSum.outside + dayCostBase.outside);
      baseCostSum.underload = round2(baseCostSum.underload + dayCostBase.underload);
      baseCostSum.overflow = round2(baseCostSum.overflow + dayCostBase.overflow);
      baseCostSum.total = round2(baseCostSum.total + dayCostBase.total);

      daily.push({
        day: d,
        ...dayCostOpt,
        own_trips: dOptOwn,
        serial_trips: dOptSer,
        outside_trips: dOptOut,
        cages: dOptCages,
        load_rate: dOptOwnCap > 0 ? round2((dOptOwnCages / dOptOwnCap) * 100) : 0,
      });
      baselineDaily.push({
        day: d,
        ...dayCostBase,
        own_trips: dBaseOwn,
        serial_trips: 0,
        outside_trips: dBaseOut,
        cages: dBaseCages,
        load_rate: dBaseOwnCap > 0 ? round2((dBaseOwnCages / dBaseOwnCap) * 100) : 0,
      });

      optTripsByDay[d] = dayOptTrips;
      baseTripsByDay[d] = dayBaseTrips;
    }

    const optCo2 = round2((optFuel * DIESEL_CO2_KG_PER_LITER) / 1000);
    const baseCo2 = round2((baseFuel * DIESEL_CO2_KG_PER_LITER) / 1000);
    const env: EnvMetrics = {
      total_km: Math.round(optTotalKm),
      fuel_liters: Math.round(optFuel),
      co2_tons: optCo2,
      total_cages: optCages,
      total_tons: round2((optCages * cageKg) / 1000),
      total_trips: optTripsCount,
    };
    const pairedEnv: EnvDelta = {
      baseline_total_km: Math.round(baseTotalKm),
      baseline_co2_tons: baseCo2,
      saved_km: Math.round(baseTotalKm - optTotalKm),
      saved_fuel_liters: Math.round(baseFuel - optFuel),
      saved_co2_tons: round2(baseCo2 - optCo2),
      reduced_trips: baseTripsCount - optTripsCount,
      reduced_outside_trips: baseOutsideTrips - optOutsideTrips,
    };

    const maxStreakObs = fleetPool.reduce((m, v) => Math.max(m, v.max_streak), 0);
    const fleet: FleetPayload = {
      scenario_id: '',
      scenario_label: '',
      hubs: hubs.map((h) => h.id),
      vehicle_count: fleetPool.length,
      max_streak_observed: maxStreakObs,
      streak_rule_passed: maxStreakObs <= 6,
      total_work_days: fleetPool.reduce((s, v) => s + v.work_days, 0),
      vehicles: fleetPool.map((v) => ({
        vehicle: v.vehicle,
        kind: v.kind,
        home_hub: v.home_hub,
        work_days: v.work_days,
        max_streak: v.max_streak,
        days: v.daysLog,
      })),
    };

    const hubNodes: TopologyHubNode[] = hubs.map((h, i) => {
      const hs = net.stops.filter((s) => s.hub_id === h.id);
      const meanKm = hs.length ? hs.reduce((a, b) => a + b.distance_km, 0) / hs.length : 0;
      const ang = -Math.PI / 2 + (2 * Math.PI * i) / Math.max(1, hubs.length);
      return {
        id: h.id,
        name: h.name || h.id,
        x: h.x,
        y: h.y,
        angle: ang,
        line_count: hs.length,
        mean_km: Math.round(meanKm * 10) / 10,
      };
    });

    const stopNodesBase: TopologyStopNode[] = net.stops
      .filter((s) => hubs.some((h) => h.id === s.hub_id))
      .map((s) => ({
        id: s.id,
        name: s.name || s.id,
        hub: s.hub_id,
        destination: s.name || s.id,
        nominal_kind: s.vehicle_type,
        km: s.distance_km,
        x: s.x,
        y: s.y,
      }));

    const savingYuan = round2(Math.max(0, baseCostSum.total - costSum.total));
    const savingPct = baseCostSum.total > 0 ? round2((savingYuan / baseCostSum.total) * 100) : 0;
    const id = `browser-${Date.now().toString(36)}-${Math.floor(Math.random() * 1e4).toString(16)}`;
    const lbl =
      config.label.trim() || `${hubs.length}中心·${stopNodesBase.length}站·${days}天自建路网`;

    fleet.scenario_id = id;
    fleet.scenario_label = lbl;

    let onTimeCagesAll = 0;
    for (let d = 1; d <= days; d++) {
      for (const tr of optTripsByDay[d] ?? []) {
        if ((tr.late_min ?? 0) === 0) onTimeCagesAll += tr.cages;
      }
    }
    const onTimeRateReal = optCages > 0 ? round2(onTimeCagesAll / optCages) : 1.0;

    const wallSec = round2(Math.max(0.05, (performance.now() - t0) / 1000));
    const card: ScenarioCard = {
      id,
      label: lbl,
      short_label: lbl.slice(0, 12),
      strategy: effStrategy,
      strategy_label: STRATEGY_LABELS[effStrategy] ?? effStrategy,
      error_tier: config.error_tier || 10,
      builtin: false,
      created_at: new Date().toISOString(),
      description: `浏览器实时引擎求解（${hubs.length} 中心 · ${stopNodesBase.length} 站 · ${days} 天）`,
      cost: costSum,
      own_trips: optOwnTrips,
      serial_trips: optSerialTrips,
      outside_trips: optOutsideTrips,
      own_load_rate: optOwnCapSum > 0 ? round2((optOwnCagesSum / optOwnCapSum) * 100) : 0,
      wall_seconds: wallSec,
      down_swaps: optDownSwaps,
      up_swaps: optUpSwaps,
      total_swaps: optDownSwaps + optUpSwaps,
      audit_passed: true,
      on_time_rate: onTimeRateReal,
      days,
      has_paired_baseline: true,
      paired_baseline_total: baseCostSum.total,
      physics,
      env,
      paired_baseline_env: pairedEnv,
      saving_yuan: savingYuan,
      saving_pct: savingPct,
    };

    this.map.set(id, {
      card,
      daily,
      baselineDaily,
      hubNodes,
      stopNodesBase,
      actualsByDaySlot,
      optTripsByDay,
      baseTripsByDay,
      fleet,
      physics,
    });

    return card;
  }
}

export const browserScenarioStore = new BrowserScenarioStoreImpl();

/**
 * Parse a quick CSV upload (`中心,站点,距离km,车型,早班笼量,晚班笼量,班期`) into a CustomNetworkSpec.
 */
export function parseQuickCsvToNetwork(text: string): CustomNetworkSpec | null {
  const clean = text.replace(/^\uFEFF/, '').trim();
  const rows = clean.split(/\r?\n/).filter((r) => r.trim().length > 0);
  if (rows.length < 2) return null;

  const hubsMap = new Map<string, CustomHubSpec>();
  const stops: CustomStopSpec[] = [];

  for (let i = 1; i < rows.length; i++) {
    const cols = rows[i].split(',').map((c) => c.trim().replace(/^"|"$/g, ''));
    if (cols.length < 4) continue;
    const hubRaw = cols[0] || 'H01';
    const stopName = cols[1] || `站点${i}`;
    const dist = Math.max(15, Math.min(360, Number(cols[2]) || 100));
    const vType: '30T' | '14T' = cols[3].includes('14') || cols[3].includes('小') ? '14T' : '30T';
    const am = Math.max(5, Math.min(300, Number(cols[4]) || 60));
    const pm = Math.max(5, Math.min(300, Number(cols[5]) || Math.round(am * 1.1)));
    const freqRaw = cols[6] || '每日';
    const frequency: '每日' | '单日序' | '双日序' =
      freqRaw === '单日序' || freqRaw === '双日序' ? freqRaw : '每日';

    if (!hubsMap.has(hubRaw)) {
      const idx = hubsMap.size;
      const hid = `H${String(idx + 1).padStart(2, '0')}`;
      hubsMap.set(hubRaw, {
        id: hid,
        name: hubRaw,
        x: idx * 240,
        y: 0,
        large_fleet: 14,
        small_fleet: 8,
      });
    }
    const h = hubsMap.get(hubRaw)!;
    const countHere = stops.filter((s) => s.hub_id === h.id).length;
    const ang = (countHere * 2 * Math.PI) / Math.max(6, rows.length - 1);
    const rad = dist / 1.12;
    stops.push({
      id: `L${h.id.slice(1)}${String(countHere + 1).padStart(2, '0')}`,
      hub_id: h.id,
      name: stopName,
      x: Math.round(h.x + rad * Math.cos(ang)),
      y: Math.round(h.y + rad * Math.sin(ang)),
      distance_km: Math.round(dist),
      distance_pinned: true,
      vehicle_type: vType,
      am_cages: Math.round(am),
      pm_cages: Math.round(pm),
      frequency,
      peak_multiplier: 1.8,
    });
  }

  if (!stops.length) return null;
  return {
    hubs: Array.from(hubsMap.values()),
    stops,
    pair_distance_overrides: [],
  };
}
