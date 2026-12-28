import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Building2,
  FolderOpen,
  LocateFixed,
  MapPinPlus,
  Minus,
  MousePointer2,
  Plus,
  SlidersHorizontal,
  Trash2,
  X,
} from 'lucide-react';
import { CanvasResultOverlay } from './CanvasResultOverlay';
import type { CustomHubSpec, CustomNetworkSpec, CustomStopSpec, ScenarioCard, TimeRulesMeta, TopologyPayload } from '../types/api';
import {
  buildRouteTransformCards,
  DEFAULT_TIME_RULES,
  estimateStopSla,
  fmtClock,
  minToTimeInput,
  timeInputToMin,
  type MergedCanvasRoute,
} from '../utils/routeSavings';

export type StudioTool = 'select' | 'add-hub' | 'add-stop';

export const STARTER_1HUB_6STOPS: CustomNetworkSpec = {
  hubs: [{ id: 'H01', name: '华东中心', x: 0, y: 0, large_fleet: 14, small_fleet: 8 }],
  stops: [
    { id: 'L0101', hub_id: 'H01', name: '苏州东站', x: 70, y: -32, distance_km: 85, vehicle_type: '30T', am_cages: 78, pm_cages: 86, frequency: '每日', peak_multiplier: 1.9 },
    { id: 'L0102', hub_id: 'H01', name: '无锡新区', x: 96, y: 28, distance_km: 112, vehicle_type: '30T', am_cages: 68, pm_cages: 74, frequency: '每日', peak_multiplier: 2.0 },
    { id: 'L0103', hub_id: 'H01', name: '常州高新', x: 92, y: 92, distance_km: 148, vehicle_type: '30T', am_cages: 62, pm_cages: 70, frequency: '每日', peak_multiplier: 1.8 },
    { id: 'L0104', hub_id: 'H01', name: '嘉兴港站', x: -64, y: 24, distance_km: 76, vehicle_type: '14T', am_cages: 42, pm_cages: 46, frequency: '每日', peak_multiplier: 1.7 },
    { id: 'L0105', hub_id: 'H01', name: '湖州南站', x: -82, y: -44, distance_km: 104, vehicle_type: '14T', am_cages: 36, pm_cages: 42, frequency: '每日', peak_multiplier: 1.6 },
    { id: 'L0106', hub_id: 'H01', name: '南通北站', x: -16, y: -118, distance_km: 136, vehicle_type: '30T', am_cages: 58, pm_cages: 64, frequency: '每日', peak_multiplier: 2.1 },
  ],
  pair_distance_overrides: [],
};

export const STARTER_3HUB_REGIONAL: CustomNetworkSpec = {
  hubs: [
    { id: 'H01', name: '沪东中心', x: -195, y: -10, large_fleet: 12, small_fleet: 8 },
    { id: 'H02', name: '苏南中心', x: 0, y: 40, large_fleet: 12, small_fleet: 8 },
    { id: 'H03', name: '浙北中心', x: 195, y: -15, large_fleet: 12, small_fleet: 8 },
  ],
  stops: [
    { id: 'L0101', hub_id: 'H01', name: '昆山花桥', x: -275, y: -96, distance_km: 142, vehicle_type: '30T', am_cages: 74, pm_cages: 82, frequency: '每日', peak_multiplier: 2.0 },
    { id: 'L0102', hub_id: 'H01', name: '太仓港站', x: -300, y: -10, distance_km: 148, vehicle_type: '30T', am_cages: 64, pm_cages: 70, frequency: '每日', peak_multiplier: 1.8 },
    { id: 'L0103', hub_id: 'H01', name: '嘉定西站', x: -255, y: 80, distance_km: 102, vehicle_type: '14T', am_cages: 42, pm_cages: 48, frequency: '每日', peak_multiplier: 1.7 },
    { id: 'L0104', hub_id: 'H01', name: '青浦物流', x: -145, y: -104, distance_km: 108, vehicle_type: '14T', am_cages: 38, pm_cages: 42, frequency: '每日', peak_multiplier: 1.7 },
    { id: 'L0201', hub_id: 'H02', name: '苏州东站', x: -62, y: 136, distance_km: 146, vehicle_type: '30T', am_cages: 76, pm_cages: 84, frequency: '每日', peak_multiplier: 2.1 },
    { id: 'L0202', hub_id: 'H02', name: '无锡新区', x: 58, y: 140, distance_km: 152, vehicle_type: '30T', am_cages: 70, pm_cages: 76, frequency: '每日', peak_multiplier: 2.0 },
    { id: 'L0203', hub_id: 'H02', name: '常熟北站', x: -34, y: -58, distance_km: 104, vehicle_type: '14T', am_cages: 40, pm_cages: 45, frequency: '每日', peak_multiplier: 1.8 },
    { id: 'L0204', hub_id: 'H02', name: '江阴南站', x: 78, y: -22, distance_km: 100, vehicle_type: '14T', am_cages: 38, pm_cages: 42, frequency: '每日', peak_multiplier: 1.7 },
    { id: 'L0301', hub_id: 'H03', name: '嘉兴港站', x: 175, y: -118, distance_km: 144, vehicle_type: '30T', am_cages: 72, pm_cages: 80, frequency: '每日', peak_multiplier: 2.0 },
    { id: 'L0302', hub_id: 'H03', name: '杭州余杭', x: 288, y: -86, distance_km: 156, vehicle_type: '30T', am_cages: 80, pm_cages: 88, frequency: '每日', peak_multiplier: 2.2 },
    { id: 'L0303', hub_id: 'H03', name: '湖州南站', x: 292, y: 34, distance_km: 106, vehicle_type: '14T', am_cages: 42, pm_cages: 46, frequency: '每日', peak_multiplier: 1.7 },
    { id: 'L0304', hub_id: 'H03', name: '绍兴北站', x: 212, y: 92, distance_km: 112, vehicle_type: '14T', am_cages: 36, pm_cages: 40, frequency: '每日', peak_multiplier: 1.6 },
  ],
  pair_distance_overrides: [
    { from: 'L0101', to: 'L0102', distance_km: 44 },
    { from: 'L0101', to: 'L0104', distance_km: 48 },
    { from: 'L0102', to: 'L0103', distance_km: 46 },
    { from: 'L0201', to: 'L0202', distance_km: 44 },
    { from: 'L0203', to: 'L0204', distance_km: 46 },
    { from: 'L0301', to: 'L0302', distance_km: 45 },
    { from: 'L0303', to: 'L0304', distance_km: 46 },
  ],
};

function buildMegaHubCluster(
  hubId: string,
  hubName: string,
  hx: number,
  hy: number,
  stopNames: [string, string, string, string, string, string]
): { hub: CustomHubSpec; stops: CustomStopSpec[]; pairs: Array<{ from: string; to: string; distance_km: number }> } {
  const hNum = parseInt(hubId.replace(/\D/g, ''), 10) || 1;
  const prefix = `L${String(hNum).padStart(2, '0')}`;
  const layout: Array<{ dx: number; dy: number; km: number; kind: '30T' | '14T'; am: number; pm: number; peak: number }> = [
    { dx: -92, dy: -56, km: 146, kind: '30T', am: 74, pm: 82, peak: 2.0 },
    { dx: -102, dy: 28, km: 154, kind: '30T', am: 68, pm: 76, peak: 1.9 },
    { dx: -18, dy: 96, km: 138, kind: '30T', am: 80, pm: 88, peak: 2.2 },
    { dx: 82, dy: 58, km: 104, kind: '14T', am: 42, pm: 48, peak: 1.7 },
    { dx: 96, dy: -26, km: 96, kind: '14T', am: 36, pm: 42, peak: 1.6 },
    { dx: 16, dy: -94, km: 112, kind: '14T', am: 44, pm: 50, peak: 1.8 },
  ];
  const stops: CustomStopSpec[] = stopNames.map((name, idx) => {
    const l = layout[idx];
    return {
      id: `${prefix}0${idx + 1}`,
      hub_id: hubId,
      name,
      x: hx + l.dx,
      y: hy + l.dy,
      distance_km: l.km,
      vehicle_type: l.kind,
      am_cages: l.am,
      pm_cages: l.pm,
      frequency: '每日',
      peak_multiplier: l.peak,
    };
  });
  return {
    hub: { id: hubId, name: hubName, x: hx, y: hy, large_fleet: 18, small_fleet: 12 },
    stops,
    pairs: [
      { from: `${prefix}01`, to: `${prefix}02`, distance_km: 44 },
      { from: `${prefix}03`, to: `${prefix}04`, distance_km: 46 },
      { from: `${prefix}05`, to: `${prefix}06`, distance_km: 45 },
    ],
  };
}

const _MEGA_CLUSTERS = [
  buildMegaHubCluster('H01', '华北中心', -420, -195, ['廊坊枢纽', '天津港站', '保定西站', '唐山物流', '沧州南站', '石家庄东']),
  buildMegaHubCluster('H02', '东北中心', -140, -215, ['沈阳北站', '鞍山干线', '大连港站', '长春物流', '吉林东站', '营口港站']),
  buildMegaHubCluster('H03', '华东中心', 145, -195, ['苏州东站', '无锡新区', '昆山花桥', '嘉兴港站', '宁波北站', '南通港站']),
  buildMegaHubCluster('H04', '华中中心', 425, -185, ['郑州港站', '洛阳西站', '武汉东西', '襄阳北站', '长沙南站', '岳阳港站']),
  buildMegaHubCluster('H05', '西南中心', -420, 195, ['成都双流', '绵阳高新', '重庆两江', '泸州港站', '贵阳北站', '昆明空港']),
  buildMegaHubCluster('H06', '西北中心', -140, 215, ['西安国际', '咸阳空港', '宝鸡西站', '兰州新区', '银川物流', '西宁东站']),
  buildMegaHubCluster('H07', '华南中心', 145, 195, ['广州白云', '佛山南海', '东莞虎门', '深圳前海', '惠州仲恺', '中山港站']),
  buildMegaHubCluster('H08', '东南中心', 425, 185, ['福州马尾', '泉州晋江', '厦门海沧', '漳州南站', '南昌高新', '赣州港站']),
];

export const STARTER_8HUB_48STOPS: CustomNetworkSpec = {
  hubs: _MEGA_CLUSTERS.map((c) => c.hub),
  stops: _MEGA_CLUSTERS.flatMap((c) => c.stops),
  pair_distance_overrides: _MEGA_CLUSTERS.flatMap((c) => c.pairs),
};

export const STARTER_EMPTY_1HUB: CustomNetworkSpec = {
  hubs: [{ id: 'H01', name: '中心仓 A', x: 0, y: 0, large_fleet: 14, small_fleet: 8 }],
  stops: [],
  pair_distance_overrides: [],
};

function roadKm(x1: number, y1: number, x2: number, y2: number): number {
  return Math.max(15, Math.min(360, Math.round(Math.hypot(x2 - x1, y2 - y1) * 1.12)));
}

function clamp(val: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, val));
}

function nextHubId(hubs: CustomHubSpec[]): string {
  const nums = hubs.map((h) => parseInt(h.id.replace(/\D/g, ''), 10) || 0);
  const next = Math.max(0, ...nums) + 1;
  return `H${String(next).padStart(2, '0')}`;
}

function nextStopId(hubId: string, stops: CustomStopSpec[]): string {
  const hNum = parseInt(hubId.replace(/\D/g, ''), 10) || 1;
  const prefix = `L${String(hNum).padStart(2, '0')}`;
  const used = stops
    .filter((s) => s.hub_id === hubId)
    .map((s) => {
      const m = s.id.match(/(\d+)$/);
      return m ? parseInt(m[1], 10) % 100 : 0;
    });
  const next = Math.max(0, ...used) + 1;
  return `${prefix}${String(next).padStart(2, '0')}`;
}

export interface CanvasResultViewState {
  scenario: ScenarioCard;
  optTopo: TopologyPayload | null;
  baseTopo: TopologyPayload | null;
  compareView: 'optimized' | 'baseline';
  onChangeCompareView: (v: 'optimized' | 'baseline') => void;
  day: number;
  maxDays: number;
  slot: number | null;
  playing: boolean;
  onChangeDay: (d: number) => void;
  onChangeSlot: (s: number | null) => void;
  onTogglePlay: () => void;
  onExitResult: () => void;
  onOpenBillPage: () => void;
}

interface NetworkStudioCanvasProps {
  network: CustomNetworkSpec;
  onChangeNetwork: (next: CustomNetworkSpec) => void;
  cageWeightKg: number;
  largeName: string;
  smallName: string;
  largeEffCap: number;
  smallEffCap: number;
  largeLimiting: 'volume' | 'weight';
  smallLimiting: 'volume' | 'weight';
  days: number;
  unloadMin?: number;
  timeRules?: TimeRulesMeta;
  fitKey?: number;
  onOpenPhysics: () => void;
  onOpenLibrary: () => void;
  activeDrawer: 'none' | 'physics' | 'library';
  resultView?: CanvasResultViewState | null;
}

export const NetworkStudioCanvas: React.FC<NetworkStudioCanvasProps> = ({
  network,
  onChangeNetwork,
  cageWeightKg,
  largeName,
  smallName,
  largeEffCap,
  smallEffCap,
  largeLimiting,
  smallLimiting,
  days,
  unloadMin = 18,
  timeRules = DEFAULT_TIME_RULES,
  fitKey = 0,
  onOpenPhysics,
  onOpenLibrary,
  activeDrawer,
  resultView = null,
}) => {
  const isResult = Boolean(resultView && resultView.optTopo);
  const [focusHub, setFocusHub] = useState<string>('ALL');
  const [hoveredCardId, setHoveredCardId] = useState<string | null>(null);
  const [selectedCardId, setSelectedCardId] = useState<string | null>(null);

  // 24-Hour Day/Night Live Simulation Clock State
  const effectiveTimeRules: TimeRulesMeta = useMemo(
    () => ({ ...DEFAULT_TIME_RULES, ...(resultView?.scenario.physics?.time_rules ?? timeRules) }),
    [resultView?.scenario.physics?.time_rules, timeRules]
  );
  const [simMinute, setSimMinute] = useState<number>(() => effectiveTimeRules.day_dep_min - 5);
  const [simPlaying, setSimPlaying] = useState<boolean>(true);
  const [simSpeed, setSimSpeed] = useState<1 | 2 | 4>(1);

  useEffect(() => {
    if (!isResult || !resultView?.scenario.id) return;
    setFocusHub('ALL');
    setHoveredCardId(null);
    setSelectedCardId(null);
    setSimMinute(Math.min(1439, effectiveTimeRules.day_dep_min + 35));
    // Always auto-play live trucks immediately on entering Result Mode (no manual Play click required!)
    setSimPlaying(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isResult, resultView?.scenario.id]);
  const svgRef = useRef<SVGSVGElement | null>(null);
  const [tool, setTool] = useState<StudioTool>('select');
  const [selected, setSelected] = useState<{ kind: 'hub' | 'stop'; id: string } | null>(null);
  const [activeHubId, setActiveHubId] = useState<string>(network.hubs[0]?.id ?? 'H01');
  const [showPairs, setShowPairs] = useState(false);

  // Camera pan & zoom (world units ≈ km; zoom=2.1 px per km feels spacious at 1440×900)
  const [zoom, setZoom] = useState(2.2);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [viewSize, setViewSize] = useState({ w: 1440, h: 760 });

  // Inline distance editor right on a route midpoint
  const [editingEdgeStopId, setEditingEdgeStopId] = useState<string | null>(null);
  const [edgeDraftVal, setEdgeDraftVal] = useState('');
  const edgeOpenedAtRef = useRef<number>(0);

  // Pointer drag state
  const dragRef = useRef<
    | null
    | { type: 'pan'; startX: number; startY: number; origPanX: number; origPanY: number }
    | { type: 'stop'; id: string; startX: number; startY: number; origX: number; origY: number }
    | { type: 'hub'; id: string; startX: number; startY: number; origX: number; origY: number; childOrig: Array<{ id: string; x: number; y: number }> }
  >(null);

  useEffect(() => {
    if (!network.hubs.some((h) => h.id === activeHubId) && network.hubs[0]) {
      setActiveHubId(network.hubs[0].id);
    }
    if (selected?.kind === 'hub' && !network.hubs.some((h) => h.id === selected.id)) setSelected(null);
    if (selected?.kind === 'stop' && !network.stops.some((s) => s.id === selected.id)) setSelected(null);
  }, [network.hubs, network.stops, activeHubId, selected]);

  // Track SVG container size
  useEffect(() => {
    const el = svgRef.current;
    if (!el) return;
    const obs = new ResizeObserver((entries) => {
      const r = entries[0]?.contentRect;
      if (r && r.width > 0 && r.height > 0) setViewSize({ w: r.width, h: r.height });
    });
    obs.observe(el);
    return () => obs.disconnect();
  }, []);

  const fitView = useCallback(() => {
    const pts = [...network.hubs, ...network.stops];
    if (!pts.length) {
      setPan({ x: 0, y: 0 });
      setZoom(2.2);
      return;
    }
    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    for (const p of pts) {
      minX = Math.min(minX, p.x);
      maxX = Math.max(maxX, p.x);
      minY = Math.min(minY, p.y);
      maxY = Math.max(maxY, p.y);
    }
    const cx = (minX + maxX) / 2;
    const cy = (minY + maxY) / 2;
    const spanX = Math.max(180, maxX - minX + 180);
    const spanY = Math.max(160, maxY - minY + 160);
    const z = clamp(Math.min((viewSize.w - 220) / spanX, (viewSize.h - 140) / spanY), 0.42, 2.8);
    setZoom(z);
    setPan({ x: -cx * z, y: -cy * z });
  }, [network.hubs, network.stops, viewSize.w, viewSize.h]);

  useEffect(() => {
    if (fitKey > 0 && !isResult) {
      fitView();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fitKey]);

  const worldToScreen = useCallback(
    (wx: number, wy: number) => ({
      x: viewSize.w / 2 + pan.x + wx * zoom,
      y: viewSize.h / 2 + pan.y + wy * zoom,
    }),
    [viewSize.w, viewSize.h, pan.x, pan.y, zoom]
  );

  const screenToWorld = useCallback(
    (clientX: number, clientY: number) => {
      const rect = svgRef.current?.getBoundingClientRect();
      if (!rect) return { x: 0, y: 0 };
      const sx = clientX - rect.left;
      const sy = clientY - rect.top;
      return {
        x: (sx - viewSize.w / 2 - pan.x) / zoom,
        y: (sy - viewSize.h / 2 - pan.y) / zoom,
      };
    },
    [viewSize.w, viewSize.h, pan.x, pan.y, zoom]
  );

  const hubMap = useMemo(() => new Map(network.hubs.map((h) => [h.id, h])), [network.hubs]);

  // Determine coordinates to display in Result Mode:
  // Preserve exact user-drawn layout if current network matches the solved scenario;
  // otherwise use optTopo coordinates cleanly (e.g., when inspecting builtin SynLinehaul-30D).
  const displayGraph = useMemo(() => {
    if (!resultView || !resultView.optTopo) {
      return {
        hubs: network.hubs.map((h) => ({ id: h.id, name: h.name, x: h.x, y: h.y })),
        stops: network.stops.map((s) => ({
          id: s.id,
          hub_id: s.hub_id,
          name: s.name,
          x: s.x,
          y: s.y,
          distance_km: s.distance_km,
          actual_cages: s.am_cages,
        })),
      };
    }
    const topo = resultView.optTopo;
    const netStopMap = new Map(network.stops.map((s) => [s.id, s]));
    const netHubMap = new Map(network.hubs.map((h) => [h.id, h]));
    const allMatch =
      topo.hubs.length > 0 &&
      topo.hubs.every((h) => netHubMap.has(h.id)) &&
      topo.stops.every((s) => netStopMap.has(s.id));

    if (allMatch) {
      return {
        hubs: topo.hubs.map((h) => {
          const nh = netHubMap.get(h.id)!;
          return { id: h.id, name: h.name || nh.name, x: nh.x, y: nh.y };
        }),
        stops: topo.stops.map((s) => {
          const ns = netStopMap.get(s.id)!;
          return {
            id: s.id,
            hub_id: s.hub,
            name: s.name || ns.name,
            x: ns.x,
            y: ns.y,
            distance_km: s.km,
            actual_cages: s.actual_cages ?? 0,
          };
        }),
      };
    }

    // Separate scenario (e.g. builtin 10-hub SynLinehaul-30D): map to world coords centered at (0,0)
    return {
      hubs: topo.hubs.map((h) => ({
        id: h.id,
        name: h.name || h.id,
        x: (h.x - 500) * 0.85,
        y: (h.y - 320) * 0.85,
      })),
      stops: topo.stops.map((s) => ({
        id: s.id,
        hub_id: s.hub,
        name: s.name && s.name !== s.id ? s.name : s.id,
        x: (s.x - 500) * 0.85,
        y: (s.y - 320) * 0.85,
        distance_km: s.km,
        actual_cages: s.actual_cages ?? 0,
      })),
    };
  }, [resultView, network.hubs, network.stops]);

  const displayHubMap = useMemo(() => new Map(displayGraph.hubs.map((h) => [h.id, h])), [displayGraph.hubs]);
  const displayStopMap = useMemo(() => new Map(displayGraph.stops.map((s) => [s.id, s])), [displayGraph.stops]);

  const savingsData = useMemo(
    () =>
      resultView && resultView.optTopo
        ? buildRouteTransformCards(resultView.optTopo, resultView.baseTopo, resultView.scenario.physics)
        : null,
    [resultView]
  );

  // Single active wave displayed on the canvas so Day & Night static pills NEVER collide with moving trucks
  const activeWaveSlot: 1 | 2 = useMemo(() => {
    if (resultView?.slot === 1) return 1;
    if (resultView?.slot === 2) return 2;
    const focusCardId = hoveredCardId ?? selectedCardId;
    if (focusCardId && savingsData) {
      const match = savingsData.cards.find((c) => c.id === focusCardId);
      if (match) return match.slot === 2 ? 2 : 1;
    }
    return simMinute >= effectiveTimeRules.night_dep_min - 30 ||
      simMinute < effectiveTimeRules.day_dep_min - 30
      ? 2
      : 1;
  }, [resultView?.slot, hoveredCardId, selectedCardId, savingsData, simMinute, effectiveTimeRules]);

  // Live 24-hour requestAnimationFrame simulation loop with smart idle-hour warp
  useEffect(() => {
    if (!isResult || !simPlaying || !savingsData) return;
    const routesNow =
      resultView?.compareView === 'baseline' ? savingsData.baseRoutes : savingsData.optRoutes;
    let rafId = 0;
    let lastTs = performance.now();

    const tick = (now: number) => {
      const dtSec = Math.min(0.1, (now - lastTs) / 1000);
      lastTs = now;
      setSimMinute((prev) => {
        const hasActive = routesNow.some(
          (r) =>
            (prev >= r.depMin && prev <= r.returnMin) ||
            (prev + 1440 >= r.depMin && prev + 1440 <= r.returnMin)
        );
        const minPerSec = (hasActive ? 22 : 115) * simSpeed;
        let next = prev + dtSec * minPerSec;
        if (resultView?.slot === 1) {
          const lo = Math.max(0, effectiveTimeRules.day_dep_min - 10);
          const hi = Math.min(1080, effectiveTimeRules.day_sla_min + 120);
          if (next > hi || next < lo) next = lo;
        } else if (resultView?.slot === 2) {
          const lo = Math.max(720, effectiveTimeRules.night_dep_min - 10);
          const hi = Math.min(1439, effectiveTimeRules.night_sla_min + 120);
          if (next > hi || next < lo) next = lo;
        } else {
          if (next >= 1440) next = next % 1440;
        }
        return next;
      });
      rafId = window.requestAnimationFrame(tick);
    };
    rafId = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(rafId);
  }, [isResult, simPlaying, simSpeed, savingsData, resultView?.compareView, resultView?.slot, effectiveTimeRules]);

  // Compute live truck states along every active route for the current simMinute
  const liveRoutePositions = useMemo(() => {
    const map = new Map<
      string,
      {
        x: number;
        y: number;
        vx: number;
        phase: 'outbound' | 'unloading' | 'return';
        unloadingStopId?: string;
      }
    >();
    if (!isResult || !savingsData) return map;
    const routesNow = (
      resultView?.compareView === 'baseline' ? savingsData.baseRoutes : savingsData.optRoutes
    ).filter((r) => r.slot === activeWaveSlot);

    const evalQuad = (
      p0: { x: number; y: number },
      c: { x: number; y: number },
      p1: { x: number; y: number },
      t: number
    ) => {
      const mt = 1 - t;
      const x = mt * mt * p0.x + 2 * mt * t * c.x + t * t * p1.x;
      const y = mt * mt * p0.y + 2 * mt * t * c.y + t * t * p1.y;
      const vx = 2 * mt * (c.x - p0.x) + 2 * t * (p1.x - c.x);
      return { x, y, vx };
    };

    for (const r of routesNow) {
      let curMin = simMinute;
      if (!(curMin >= r.depMin && curMin <= r.returnMin)) {
        if (curMin + 1440 >= r.depMin && curMin + 1440 <= r.returnMin) {
          curMin = curMin + 1440;
        } else {
          continue;
        }
      }
      const h = displayHubMap.get(r.hub);
      if (!h) continue;
      const pts = r.stops.map((sid) => displayStopMap.get(sid)).filter(Boolean);
      if (!pts.length) continue;

      const hPt = worldToScreen(h.x, h.y);
      const sPts = pts.map((s) => ({ id: s!.id, ...worldToScreen(s!.x, s!.y) }));

      // Check unloading windows first
      let found = false;
      for (let i = 0; i < r.stopEtas.length && i < sPts.length; i++) {
        const eta = r.stopEtas[i];
        const prevFin = i === 0 ? r.depMin : r.stopEtas[i - 1].finish_min;
        if (curMin >= prevFin && curMin < eta.arrive_min) {
          const t = Math.max(0, Math.min(1, (curMin - prevFin) / Math.max(1, eta.arrive_min - prevFin)));
          if (i === 0 && sPts.length === 1) {
            map.set(r.id, {
              x: hPt.x + (sPts[0].x - hPt.x) * t,
              y: hPt.y + (sPts[0].y - hPt.y) * t,
              vx: sPts[0].x - hPt.x,
              phase: 'outbound',
            });
          } else {
            const p0 = i === 0 ? hPt : sPts[i - 1];
            const p1 = sPts[i];
            const mx = (p0.x + p1.x) / 2;
            const my = (p0.y + p1.y) / 2;
            const dx = p1.x - p0.x;
            const dy = p1.y - p0.y;
            const len = Math.max(1, Math.hypot(dx, dy));
            const ctrl = i === 0 ? { x: mx, y: my - 22 } : { x: mx + (-dy / len) * 28, y: my + (dx / len) * 28 };
            const pos = evalQuad(p0, ctrl, p1, t);
            map.set(r.id, { x: pos.x, y: pos.y, vx: pos.vx, phase: 'outbound' });
          }
          found = true;
          break;
        }
        if (curMin >= eta.arrive_min && curMin <= eta.finish_min) {
          map.set(r.id, {
            x: sPts[i].x,
            y: sPts[i].y,
            vx: sPts[i].x - hPt.x,
            phase: 'unloading',
            unloadingStopId: sPts[i].id,
          });
          found = true;
          break;
        }
      }
      if (!found) {
        const lastEta = r.stopEtas[r.stopEtas.length - 1];
        const lastPt = sPts[sPts.length - 1];
        const startRet = lastEta ? lastEta.finish_min : r.depMin;
        const t = Math.max(0, Math.min(1, (curMin - startRet) / Math.max(1, r.returnMin - startRet)));
        map.set(r.id, {
          x: lastPt.x + (hPt.x - lastPt.x) * t,
          y: lastPt.y + (hPt.y - lastPt.y) * t,
          vx: hPt.x - lastPt.x,
          phase: 'return',
        });
      }
    }
    return map;
  }, [isResult, savingsData, resultView?.compareView, activeWaveSlot, simMinute, displayHubMap, displayStopMap, worldToScreen]);

  // Live arrival stamp per stop based on current simMinute
  const liveStopStatus = useMemo(() => {
    const out = new Map<string, { label: string; color: string; bg: string; isLate: boolean; unloading: boolean }>();
    if (!isResult || !savingsData) return out;
    const routesNow = (
      resultView?.compareView === 'baseline' ? savingsData.baseRoutes : savingsData.optRoutes
    ).filter((r) => r.slot === activeWaveSlot);

    for (const r of routesNow) {
      const live = liveRoutePositions.get(r.id);
      for (const eta of r.stopEtas) {
        if (live?.phase === 'unloading' && live.unloadingStopId === eta.stop_id) {
          out.set(eta.stop_id, {
            label: '卸货中',
            color: '#0284c7',
            bg: 'rgba(2,132,199,0.14)',
            isLate: false,
            unloading: true,
          });
        } else if (simMinute >= eta.finish_min || simMinute + 1440 >= eta.finish_min) {
          const sameWave =
            (r.slot === 1 && simMinute >= eta.finish_min && simMinute < effectiveTimeRules.night_dep_min - 15) ||
            (r.slot === 2 && (simMinute >= eta.finish_min || simMinute < effectiveTimeRules.day_dep_min - 15));
          if (!sameWave) continue;
          const isLate = eta.late_min > 0;
          const tight = !isLate && eta.sla_min - eta.finish_min < 15;
          out.set(eta.stop_id, {
            label: isLate
              ? `${fmtClock(eta.finish_min)} 迟到+${eta.late_min}分`
              : tight
              ? `${fmtClock(eta.finish_min)} 紧贴`
              : `${fmtClock(eta.finish_min)} 准点`,
            color: isLate ? '#dc2626' : tight ? '#d97706' : '#059669',
            bg: isLate ? 'rgba(220,38,38,0.12)' : tight ? 'rgba(217,119,6,0.12)' : 'rgba(5,150,105,0.1)',
            isLate,
            unloading: false,
          });
        }
      }
    }
    return out;
  }, [isResult, savingsData, resultView?.compareView, activeWaveSlot, liveRoutePositions, simMinute, effectiveTimeRules]);

  // Exact single-wave cages per stop so 24h mode never shows doubled AM+PM cages alongside 1 wave's trucks
  const activeWaveStopCages = useMemo(() => {
    const out = new Map<string, number>();
    if (!isResult || !savingsData) return out;
    const baseWave = savingsData.baseRoutes.filter((r) => r.slot === activeWaveSlot);
    if (baseWave.length > 0) {
      for (const r of baseWave) {
        if (r.stops.length === 1) {
          out.set(r.stops[0], (out.get(r.stops[0]) ?? 0) + r.totalCages);
        }
      }
      return out;
    }
    const optWave = savingsData.optRoutes.filter((r) => r.slot === activeWaveSlot);
    for (const r of optWave) {
      if (r.stops.length === 1) {
        out.set(r.stops[0], (out.get(r.stops[0]) ?? 0) + r.totalCages);
      }
    }
    return out;
  }, [isResult, savingsData, activeWaveSlot]);

  // Active-wave comparison summary for the instant top-left diff banner
  const activeWaveStats = useMemo(() => {
    if (!isResult || !savingsData) {
      return { optSerialCnt: 0, optSwapCnt: 0, baseOutTrucks: 0, cutOutTrucks: 0, waveSaving: 0 };
    }
    const optWave = savingsData.optRoutes.filter((r) => r.slot === activeWaveSlot);
    const baseWave = savingsData.baseRoutes.filter((r) => r.slot === activeWaveSlot);
    const optSerialCnt = optWave.filter((r) => r.isSerial).length;
    const optSwapCnt = optWave.filter(
      (r) => r.actionKind === 'swap_down' || r.actionKind === 'swap_up' || r.actionKind === 'fast_rescue'
    ).length;
    const baseOutTrucks = baseWave.reduce((s, r) => s + r.outsideCount, 0);
    const optOutTrucks = optWave.reduce((s, r) => s + r.outsideCount, 0);
    const cutOutTrucks = Math.max(0, baseOutTrucks - optOutTrucks);
    const baseCost = baseWave.reduce((s, r) => s + r.totalCost, 0);
    const optCost = optWave.reduce((s, r) => s + r.totalCost, 0);
    return {
      optSerialCnt,
      optSwapCnt,
      baseOutTrucks,
      cutOutTrucks,
      waveSaving: Math.round(baseCost - optCost),
    };
  }, [isResult, savingsData, activeWaveSlot]);

  // Pre-computed route geometries so SVG draws 4 strict Z-layers (trucks & badges NEVER clipped behind stop cards!)
  const canvasRouteRenderData = useMemo(() => {
    if (!isResult || !savingsData || !resultView) return [];
    const activeRoutes: MergedCanvasRoute[] =
      resultView.compareView === 'optimized' ? savingsData.optRoutes : savingsData.baseRoutes;
    const canvasRoutes = activeRoutes.filter((r) => r.slot === activeWaveSlot);
    const activeHighlightId = hoveredCardId ?? selectedCardId;

    const routeMatchesHighlight = (r: MergedCanvasRoute) => {
      if (!activeHighlightId) return true;
      if (r.id === activeHighlightId) return true;
      const targetCard = savingsData.cards.find((c) => c.id === activeHighlightId);
      if (!targetCard) return false;
      return r.stops.some((sid) => targetCard.stops.includes(sid));
    };

    return canvasRoutes
      .map((r, rIdx) => {
        const h = displayHubMap.get(r.hub);
        if (!h) return null;
        const pts = r.stops
          .map((sid) => displayStopMap.get(sid))
          .filter(Boolean)
          .map((s) => ({ id: s!.id, ...worldToScreen(s!.x, s!.y) }));
        if (!pts.length) return null;

        const hPt = worldToScreen(h.x, h.y);
        const inHubFilter = focusHub === 'ALL' || r.hub === focusHub;
        const matched = inHubFilter && routeMatchesHighlight(r);
        const dimmed = !inHubFilter || (activeHighlightId !== null && !matched);

        let d = '';
        let badgePos = { x: (hPt.x + pts[0].x) / 2, y: (hPt.y + pts[0].y) / 2 };
        if (pts.length === 1) {
          const p2 = pts[0];
          d = `M ${hPt.x} ${hPt.y} L ${p2.x} ${p2.y}`;
          badgePos = { x: hPt.x + (p2.x - hPt.x) * 0.54, y: hPt.y + (p2.y - hPt.y) * 0.54 };
        } else {
          const first = pts[0];
          const cx1 = (hPt.x + first.x) / 2;
          const cy1 = (hPt.y + first.y) / 2 - 22;
          d = `M ${hPt.x} ${hPt.y} Q ${cx1.toFixed(1)} ${cy1.toFixed(1)}, ${first.x} ${first.y}`;
          for (let i = 1; i < pts.length; i++) {
            const prev = pts[i - 1];
            const cur = pts[i];
            const mx = (prev.x + cur.x) / 2;
            const my = (prev.y + cur.y) / 2;
            const dx = cur.x - prev.x;
            const dy = cur.y - prev.y;
            const len = Math.max(1, Math.hypot(dx, dy));
            const ctrlX = mx + (-dy / len) * 28;
            const ctrlY = my + (dx / len) * 28;
            d += ` Q ${ctrlX.toFixed(1)} ${ctrlY.toFixed(1)}, ${cur.x} ${cur.y}`;
            if (i === 1) {
              badgePos = { x: 0.25 * prev.x + 0.5 * ctrlX + 0.25 * cur.x, y: 0.25 * prev.y + 0.5 * ctrlY + 0.25 * cur.y };
            }
          }
        }

        const isExplicitlyFocused = activeHighlightId !== null && matched;
        const showPill =
          !dimmed &&
          (isExplicitlyFocused ||
            (liveRoutePositions.size === 0 && (focusHub !== 'ALL' || displayGraph.stops.length <= 14)));
        const pillW = Math.max(84, r.badgeText.length * 9.5 + 46);
        const isDashed = r.hasOutside || r.actionKind === 'outside';

        return { r, rIdx, pts, d, badgePos, dimmed, matched, isExplicitlyFocused, showPill, pillW, isDashed, activeHighlightId };
      })
      .filter((x): x is NonNullable<typeof x> => x !== null);
  }, [
    isResult,
    savingsData,
    resultView,
    activeWaveSlot,
    hoveredCardId,
    selectedCardId,
    displayHubMap,
    displayStopMap,
    displayGraph.stops.length,
    focusHub,
    worldToScreen,
    liveRoutePositions.size,
  ]);

  // Smoothly auto-fit camera when entering Result Mode or switching Hub Focus
  const focusHubView = useCallback(
    (hid: string) => {
      setFocusHub(hid);
      const targetHubs = hid === 'ALL' ? displayGraph.hubs : displayGraph.hubs.filter((h) => h.id === hid);
      const targetStops = hid === 'ALL' ? displayGraph.stops : displayGraph.stops.filter((s) => s.hub_id === hid);
      const pts = [...targetHubs, ...targetStops];
      if (!pts.length) return;
      let minX = Infinity;
      let maxX = -Infinity;
      let minY = Infinity;
      let maxY = -Infinity;
      for (const p of pts) {
        minX = Math.min(minX, p.x);
        maxX = Math.max(maxX, p.x);
        minY = Math.min(minY, p.y);
        maxY = Math.max(maxY, p.y);
      }
      const cx = (minX + maxX) / 2;
      const cy = (minY + maxY) / 2;
      const spanX = Math.max(160, maxX - minX + 110);
      const spanY = Math.max(150, maxY - minY + 110);
      const availW = Math.max(460, viewSize.w - 390);
      const availH = Math.max(360, viewSize.h - 150);
      const z = clamp(Math.min(availW / spanX, availH / spanY), 0.44, 2.5);
      setZoom(z);
      // Center inside left area leaving room for right 346px panel
      setPan({ x: -cx * z - 165, y: -cy * z + 6 });
    },
    [displayGraph.hubs, displayGraph.stops, viewSize.w, viewSize.h]
  );

  useEffect(() => {
    if (isResult && resultView?.optTopo) {
      focusHubView('ALL');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isResult, resultView?.scenario.id]);

  const setStopExactDistance = (stopId: string, rawKm: number) => {
    const km = clamp(Math.round(rawKm || 15), 15, 360);
    const nextStops = network.stops.map((s) => {
      if (s.id !== stopId) return s;
      const h = hubMap.get(s.hub_id);
      if (!h) return { ...s, distance_km: km, distance_pinned: true };
      const dx = s.x - h.x;
      const dy = s.y - h.y;
      const curDist = Math.hypot(dx, dy);
      const targetRadius = km / 1.12;
      const nx = curDist > 1 ? h.x + (dx / curDist) * targetRadius : h.x + targetRadius;
      const ny = curDist > 1 ? h.y + (dy / curDist) * targetRadius : h.y;
      return {
        ...s,
        distance_km: km,
        distance_pinned: true,
        x: Math.round(nx * 10) / 10,
        y: Math.round(ny * 10) / 10,
      };
    });
    onChangeNetwork({ ...network, stops: nextStops });
  };

  const handleStagePointerDown = (e: React.PointerEvent<SVGSVGElement>) => {
    if ((e.target as Element).getAttribute('data-role') !== 'stage-bg') return;

    if (tool === 'add-hub') {
      if (network.hubs.length >= 10) return;
      const pt = screenToWorld(e.clientX, e.clientY);
      const id = nextHubId(network.hubs);
      const newHub: CustomHubSpec = {
        id,
        name: `区域中心 ${network.hubs.length + 1}`,
        x: Math.round(pt.x),
        y: Math.round(pt.y),
        large_fleet: 12,
        small_fleet: 8,
      };
      onChangeNetwork({ ...network, hubs: [...network.hubs, newHub] });
      setActiveHubId(id);
      setSelected({ kind: 'hub', id });
      setTool('select');
      return;
    }

    if (tool === 'add-stop') {
      const targetHub = hubMap.get(activeHubId) ?? network.hubs[0];
      if (!targetHub) return;
      const pt = screenToWorld(e.clientX, e.clientY);
      const id = nextStopId(targetHub.id, network.stops);
      const dist = roadKm(targetHub.x, targetHub.y, pt.x, pt.y);
      const seq = network.stops.filter((s) => s.hub_id === targetHub.id).length + 1;
      const newStop: CustomStopSpec = {
        id,
        hub_id: targetHub.id,
        name: `新站点 ${seq}`,
        x: Math.round(pt.x),
        y: Math.round(pt.y),
        distance_km: dist,
        vehicle_type: dist >= 95 ? '30T' : '14T',
        am_cages: dist >= 95 ? 64 : 38,
        pm_cages: dist >= 95 ? 70 : 42,
        frequency: '每日',
        peak_multiplier: 1.8,
      };
      onChangeNetwork({ ...network, stops: [...network.stops, newStop] });
      setSelected({ kind: 'stop', id });
      setTool('select');
      return;
    }

    // Pan empty stage
    setEditingEdgeStopId(null);
    setSelected(null);
    dragRef.current = {
      type: 'pan',
      startX: e.clientX,
      startY: e.clientY,
      origPanX: pan.x,
      origPanY: pan.y,
    };
    (e.currentTarget as Element).setPointerCapture(e.pointerId);
  };

  const handlePointerMove = (e: React.PointerEvent<SVGSVGElement>) => {
    const drag = dragRef.current;
    if (!drag) return;
    const dxPx = e.clientX - drag.startX;
    const dyPx = e.clientY - drag.startY;
    if (drag.type === 'pan') {
      setPan({ x: drag.origPanX + dxPx, y: drag.origPanY + dyPx });
      return;
    }
    const dxW = dxPx / zoom;
    const dyW = dyPx / zoom;
    if (drag.type === 'stop') {
      onChangeNetwork({
        ...network,
        stops: network.stops.map((s) => {
          if (s.id !== drag.id) return s;
          const h = hubMap.get(s.hub_id);
          const nx = Math.round((drag.origX + dxW) * 10) / 10;
          const ny = Math.round((drag.origY + dyW) * 10) / 10;
          const km = h ? roadKm(h.x, h.y, nx, ny) : s.distance_km;
          return { ...s, x: nx, y: ny, distance_km: km, distance_pinned: false };
        }),
      });
      return;
    }
    if (drag.type === 'hub') {
      const childMap = new Map(drag.childOrig.map((c) => [c.id, c]));
      onChangeNetwork({
        ...network,
        hubs: network.hubs.map((h) =>
          h.id === drag.id ? { ...h, x: Math.round(drag.origX + dxW), y: Math.round(drag.origY + dyW) } : h
        ),
        stops: network.stops.map((s) => {
          const orig = childMap.get(s.id);
          return orig ? { ...s, x: Math.round(orig.x + dxW), y: Math.round(orig.y + dyW) } : s;
        }),
      });
    }
  };

  const handlePointerUp = () => {
    dragRef.current = null;
  };

  const handleWheel = (e: React.WheelEvent<SVGSVGElement>) => {
    e.preventDefault();
    const factor = e.deltaY < 0 ? 1.1 : 0.91;
    setZoom((z) => clamp(z * factor, 0.38, 3.2));
  };

  const selectedHub = selected?.kind === 'hub' ? hubMap.get(selected.id) ?? null : null;
  const selectedStop =
    selected?.kind === 'stop' ? network.stops.find((s) => s.id === selected.id) ?? null : null;

  const commitEdgeEdit = (force = false) => {
    if (!editingEdgeStopId) return;
    if (!force && performance.now() - edgeOpenedAtRef.current < 160) return;
    const val = Number(edgeDraftVal);
    if (Number.isFinite(val) && val > 0) {
      setStopExactDistance(editingEdgeStopId, val);
    }
    setEditingEdgeStopId(null);
  };

  const updatePairOverride = (a: string, b: string, kmRaw: string) => {
    const rest = network.pair_distance_overrides.filter(
      (o) => !((o.from === a && o.to === b) || (o.from === b && o.to === a))
    );
    const val = Number(kmRaw);
    if (kmRaw.trim() !== '' && Number.isFinite(val) && val >= 10) {
      rest.push({ from: a, to: b, distance_km: Math.round(val) });
    }
    onChangeNetwork({ ...network, pair_distance_overrides: rest });
  };

  const getPairKm = (a: CustomStopSpec, b: CustomStopSpec) => {
    const ov = network.pair_distance_overrides.find(
      (o) => (o.from === a.id && o.to === b.id) || (o.from === b.id && o.to === a.id)
    );
    return {
      km: ov ? ov.distance_km : roadKm(a.x, a.y, b.x, b.y),
      pinned: Boolean(ov),
    };
  };

  const quickAddStopForHub = (hub: CustomHubSpec) => {
    const seq = network.stops.filter((s) => s.hub_id === hub.id).length;
    const ang = -Math.PI / 3 + seq * 0.92;
    const rad = 88 + (seq % 3) * 18;
    const id = nextStopId(hub.id, network.stops);
    const sx = Math.round(hub.x + rad * Math.cos(ang));
    const sy = Math.round(hub.y + rad * Math.sin(ang));
    const newStop: CustomStopSpec = {
      id,
      hub_id: hub.id,
      name: `新站点 ${seq + 1}`,
      x: sx,
      y: sy,
      distance_km: roadKm(hub.x, hub.y, sx, sy),
      vehicle_type: seq % 3 === 2 ? '14T' : '30T',
      am_cages: seq % 3 === 2 ? 38 : 62,
      pm_cages: seq % 3 === 2 ? 42 : 68,
      frequency: '每日',
      peak_multiplier: 1.8,
    };
    onChangeNetwork({ ...network, stops: [...network.stops, newStop] });
    setSelected({ kind: 'stop', id });
  };

  const editingStop = editingEdgeStopId ? network.stops.find((s) => s.id === editingEdgeStopId) : null;
  const editingMidScreen = useMemo(() => {
    if (!editingStop) return null;
    const h = hubMap.get(editingStop.hub_id);
    if (!h) return null;
    const a = worldToScreen(h.x, h.y);
    const b = worldToScreen(editingStop.x, editingStop.y);
    return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
  }, [editingStop, hubMap, worldToScreen]);

  const anyWeightLimit = largeLimiting === 'weight' || smallLimiting === 'weight';
  const isMegaOverview = displayGraph.stops.length > 24 && focusHub === 'ALL' && zoom < 1.15;

  return (
    <div
      data-tour="canvas-stage"
      className="relative w-full overflow-hidden studio-dot-grid select-none"
      style={{ height: 'calc(100vh - 60px)' }}
    >
      {/* Active add-mode subtle hint chip */}
      {!isResult && tool !== 'select' && (
        <div className="absolute top-4 left-1/2 -translate-x-1/2 z-20 px-4 py-2 rounded-full border studio-floating-panel text-xs font-semibold flex items-center gap-2.5">
          <span
            className="w-2 h-2 rounded-full animate-pulse"
            style={{ backgroundColor: 'var(--accent-primary)' }}
          />
          {tool === 'add-hub'
            ? '点击画布任意空白位置，放置新中心'
            : `点击画布任意空白位置，为「${hubMap.get(activeHubId)?.name ?? activeHubId}」添加新站点`}
          <button
            onClick={() => setTool('select')}
            className="ml-1 text-[11px] px-2 py-0.5 rounded-full cursor-pointer"
            style={{ backgroundColor: 'var(--bg-subtle)', color: 'var(--text-secondary)' }}
          >
            取消
          </button>
        </div>
      )}

      {/* Active Wave & Live Before/After Diff Banner (Result Mode only) */}
      {isResult && resultView && (
        <div className="absolute top-[64px] left-4 z-20 pointer-events-none flex flex-col items-start gap-1.5">
          {resultView.compareView === 'optimized' ? (
            <div
              className="inline-flex flex-wrap items-center gap-2 px-3 py-1.5 rounded-full border studio-floating-panel text-[11px] font-bold"
              style={{
                backgroundColor: activeWaveSlot === 1 ? 'rgba(255,251,235,0.94)' : 'rgba(238,242,255,0.94)',
                borderColor: activeWaveSlot === 1 ? 'rgba(245,158,11,0.38)' : 'rgba(99,102,241,0.38)',
                color: activeWaveSlot === 1 ? '#b45309' : '#4338ca',
              }}
            >
              <span>
                {activeWaveSlot === 1
                  ? '☀️ 白班'
                  : `🌙 夜班 ${Math.round(effectiveTimeRules.night_congestion * 100)}%`}
              </span>
              <span className="h-3 w-px opacity-30" style={{ backgroundColor: 'currentColor' }} />
              <span className="tabular-nums" style={{ color: 'var(--text-primary)' }}>
                串点 <strong style={{ color: '#0284c7' }}>{activeWaveStats.optSerialCnt}</strong> 组 · 换型{' '}
                <strong style={{ color: '#059669' }}>{activeWaveStats.optSwapCnt}</strong> 线 · 砍外包{' '}
                <strong style={{ color: '#059669' }}>{activeWaveStats.cutOutTrucks}</strong> 辆 · 本波省{' '}
                <strong style={{ color: '#059669' }}>¥{activeWaveStats.waveSaving.toLocaleString()}</strong>
              </span>
            </div>
          ) : (
            <div
              className="inline-flex flex-wrap items-center gap-2 px-3 py-1.5 rounded-full border studio-floating-panel text-[11px] font-bold"
              style={{
                backgroundColor: 'rgba(254,242,242,0.95)',
                borderColor: 'rgba(220,38,38,0.4)',
                color: '#b91c1c',
              }}
            >
              <span>⚠️ 固定班次痛点</span>
              <span className="h-3 w-px opacity-30" style={{ backgroundColor: 'currentColor' }} />
              <span className="tabular-nums">
                0 组串点 · 全部单站直发 · 爆仓外包 {activeWaveStats.baseOutTrucks} 辆
              </span>
            </div>
          )}

          {/* Tiny inline visual decoder so anyone immediately distinguishes 大/小/外/串点 */}
          <div
            className="inline-flex items-center gap-2 px-2.5 py-0.5 rounded-full border text-[10px] font-semibold"
            style={{
              backgroundColor: 'rgba(255,255,255,0.86)',
              borderColor: 'var(--border-hairline)',
              color: 'var(--text-secondary)',
            }}
          >
            <span><strong style={{ color: '#059669' }}>大</strong> 30T重卡</span>
            <span>·</span>
            <span><strong style={{ color: '#0891b2' }}>小</strong> 14T中卡</span>
            <span>·</span>
            <span><strong style={{ color: '#dc2626' }}>外</strong> 高价外包</span>
            <span>·</span>
            <span><strong style={{ color: '#0284c7' }}>蓝弧</strong> 串点合载</span>
          </div>
        </div>
      )}

      {/* Main Full-Bleed Interactive SVG Stage */}
      <svg
        ref={svgRef}
        className="w-full h-full block"
        style={{
          cursor: tool === 'select' ? 'grab' : 'crosshair',
        }}
        onPointerDown={handleStagePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerLeave={handlePointerUp}
        onWheel={handleWheel}
      >
        <defs>
          <radialGradient id="studio-hub-halo" cx="50%" cy="50%" r="50%">
            <stop offset="0%" stopColor="#0071e3" stopOpacity="0.22" />
            <stop offset="100%" stopColor="#0071e3" stopOpacity="0" />
          </radialGradient>
          <filter id="truck-shadow" x="-30%" y="-30%" width="160%" height="160%">
            <feDropShadow dx="0" dy="2" stdDeviation="2.5" floodColor="#0f172a" floodOpacity="0.22" />
          </filter>
          <pattern id="outsource-stripes" width="6" height="6" patternTransform="rotate(45 0 0)" patternUnits="userSpaceOnUse">
            <rect width="6" height="6" fill="#dc2626" />
            <line x1="0" y1="0" x2="0" y2="6" stroke="#fecaca" strokeWidth="2.2" />
          </pattern>
        </defs>

        {/* Transparent background hit target for panning / click-to-add */}
        <rect
          data-role="stage-bg"
          x="0"
          y="0"
          width={viewSize.w}
          height={viewSize.h}
          fill="transparent"
        />

        {/* LAYER 1 (Result Mode): Route paths, glow halos, flow dots & serial ①② markers */}
        {isResult &&
          canvasRouteRenderData.map(({ r, rIdx, pts, d, dimmed, matched, isDashed, activeHighlightId }) => (
            <g
              key={r.id}
              opacity={dimmed ? 0.14 : 1}
              className="cursor-pointer transition-opacity duration-200"
              onMouseEnter={() => {
                if (resultView!.compareView === 'optimized') setHoveredCardId(r.id);
              }}
              onMouseLeave={() => setHoveredCardId(null)}
              onClick={(e) => {
                e.stopPropagation();
                if (resultView!.compareView === 'optimized') {
                  setSelectedCardId((prev) => (prev === r.id ? null : r.id));
                }
              }}
            >
              {matched && (r.savingYuan > 0 || r.hasOutside || r.isSerial) && (
                <path
                  d={d}
                  fill="none"
                  stroke={r.color}
                  strokeWidth={r.isSerial ? 9 : 7.5}
                  strokeOpacity={r.isSerial ? 0.18 : 0.14}
                  strokeLinecap="round"
                />
              )}

              <path
                d={d}
                fill="none"
                stroke={r.color}
                strokeWidth={matched && activeHighlightId ? 4.2 : r.isSerial ? 3.8 : r.tripCount > 1 ? 3.2 : 2.5}
                strokeDasharray={isDashed ? '7 5' : undefined}
                strokeLinecap="round"
              />

              {!dimmed && (
                <circle r="3.2" fill={r.color} stroke="#ffffff" strokeWidth="1.2" className="route-flow-dot">
                  <animateMotion
                    dur={`${2.6 + (rIdx % 3) * 0.5}s`}
                    begin={`${(rIdx * 0.35) % 2}s`}
                    repeatCount="indefinite"
                    path={d}
                  />
                </circle>
              )}

              {r.isSerial &&
                pts.map((pt, si) => (
                  <g key={`${r.id}-seq-${si}`} transform={`translate(${pt.x - 16}, ${pt.y - 16})`}>
                    <circle r="8.5" fill={r.color} stroke="#ffffff" strokeWidth="1.6" />
                    <text y="3.2" textAnchor="middle" fontSize="9.5" fontWeight="800" fill="#ffffff">
                      {si + 1}
                    </text>
                  </g>
                ))}
            </g>
          ))}

        {/* EDIT MODE: Route edges + clickable distance pills */}
        {!isResult && network.stops.map((s) => {
          const h = hubMap.get(s.hub_id);
          if (!h) return null;
          const p1 = worldToScreen(h.x, h.y);
          const p2 = worldToScreen(s.x, s.y);
          const midX = (p1.x + p2.x) / 2;
          const midY = (p1.y + p2.y) / 2;
          const isSel = selected?.kind === 'stop' && selected.id === s.id;
          const color = s.vehicle_type === '30T' ? '#0071e3' : '#0ea5e9';

          return (
            <g key={`edge-${s.id}`}>
              <line
                x1={p1.x}
                y1={p1.y}
                x2={p2.x}
                y2={p2.y}
                stroke={isSel ? '#0071e3' : color}
                strokeOpacity={isSel ? 0.92 : 0.42}
                strokeWidth={isSel ? 3 : 2}
                strokeDasharray={s.frequency === '每日' ? undefined : '6 4'}
                strokeLinecap="round"
              />
              {/* Clickable distance badge right on the line (hidden in mega overview unless selected) */}
              {(!isMegaOverview || isSel) && (
              <g
                transform={`translate(${midX}, ${midY})`}
                className="cursor-pointer"
                onPointerDown={(e) => {
                  e.stopPropagation();
                }}
                onClick={(e) => {
                  e.stopPropagation();
                  edgeOpenedAtRef.current = performance.now();
                  setEditingEdgeStopId(s.id);
                  setEdgeDraftVal(String(s.distance_km));
                  setSelected({ kind: 'stop', id: s.id });
                }}
              >
                <rect
                  x="-26"
                  y="-11"
                  width="52"
                  height="22"
                  rx="11"
                  fill="var(--bg-surface)"
                  stroke={s.distance_pinned ? '#059669' : isSel ? '#0071e3' : 'var(--border-hairline)'}
                  strokeWidth={s.distance_pinned || isSel ? 1.5 : 1}
                />
                <text
                  y="3.5"
                  textAnchor="middle"
                  fontSize="10.5"
                  fontWeight="700"
                  fill={s.distance_pinned ? '#059669' : 'var(--text-primary)'}
                  className="tabular-nums"
                >
                  {s.distance_km}km
                </text>
              </g>
              )}
            </g>
          );
        })}

        {/* Stop nodes (shared coordinates between Edit & Result modes!) */}
        {displayGraph.stops.map((s) => {
          const p = worldToScreen(s.x, s.y);
          const editStop = !isResult ? network.stops.find((x) => x.id === s.id) ?? null : null;
          const isSel = !isResult && selected?.kind === 'stop' && selected.id === s.id;
          const cagesShow = isResult ? (activeWaveStopCages.get(s.id) ?? s.actual_cages) : (editStop?.am_cages ?? 0);
          const tons = ((cagesShow * (resultView?.scenario.physics?.cage_weight_kg ?? cageWeightKg)) / 1000).toFixed(1);
          const isLarge = editStop ? editStop.vehicle_type === '30T' : true;
          const badgeColor = isLarge ? '#0071e3' : '#0284c7';
          const inHubFilter = !isResult || focusHub === 'ALL' || s.hub_id === focusHub;
          const activeCard =
            isResult && savingsData
              ? savingsData.cards.find((c) => c.id === (hoveredCardId ?? selectedCardId)) ?? null
              : null;
          const touched = activeCard ? activeCard.stops.includes(s.id) : true;
          const stopDimmed = isResult && (!inHubFilter || (activeCard !== null && !touched));

          return (
            <g
              key={s.id}
              opacity={stopDimmed ? 0.2 : 1}
              transform={`translate(${p.x}, ${p.y})`}
              className={isResult ? 'cursor-pointer transition-opacity duration-200' : 'cursor-grab active:cursor-grabbing'}
              onPointerDown={(e) => {
                if (isResult) {
                  e.stopPropagation();
                  const cardMatch = savingsData?.cards.find((c) => c.stops.includes(s.id));
                  if (cardMatch) setSelectedCardId((prev) => (prev === cardMatch.id ? null : cardMatch.id));
                  return;
                }
                if (tool !== 'select' || !editStop) return;
                e.stopPropagation();
                setSelected({ kind: 'stop', id: s.id });
                setActiveHubId(s.hub_id);
                setEditingEdgeStopId(null);
                dragRef.current = {
                  type: 'stop',
                  id: s.id,
                  startX: e.clientX,
                  startY: e.clientY,
                  origX: editStop.x,
                  origY: editStop.y,
                };
                svgRef.current?.setPointerCapture(e.pointerId);
              }}
            >
              {isSel && (
                <circle r="24" fill="none" stroke="#0071e3" strokeOpacity="0.32" strokeWidth="5" />
              )}
              <circle r={isResult ? 9.5 : 13} fill="var(--bg-surface)" stroke={badgeColor} strokeWidth={isSel ? 3 : 2.2} />
              <circle r={isResult ? 3.5 : 4.5} fill={badgeColor} />

              {/* Crisp floating label capsule below stop (compact name chip in mega overview) */}
              {((!isResult && (!isMegaOverview || isSel)) || (isResult && (!isMegaOverview || (activeCard !== null && touched)))) && (() => {
                const editSla = !isResult && editStop ? estimateStopSla(editStop, effectiveTimeRules, unloadMin) : null;
                const liveSt = isResult ? liveStopStatus.get(s.id) : null;
                const slaDotColor = editSla
                  ? editSla.worstStatus === 'late'
                    ? '#dc2626'
                    : editSla.worstStatus === 'tight'
                    ? '#d97706'
                    : '#059669'
                  : null;
                const borderCol = liveSt?.isLate
                  ? '#dc2626'
                  : editSla?.worstStatus === 'late'
                  ? '#dc2626'
                  : isSel || (activeCard && touched)
                  ? '#0071e3'
                  : 'var(--border-hairline)';

                return (
                  <g transform={`translate(0, ${isResult ? 15 : 22})`}>
                    <rect
                      x="-58"
                      y="0"
                      width="116"
                      height={editSla || liveSt ? 44 : 32}
                      rx="10"
                      fill="var(--bg-surface)"
                      stroke={borderCol}
                      strokeWidth={liveSt?.isLate || editSla?.worstStatus === 'late' || isSel || (activeCard && touched) ? 1.7 : 1}
                    />
                    {slaDotColor && (
                      <circle cx="-44" cy="11" r="3.4" fill={slaDotColor} />
                    )}
                    <text y="13.5" textAnchor="middle" fontSize="10.8" fontWeight="700" fill="var(--text-primary)">
                      {s.name}
                    </text>
                    <text y="25.5" textAnchor="middle" fontSize="9.2" fill="var(--text-muted)" className="tabular-nums">
                      {isResult
                        ? `${cagesShow}笼(${tons}t) · ${s.distance_km}km`
                        : `早${editStop?.am_cages ?? 0}·晚${editStop?.pm_cages ?? 0}笼(${tons}t)`}
                    </text>
                    {editSla && (
                      <text
                        y="38"
                        textAnchor="middle"
                        fontSize="9"
                        fontWeight="700"
                        fill={slaDotColor ?? '#059669'}
                        className="tabular-nums"
                      >
                        {editSla.worstStatus === 'late'
                          ? `将超时 +${editSla.worstLateMin}分`
                          : editSla.worstStatus === 'tight'
                          ? `白${fmtClock(editSla.dayCur.finish)}·紧贴`
                          : `白${fmtClock(editSla.dayCur.finish)}·准点`}
                      </text>
                    )}
                    {liveSt && (
                      <text
                        y="38"
                        textAnchor="middle"
                        fontSize="8.9"
                        fontWeight="700"
                        fill={liveSt.color}
                        className="tabular-nums"
                      >
                        {liveSt.label}
                      </text>
                    )}
                  </g>
                );
              })()}
              {!isResult && isMegaOverview && !isSel && editStop && (() => {
                const editSla = estimateStopSla(editStop, effectiveTimeRules, unloadMin);
                const dotColor = editSla.worstStatus === 'late' ? '#dc2626' : editSla.worstStatus === 'tight' ? '#d97706' : '#059669';
                return (
                  <g transform="translate(0, 14)">
                    <rect
                      x="-32"
                      y="0"
                      width="64"
                      height="16"
                      rx="8"
                      fill="var(--bg-surface)"
                      fillOpacity="0.92"
                      stroke={editSla.worstStatus === 'late' ? '#dc2626' : 'var(--border-hairline)'}
                      strokeWidth="0.9"
                    />
                    <circle cx="-23" cy="8" r="2.6" fill={dotColor} />
                    <text x="4" y="11" textAnchor="middle" fontSize="8.2" fontWeight="700" fill="var(--text-primary)">
                      {s.name}
                    </text>
                  </g>
                );
              })()}
            </g>
          );
        })}

        {/* Hub nodes (shared coordinates between Edit & Result modes!) */}
        {displayGraph.hubs.map((h) => {
          const p = worldToScreen(h.x, h.y);
          const editHub = !isResult ? network.hubs.find((x) => x.id === h.id) ?? null : null;
          const isSel = !isResult && selected?.kind === 'hub' && selected.id === h.id;
          const isActive = !isResult && activeHubId === h.id;
          const stopCount = displayGraph.stops.filter((s) => s.hub_id === h.id).length;
          const hubDimmed = isResult && focusHub !== 'ALL' && focusHub !== h.id;

          return (
            <g
              key={h.id}
              opacity={hubDimmed ? 0.25 : 1}
              transform={`translate(${p.x}, ${p.y})`}
              className={isResult ? 'cursor-pointer transition-opacity duration-200' : 'cursor-grab active:cursor-grabbing'}
              onPointerDown={(e) => {
                if (isResult) {
                  e.stopPropagation();
                  focusHubView(focusHub === h.id ? 'ALL' : h.id);
                  return;
                }
                if (tool !== 'select' || !editHub) return;
                e.stopPropagation();
                setSelected({ kind: 'hub', id: h.id });
                setActiveHubId(h.id);
                setEditingEdgeStopId(null);
                dragRef.current = {
                  type: 'hub',
                  id: h.id,
                  startX: e.clientX,
                  startY: e.clientY,
                  origX: editHub.x,
                  origY: editHub.y,
                  childOrig: network.stops
                    .filter((s) => s.hub_id === h.id)
                    .map((s) => ({ id: s.id, x: s.x, y: s.y })),
                };
                svgRef.current?.setPointerCapture(e.pointerId);
              }}
            >
              <circle r="54" fill="url(#studio-hub-halo)" />
              {(isSel || isActive) && (
                <circle r="34" fill="none" stroke="#0071e3" strokeOpacity="0.28" strokeWidth="4" />
              )}
              <circle r="27" fill="#0071e3" stroke="#ffffff" strokeWidth="3.5" />
              <text y="-2" textAnchor="middle" fontSize="12" fontWeight="800" fill="#ffffff">
                {h.id}
              </text>
              <text y="12" textAnchor="middle" fontSize="8.8" fill="#dbeafe">
                {stopCount}站
              </text>

              <g transform="translate(0, 36)">
                <rect
                  x="-46"
                  y="0"
                  width="92"
                  height="22"
                  rx="11"
                  fill="var(--bg-surface)"
                  stroke="var(--border-hairline)"
                />
                <text y="14.5" textAnchor="middle" fontSize="11" fontWeight="700" fill="var(--text-primary)">
                  {h.name}
                </text>
              </g>
            </g>
          );
        })}

        {/* LAYER 4 (TOP-MOST in Result Mode): Route pills & 3 unmistakable truck silhouettes — ZERO clipping behind stop cards! */}
        {isResult &&
          canvasRouteRenderData.map(({ r, badgePos, dimmed, isExplicitlyFocused, showPill, pillW }) => {
            if (dimmed) return null;
            const live = liveRoutePositions.get(r.id);

            return (
              <g key={`top-${r.id}`} className="pointer-events-none">
                {showPill && (!live || isExplicitlyFocused) && (
                  <g
                    transform={`translate(${badgePos.x}, ${live && isExplicitlyFocused ? badgePos.y - 32 : badgePos.y})`}
                    opacity="0.96"
                    filter="url(#truck-shadow)"
                  >
                    <rect
                      x={-pillW / 2}
                      y="-11"
                      width={pillW}
                      height="22"
                      rx="11"
                      fill="var(--bg-surface)"
                      stroke={r.color}
                      strokeWidth="1.4"
                    />
                    <text y="3.5" textAnchor="middle" fontSize="9.5" fontWeight="700" fill={r.color} className="tabular-nums">
                      ×{r.tripCount} · {r.badgeText}
                    </text>
                  </g>
                )}

                {live && (() => {
                  const facingLeft = live.vx < -0.5;
                  const isRet = live.phase === 'return';
                  const isUnload = live.phase === 'unloading';
                  const isOut = r.hasOutside;
                  const isHeavy = !isOut && r.largeCount > 0 && r.smallCount === 0;
                  const isMixed = !isOut && r.largeCount > 0 && r.smallCount > 0;
                  const truckMark = isOut ? '外' : isHeavy ? '大' : isMixed ? '混' : '小';
                  const truckBadgeX = isOut ? 17 : isHeavy ? 18 : isMixed ? 16 : 13;

                  const truckLabel = isUnload
                    ? `卸货·${r.fleetSummary}`
                    : isRet
                    ? '返程回库'
                    : resultView!.compareView === 'baseline'
                    ? isOut
                      ? `${r.fleetSummary}·外包`
                      : r.hasUnderload
                      ? `${r.fleetSummary}·低载`
                      : `${r.fleetSummary}·直发`
                    : r.maxLateMin > 0
                    ? `${r.fleetSummary}·迟+${r.maxLateMin}m`
                    : r.isSerial
                    ? `串点·${r.fleetSummary}`
                    : r.actionKind === 'fast_rescue'
                    ? `快车·${r.fleetSummary}`
                    : r.actionKind === 'cut_outside'
                    ? `${r.fleetSummary}·0外包`
                    : r.actionKind === 'swap_down'
                    ? `换小·${r.fleetSummary}`
                    : r.actionKind === 'swap_up'
                    ? `换大·${r.fleetSummary}`
                    : `${r.fleetSummary}·${r.speedKmh}km/h`;

                  const labelW = Math.max(60, truckLabel.length * 7.6 + 16);

                  return (
                    <g
                      transform={`translate(${live.x.toFixed(1)}, ${live.y.toFixed(1)})${isMegaOverview && !isExplicitlyFocused ? ' scale(0.8)' : ''}`}
                      opacity={isRet ? 0.72 : 1}
                      filter="url(#truck-shadow)"
                    >
                      {isUnload && (
                        <circle r="21" fill="none" stroke={r.color} strokeWidth="2.5" className="unload-pulse-ring" />
                      )}

                      {/* Distinct truck silhouette per class (oriented along travel direction) */}
                      <g transform={facingLeft ? 'scale(-1.12, 1.12)' : 'scale(1.12)'}>
                        {isOut ? (
                          /* Emergency Outsourced Red Striped Truck (外) */
                          <g transform="translate(-15, -8)">
                            <rect x="-2" y="-1" width="34" height="17" rx="4.5" fill="#ffffff" stroke="#dc2626" strokeWidth="1.4" />
                            <rect x="0.5" y="1.5" width="19" height="10.8" rx="2" fill="url(#outsource-stripes)" />
                            <path d="M20 4 h5.2 l2.8 3.5 v4.8 h-8 z" fill="#dc2626" />
                            <rect x="21.5" y="5.5" width="3.5" height="2.7" rx="0.5" fill="#fef2f2" />
                            <circle cx="4.5" cy="13.2" r="2.2" fill="#0f172a" stroke="#ffffff" strokeWidth="0.8" />
                            <circle cx="15" cy="13.2" r="2.2" fill="#0f172a" stroke="#ffffff" strokeWidth="0.8" />
                            <circle cx="24" cy="13.2" r="2.2" fill="#0f172a" stroke="#ffffff" strokeWidth="0.8" />
                          </g>
                        ) : isHeavy ? (
                          /* 30T Heavy Semi-Trailer — Long Articulated Rig with 3 Wheels (大) */
                          <g transform="translate(-16, -8.5)">
                            <rect x="-2" y="-1" width="36" height="18" rx="4.5" fill="#ffffff" stroke={r.color} strokeWidth="1.3" />
                            <rect x="0.5" y="1.5" width="21" height="11.2" rx="2" fill={r.color} />
                            <rect x="21.5" y="9" width="2" height="2.5" fill="#475569" />
                            <path d="M23.2 4 h4.8 l2.5 3.4 v5.3 h-7.3 z" fill={r.color} opacity="0.92" />
                            <rect x="24.5" y="5.5" width="3.2" height="2.7" rx="0.5" fill="#e0f2fe" />
                            <circle cx="4.8" cy="13.8" r="2.2" fill="#0f172a" stroke="#ffffff" strokeWidth="0.8" />
                            <circle cx="16.5" cy="13.8" r="2.2" fill="#0f172a" stroke="#ffffff" strokeWidth="0.8" />
                            <circle cx="26.5" cy="13.8" r="2.2" fill="#0f172a" stroke="#ffffff" strokeWidth="0.8" />
                          </g>
                        ) : isMixed ? (
                          /* Mixed Fleet Rig (30T+14T 混) */
                          <g transform="translate(-14, -8)">
                            <rect x="-2" y="-1" width="32" height="17" rx="4.5" fill="#ffffff" stroke={r.color} strokeWidth="1.3" />
                            <rect x="0.5" y="1.5" width="17.5" height="10.8" rx="2" fill={r.color} />
                            <path d="M18.5 4 h4.8 l2.5 3.4 v4.9 h-7.3 z" fill={r.color} opacity="0.9" />
                            <rect x="19.8" y="5.5" width="3.2" height="2.7" rx="0.5" fill="#e0f2fe" />
                            <circle cx="4.5" cy="13.2" r="2.1" fill="#0f172a" stroke="#ffffff" strokeWidth="0.8" />
                            <circle cx="13.8" cy="13.2" r="2.1" fill="#0f172a" stroke="#ffffff" strokeWidth="0.8" />
                            <circle cx="22.2" cy="13.2" r="2.1" fill="#0f172a" stroke="#ffffff" strokeWidth="0.8" />
                          </g>
                        ) : (
                          /* 14T Nimble Short Box Truck — Compact 2 Wheels (小) */
                          <g transform="translate(-10.5, -7.5)">
                            <rect x="-2" y="-1" width="25" height="16" rx="4.5" fill="#ffffff" stroke={r.color} strokeWidth="1.3" />
                            <rect x="0.5" y="1.8" width="11.5" height="9.6" rx="2" fill={r.color} />
                            <path d="M12.2 4 h4.4 l2.4 3 v4.4 h-6.8 z" fill={r.color} opacity="0.92" />
                            <rect x="13.5" y="5.4" width="3" height="2.4" rx="0.5" fill="#e0f2fe" />
                            <circle cx="4.2" cy="12.4" r="2.1" fill="#0f172a" stroke="#ffffff" strokeWidth="0.8" />
                            <circle cx="15.4" cy="12.4" r="2.1" fill="#0f172a" stroke="#ffffff" strokeWidth="0.8" />
                          </g>
                        )}
                      </g>

                      {/* Upright Chinese class mark right inside the container (never flipped!) */}
                      <text
                        x={facingLeft ? (isHeavy ? 4.5 : isOut ? 3.5 : isMixed ? 3 : 2.8) : isHeavy ? -4.5 : isOut ? -3.5 : isMixed ? -3 : -2.8}
                        y="2"
                        textAnchor="middle"
                        fontSize="9.5"
                        fontWeight="900"
                        fill="#ffffff"
                        stroke={isOut ? '#991b1b' : 'none'}
                        strokeWidth={isOut ? 1.8 : 0}
                        paintOrder="stroke"
                      >
                        {truckMark}
                      </text>

                      {/* Upright ×N dispatch count badge perched right on the truck head! */}
                      <g transform={`translate(${facingLeft ? -truckBadgeX : truckBadgeX}, -13)`}>
                        <circle r="9.2" fill="#0f172a" stroke="#ffffff" strokeWidth="1.6" />
                        <text y="3.2" textAnchor="middle" fontSize="8.8" fontWeight="800" fill="#ffffff" className="tabular-nums">
                          ×{r.tripCount}
                        </text>
                      </g>

                      {/* Plain-Chinese action / fleet label pill below truck (hidden on unfocused trucks in mega national overview for zero clutter) */}
                      {(!isMegaOverview || isExplicitlyFocused) && (
                      <g transform="translate(0, 21)">
                        <rect
                          x={-labelW / 2}
                          y="-8"
                          width={labelW}
                          height="16"
                          rx="8"
                          fill="var(--bg-surface)"
                          stroke={r.color}
                          strokeWidth="1.15"
                        />
                        <text y="3.2" textAnchor="middle" fontSize="8.7" fontWeight="700" fill={r.color} className="tabular-nums">
                          {truckLabel}
                        </text>
                      </g>
                      )}
                    </g>
                  );
                })()}
              </g>
            );
          })}
      </svg>

      {/* Inline midpoint distance popover editor */}
      {editingStop && editingMidScreen && (
        <div
          className="absolute z-30 flex items-center gap-1.5 p-1.5 rounded-full border studio-floating-panel"
          style={{
            left: clamp(editingMidScreen.x - 74, 80, viewSize.w - 170),
            top: clamp(editingMidScreen.y - 20, 16, viewSize.h - 60),
          }}
          onPointerDown={(e) => e.stopPropagation()}
        >
          <input
            autoFocus
            type="number"
            min={15}
            max={360}
            value={edgeDraftVal}
            onChange={(e) => setEdgeDraftVal(e.target.value)}
            onBlur={() => commitEdgeEdit(false)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') commitEdgeEdit(true);
              if (e.key === 'Escape') setEditingEdgeStopId(null);
            }}
            className="w-16 px-2.5 py-1 rounded-full border text-xs font-bold text-center outline-none tabular-nums"
            style={{ borderColor: 'var(--accent-primary)', backgroundColor: 'var(--bg-surface)' }}
          />
          <span className="text-[11px] font-semibold pr-1" style={{ color: 'var(--text-secondary)' }}>
            km
          </span>
        </div>
      )}

      {/* Left Slim Floating Tool Dock (Edit Mode ONLY) */}
      {!isResult && (
      <div className="absolute left-4 top-1/2 -translate-y-1/2 z-20 flex flex-col gap-1.5 p-1.5 rounded-[22px] border studio-floating-panel">
        <button
          onClick={() => setTool('select')}
          title="选择与拖拽站点/中心"
          className="apple-press flex flex-col items-center justify-center w-[58px] h-[54px] rounded-[16px] gap-1 cursor-pointer transition-colors"
          style={{
            backgroundColor: tool === 'select' && activeDrawer === 'none' ? 'var(--accent-primary-soft)' : 'transparent',
            color: tool === 'select' && activeDrawer === 'none' ? 'var(--accent-primary)' : 'var(--text-secondary)',
          }}
        >
          <MousePointer2 className="w-[18px] h-[18px]" />
          <span className="text-[10px] font-semibold">选择拖拽</span>
        </button>

        <div data-tour="tool-add" className="flex flex-col gap-1.5">
          <button
            onClick={() => setTool((t) => (t === 'add-hub' ? 'select' : 'add-hub'))}
            title="点击画布新增中心"
            className="apple-press flex flex-col items-center justify-center w-[58px] h-[54px] rounded-[16px] gap-1 cursor-pointer transition-colors"
            style={{
              backgroundColor: tool === 'add-hub' ? 'var(--accent-primary)' : 'transparent',
              color: tool === 'add-hub' ? '#ffffff' : 'var(--text-secondary)',
            }}
          >
            <Building2 className="w-[18px] h-[18px]" />
            <span className="text-[10px] font-semibold">加中心</span>
          </button>

          <button
            onClick={() => setTool((t) => (t === 'add-stop' ? 'select' : 'add-stop'))}
            title="点击画布新增站点"
            className="apple-press flex flex-col items-center justify-center w-[58px] h-[54px] rounded-[16px] gap-1 cursor-pointer transition-colors"
            style={{
              backgroundColor: tool === 'add-stop' ? 'var(--accent-primary)' : 'transparent',
              color: tool === 'add-stop' ? '#ffffff' : 'var(--text-secondary)',
            }}
          >
            <MapPinPlus className="w-[18px] h-[18px]" />
            <span className="text-[10px] font-semibold">加站点</span>
          </button>
        </div>

        <div className="h-px mx-2 my-0.5" style={{ backgroundColor: 'var(--border-hairline)' }} />

        <button
          data-tour="tool-physics"
          onClick={onOpenPhysics}
          title="调整车型载重、容积、货重与策略"
          className="apple-press flex flex-col items-center justify-center w-[58px] h-[54px] rounded-[16px] gap-1 cursor-pointer transition-colors"
          style={{
            backgroundColor: activeDrawer === 'physics' ? 'var(--accent-primary-soft)' : 'transparent',
            color: activeDrawer === 'physics' ? 'var(--accent-primary)' : 'var(--text-secondary)',
          }}
        >
          <SlidersHorizontal className="w-[18px] h-[18px]" />
          <span className="text-[10px] font-semibold">车型时效</span>
        </button>

        <button
          onClick={onOpenLibrary}
          title="模板、Excel/CSV 导入与方案库"
          className="apple-press flex flex-col items-center justify-center w-[58px] h-[54px] rounded-[16px] gap-1 cursor-pointer transition-colors"
          style={{
            backgroundColor: activeDrawer === 'library' ? 'var(--accent-primary-soft)' : 'transparent',
            color: activeDrawer === 'library' ? 'var(--accent-primary)' : 'var(--text-secondary)',
          }}
        >
          <FolderOpen className="w-[18px] h-[18px]" />
          <span className="text-[10px] font-semibold">案例导入</span>
        </button>
      </div>
      )}

      {/* Result Mode Floating Overlay (Top compare bar + Right transformation cards + Bottom playback/hub bar) */}
      {isResult && resultView && savingsData && (
        <CanvasResultOverlay
          scenario={resultView.scenario}
          compareView={resultView.compareView}
          onChangeCompareView={resultView.onChangeCompareView}
          cards={savingsData.cards}
          shiftBaseCost={savingsData.shiftBaseCost}
          shiftOptCost={savingsData.shiftOptCost}
          shiftSaving={savingsData.shiftSaving}
          onTimePct={savingsData.onTimePct}
          lateRouteCount={savingsData.lateRouteCount}
          day={resultView.day}
          maxDays={resultView.maxDays}
          slot={resultView.slot}
          dayPlaying={resultView.playing}
          onChangeDay={resultView.onChangeDay}
          onChangeSlot={resultView.onChangeSlot}
          onToggleDayPlay={resultView.onTogglePlay}
          simMinute={simMinute}
          simPlaying={simPlaying}
          simSpeed={simSpeed}
          activeTruckCount={liveRoutePositions.size}
          activeWaveSlot={activeWaveSlot}
          timeRules={effectiveTimeRules}
          onChangeSimMinute={(m) => {
            setSimPlaying(false);
            setSimMinute(m);
          }}
          onJumpWave={(slotVal, targetMin) => {
            resultView.onChangeSlot(slotVal);
            setSimMinute(targetMin);
          }}
          onToggleSimPlay={() => setSimPlaying((p) => !p)}
          onCycleSimSpeed={() => setSimSpeed((s) => (s === 1 ? 2 : s === 2 ? 4 : 1))}
          hubs={resultView.optTopo?.hubs ?? []}
          focusHub={focusHub}
          onFocusHub={focusHubView}
          hoveredCardId={hoveredCardId}
          onHoverCard={setHoveredCardId}
          selectedCardId={selectedCardId}
          onSelectCard={setSelectedCardId}
          onExitResult={resultView.onExitResult}
          onOpenBillPage={resultView.onOpenBillPage}
          zoom={zoom}
          onZoomIn={() => setZoom((z) => clamp(z * 1.18, 0.38, 3.2))}
          onZoomOut={() => setZoom((z) => clamp(z * 0.85, 0.38, 3.2))}
          onFitView={() => focusHubView('ALL')}
        />
      )}

      {/* Empty Canvas Gentle CTA */}
      {network.stops.length === 0 && (
        <div className="absolute left-1/2 bottom-24 -translate-x-1/2 z-10 px-5 py-3 rounded-2xl border studio-floating-panel flex items-center gap-3 text-xs">
          <span style={{ color: 'var(--text-secondary)' }}>当前还没有站点，点击左侧「加站点」或在画布上放置你的第一条线路</span>
          {network.hubs[0] && (
            <button
              onClick={() => quickAddStopForHub(network.hubs[0])}
              className="apple-press px-3 py-1.5 rounded-full text-white font-semibold cursor-pointer"
              style={{ backgroundColor: 'var(--accent-primary)' }}
            >
              + 立即加 1 站
            </button>
          )}
        </div>
      )}

      {/* Right Contextual Floating Inspector — ONLY visible in Edit Mode when a hub/stop is selected */}
      {!isResult && (selectedHub || selectedStop) && activeDrawer === 'none' && (
        <div className="absolute right-4 top-4 z-20 w-[300px] max-h-[calc(100%-84px)] overflow-y-auto rounded-[22px] border p-4 space-y-3.5 studio-floating-panel">
          {selectedStop && (
            <>
              <div className="flex items-center justify-between gap-2">
                <div>
                  <div className="text-[10.5px] font-bold uppercase tracking-wide" style={{ color: 'var(--accent-primary)' }}>
                    线路站点 · {selectedStop.id}
                  </div>
                  <h3 className="text-[15px] font-bold">{selectedStop.name}</h3>
                </div>
                <button
                  onClick={() => setSelected(null)}
                  className="p-1.5 rounded-full hover:bg-black/5 cursor-pointer"
                  aria-label="关闭属性卡"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="space-y-2.5 text-xs">
                <label className="block space-y-1">
                  <span style={{ color: 'var(--text-muted)' }}>站点名称</span>
                  <input
                    value={selectedStop.name}
                    onChange={(e) =>
                      onChangeNetwork({
                        ...network,
                        stops: network.stops.map((s) => (s.id === selectedStop.id ? { ...s, name: e.target.value } : s)),
                      })
                    }
                    className="w-full px-3 py-1.5 rounded-xl border outline-none font-semibold"
                    style={{ borderColor: 'var(--border-hairline)', backgroundColor: 'var(--bg-surface)' }}
                  />
                </label>

                <label className="block space-y-1">
                  <span style={{ color: 'var(--text-muted)' }}>所属中心</span>
                  <select
                    value={selectedStop.hub_id}
                    onChange={(e) =>
                      onChangeNetwork({
                        ...network,
                        stops: network.stops.map((s) => (s.id === selectedStop.id ? { ...s, hub_id: e.target.value } : s)),
                      })
                    }
                    className="w-full px-3 py-1.5 rounded-xl border outline-none"
                    style={{ borderColor: 'var(--border-hairline)', backgroundColor: 'var(--bg-surface)' }}
                  >
                    {network.hubs.map((h) => (
                      <option key={h.id} value={h.id}>
                        {h.name} ({h.id})
                      </option>
                    ))}
                  </select>
                </label>

                {/* Exact Distance control */}
                <div className="p-3 rounded-2xl border space-y-2" style={{ backgroundColor: 'var(--bg-canvas)', borderColor: 'var(--border-hairline)' }}>
                  <div className="flex items-center justify-between">
                    <span className="font-semibold">中心到站点距离</span>
                    <div className="flex items-center gap-1">
                      <input
                        type="number"
                        min={15}
                        max={360}
                        value={selectedStop.distance_km}
                        onChange={(e) => setStopExactDistance(selectedStop.id, Number(e.target.value))}
                        className="w-16 px-2 py-0.5 rounded-lg border text-right font-bold tabular-nums outline-none"
                        style={{ borderColor: 'var(--border-hairline)', backgroundColor: 'var(--bg-surface)' }}
                      />
                      <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                        km
                      </span>
                    </div>
                  </div>
                  <input
                    type="range"
                    min={15}
                    max={300}
                    step={1}
                    value={Math.min(300, selectedStop.distance_km)}
                    onChange={(e) => setStopExactDistance(selectedStop.id, Number(e.target.value))}
                    className="apple-slider"
                  />
                </div>

                {/* Cargo volumes */}
                <div className="grid grid-cols-2 gap-2">
                  <label className="space-y-1">
                    <span style={{ color: 'var(--text-muted)' }}>早班日均 (笼)</span>
                    <input
                      type="number"
                      min={5}
                      max={300}
                      value={selectedStop.am_cages}
                      onChange={(e) =>
                        onChangeNetwork({
                          ...network,
                          stops: network.stops.map((s) =>
                            s.id === selectedStop.id ? { ...s, am_cages: clamp(Number(e.target.value) || 5, 5, 300) } : s
                          ),
                        })
                      }
                      className="w-full px-2.5 py-1.5 rounded-xl border font-bold tabular-nums outline-none"
                      style={{ borderColor: 'var(--border-hairline)', backgroundColor: 'var(--bg-surface)' }}
                    />
                    <div className="text-[10px]" style={{ color: 'var(--text-muted)' }}>
                      约 {((selectedStop.am_cages * cageWeightKg) / 1000).toFixed(1)} 吨
                    </div>
                  </label>
                  <label className="space-y-1">
                    <span style={{ color: 'var(--text-muted)' }}>晚班日均 (笼)</span>
                    <input
                      type="number"
                      min={5}
                      max={300}
                      value={selectedStop.pm_cages}
                      onChange={(e) =>
                        onChangeNetwork({
                          ...network,
                          stops: network.stops.map((s) =>
                            s.id === selectedStop.id ? { ...s, pm_cages: clamp(Number(e.target.value) || 5, 5, 300) } : s
                          ),
                        })
                      }
                      className="w-full px-2.5 py-1.5 rounded-xl border font-bold tabular-nums outline-none"
                      style={{ borderColor: 'var(--border-hairline)', backgroundColor: 'var(--bg-surface)' }}
                    />
                    <div className="text-[10px]" style={{ color: 'var(--text-muted)' }}>
                      约 {((selectedStop.pm_cages * cageWeightKg) / 1000).toFixed(1)} 吨
                    </div>
                  </label>
                </div>

                {/* Live Delivery SLA Deadlines & Fast-Truck Rescue Hint */}
                {(() => {
                  const slaEst = estimateStopSla(selectedStop, effectiveTimeRules, unloadMin);
                  const stColor =
                    slaEst.worstStatus === 'late'
                      ? '#dc2626'
                      : slaEst.worstStatus === 'tight'
                      ? '#d97706'
                      : '#059669';
                  return (
                    <div
                      className="p-3 rounded-2xl border space-y-2"
                      style={{
                        backgroundColor: slaEst.worstStatus === 'late' ? 'rgba(220,38,38,0.06)' : 'var(--bg-canvas)',
                        borderColor: slaEst.worstStatus === 'late' ? '#dc2626' : 'var(--border-hairline)',
                      }}
                    >
                      <div className="flex items-center justify-between">
                        <span className="font-semibold">配送时效截点（SLA）</span>
                        <span className="text-[10.5px] font-bold" style={{ color: stColor }}>
                          {slaEst.worstStatus === 'late'
                            ? `● 超时 +${slaEst.worstLateMin}分`
                            : slaEst.worstStatus === 'tight'
                            ? '● 时间紧贴'
                            : '● 预计准点'}
                        </span>
                      </div>

                      <div className="grid grid-cols-2 gap-2">
                        <label className="space-y-1">
                          <span className="text-[10px]" style={{ color: 'var(--text-muted)' }}>白班最晚送达</span>
                          <input
                            type="time"
                            value={minToTimeInput(slaEst.daySla)}
                            onChange={(e) =>
                              onChangeNetwork({
                                ...network,
                                stops: network.stops.map((s) =>
                                  s.id === selectedStop.id ? { ...s, day_sla_min: timeInputToMin(e.target.value, false) } : s
                                ),
                              })
                            }
                            className="w-full px-2 py-1 rounded-lg border text-[11px] font-bold tabular-nums outline-none"
                            style={{ borderColor: 'var(--border-hairline)', backgroundColor: 'var(--bg-surface)' }}
                          />
                        </label>
                        <label className="space-y-1">
                          <span className="text-[10px]" style={{ color: 'var(--text-muted)' }}>夜班最晚送达</span>
                          <input
                            type="time"
                            value={minToTimeInput(slaEst.nightSla)}
                            onChange={(e) =>
                              onChangeNetwork({
                                ...network,
                                stops: network.stops.map((s) =>
                                  s.id === selectedStop.id ? { ...s, night_sla_min: timeInputToMin(e.target.value, true) } : s
                                ),
                              })
                            }
                            className="w-full px-2 py-1 rounded-lg border text-[11px] font-bold tabular-nums outline-none"
                            style={{ borderColor: 'var(--border-hairline)', backgroundColor: 'var(--bg-surface)' }}
                          />
                        </label>
                      </div>

                      <div className="text-[10.5px] leading-relaxed tabular-nums space-y-0.5" style={{ color: 'var(--text-secondary)' }}>
                        <div>
                          白班卸毕：<strong>{fmtClock(slaEst.dayCur.finish)}</strong> · 夜班卸毕：<strong>{fmtClock(slaEst.nightCur.finish)}</strong>
                        </div>
                        {slaEst.worstStatus === 'late' && (
                          <div style={{ color: '#dc2626', fontWeight: 600 }}>
                            {selectedStop.vehicle_type === '30T' && slaEst.fastRescueSavedMin > 0
                              ? `大车预计迟到（罚¥${Math.max(slaEst.latePenaltyDay, slaEst.latePenaltyNight)}）；改快小车可提前 ${slaEst.fastRescueSavedMin} 分送达！`
                              : `当前距离与路况将超时 +${slaEst.worstLateMin} 分（预计罚 ¥${Math.max(slaEst.latePenaltyDay, slaEst.latePenaltyNight)}）`}
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })()}

                {/* Default vehicle & frequency */}
                <div className="grid grid-cols-2 gap-2">
                  <label className="space-y-1">
                    <span style={{ color: 'var(--text-muted)' }}>默认车型</span>
                    <select
                      value={selectedStop.vehicle_type}
                      onChange={(e) =>
                        onChangeNetwork({
                          ...network,
                          stops: network.stops.map((s) =>
                            s.id === selectedStop.id
                              ? { ...s, vehicle_type: e.target.value === '14T' ? '14T' : '30T' }
                              : s
                          ),
                        })
                      }
                      className="w-full px-2 py-1.5 rounded-xl border outline-none"
                      style={{ borderColor: 'var(--border-hairline)', backgroundColor: 'var(--bg-surface)' }}
                    >
                      <option value="30T">{largeName}</option>
                      <option value="14T">{smallName}</option>
                    </select>
                  </label>
                  <label className="space-y-1">
                    <span style={{ color: 'var(--text-muted)' }}>发车频次</span>
                    <select
                      value={selectedStop.frequency}
                      onChange={(e) =>
                        onChangeNetwork({
                          ...network,
                          stops: network.stops.map((s) =>
                            s.id === selectedStop.id
                              ? {
                                  ...s,
                                  frequency:
                                    e.target.value === '单日序' || e.target.value === '双日序'
                                      ? e.target.value
                                      : '每日',
                                }
                              : s
                          ),
                        })
                      }
                      className="w-full px-2 py-1.5 rounded-xl border outline-none"
                      style={{ borderColor: 'var(--border-hairline)', backgroundColor: 'var(--bg-surface)' }}
                    >
                      <option value="每日">每日发车</option>
                      <option value="单日序">隔日 (单日)</option>
                      <option value="双日序">隔日 (双日)</option>
                    </select>
                  </label>
                </div>

                {/* Per-stop peak multiplier */}
                <label className="block space-y-1">
                  <div className="flex justify-between">
                    <span style={{ color: 'var(--text-muted)' }}>大促高峰倍率</span>
                    <span className="font-bold tabular-nums">{selectedStop.peak_multiplier.toFixed(1)}×</span>
                  </div>
                  <input
                    type="range"
                    min={1.0}
                    max={3.0}
                    step={0.1}
                    value={selectedStop.peak_multiplier}
                    onChange={(e) =>
                      onChangeNetwork({
                        ...network,
                        stops: network.stops.map((s) =>
                          s.id === selectedStop.id ? { ...s, peak_multiplier: Number(e.target.value) } : s
                        ),
                      })
                    }
                    className="apple-slider"
                  />
                </label>

                {/* Collapsible stop-to-stop distance overrides */}
                <div className="pt-1 border-t" style={{ borderColor: 'var(--border-hairline)' }}>
                  <button
                    onClick={() => setShowPairs((v) => !v)}
                    className="w-full text-left text-[11.5px] font-semibold py-1 cursor-pointer flex items-center justify-between"
                    style={{ color: 'var(--text-secondary)' }}
                  >
                    <span>串点站点间距离微调</span>
                    <span>{showPairs ? '收起' : '展开'}</span>
                  </button>
                  {showPairs && (
                    <div className="space-y-1.5 pt-1">
                      {network.stops
                        .filter((other) => other.hub_id === selectedStop.hub_id && other.id !== selectedStop.id)
                        .slice(0, 4)
                        .map((other) => {
                          const info = getPairKm(selectedStop, other);
                          return (
                            <div key={other.id} className="flex items-center justify-between gap-2 text-[11px]">
                              <span className="truncate">至 {other.name}</span>
                              <div className="flex items-center gap-1 shrink-0">
                                <input
                                  type="number"
                                  min={10}
                                  max={400}
                                  value={info.km}
                                  onChange={(e) => updatePairOverride(selectedStop.id, other.id, e.target.value)}
                                  className="w-14 px-1.5 py-0.5 rounded-lg border text-right tabular-nums outline-none"
                                  style={{
                                    borderColor: info.pinned ? 'var(--accent-emerald)' : 'var(--border-hairline)',
                                    backgroundColor: 'var(--bg-surface)',
                                  }}
                                />
                                <span style={{ color: 'var(--text-muted)' }}>km</span>
                              </div>
                            </div>
                          );
                        })}
                    </div>
                  )}
                </div>

                <button
                  onClick={() => {
                    onChangeNetwork({
                      ...network,
                      stops: network.stops.filter((s) => s.id !== selectedStop.id),
                      pair_distance_overrides: network.pair_distance_overrides.filter(
                        (o) => o.from !== selectedStop.id && o.to !== selectedStop.id
                      ),
                    });
                    setSelected(null);
                  }}
                  className="apple-press w-full py-2 rounded-xl border text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer"
                  style={{ borderColor: 'var(--border-hairline)', color: 'var(--accent-rose)' }}
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  删除该站点
                </button>
              </div>
            </>
          )}

          {selectedHub && (
            <>
              <div className="flex items-center justify-between gap-2">
                <div>
                  <div className="text-[10.5px] font-bold uppercase tracking-wide" style={{ color: 'var(--accent-primary)' }}>
                    始发中心 · {selectedHub.id}
                  </div>
                  <h3 className="text-[15px] font-bold">{selectedHub.name}</h3>
                </div>
                <button
                  onClick={() => setSelected(null)}
                  className="p-1.5 rounded-full hover:bg-black/5 cursor-pointer"
                  aria-label="关闭属性卡"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="space-y-3 text-xs">
                <label className="block space-y-1">
                  <span style={{ color: 'var(--text-muted)' }}>中心名称</span>
                  <input
                    value={selectedHub.name}
                    onChange={(e) =>
                      onChangeNetwork({
                        ...network,
                        hubs: network.hubs.map((h) => (h.id === selectedHub.id ? { ...h, name: e.target.value } : h)),
                      })
                    }
                    className="w-full px-3 py-1.5 rounded-xl border outline-none font-semibold"
                    style={{ borderColor: 'var(--border-hairline)', backgroundColor: 'var(--bg-surface)' }}
                  />
                </label>

                <div className="grid grid-cols-2 gap-2">
                  <label className="space-y-1">
                    <span style={{ color: 'var(--text-muted)' }}>大车配车 (辆)</span>
                    <input
                      type="number"
                      min={4}
                      max={40}
                      value={selectedHub.large_fleet}
                      onChange={(e) =>
                        onChangeNetwork({
                          ...network,
                          hubs: network.hubs.map((h) =>
                            h.id === selectedHub.id ? { ...h, large_fleet: clamp(Number(e.target.value) || 4, 4, 40) } : h
                          ),
                        })
                      }
                      className="w-full px-2.5 py-1.5 rounded-xl border font-bold tabular-nums outline-none"
                      style={{ borderColor: 'var(--border-hairline)', backgroundColor: 'var(--bg-surface)' }}
                    />
                  </label>
                  <label className="space-y-1">
                    <span style={{ color: 'var(--text-muted)' }}>小车配车 (辆)</span>
                    <input
                      type="number"
                      min={4}
                      max={30}
                      value={selectedHub.small_fleet}
                      onChange={(e) =>
                        onChangeNetwork({
                          ...network,
                          hubs: network.hubs.map((h) =>
                            h.id === selectedHub.id ? { ...h, small_fleet: clamp(Number(e.target.value) || 4, 4, 30) } : h
                          ),
                        })
                      }
                      className="w-full px-2.5 py-1.5 rounded-xl border font-bold tabular-nums outline-none"
                      style={{ borderColor: 'var(--border-hairline)', backgroundColor: 'var(--bg-surface)' }}
                    />
                  </label>
                </div>

                <button
                  onClick={() => quickAddStopForHub(selectedHub)}
                  className="apple-press w-full py-2 rounded-xl text-xs font-semibold text-white flex items-center justify-center gap-1.5 cursor-pointer"
                  style={{ backgroundColor: 'var(--accent-primary)' }}
                >
                  <Plus className="w-3.5 h-3.5" />
                  在此中心快速加 1 站
                </button>

                {network.hubs.length > 1 && (
                  <button
                    onClick={() => {
                      onChangeNetwork({
                        ...network,
                        hubs: network.hubs.filter((h) => h.id !== selectedHub.id),
                        stops: network.stops.filter((s) => s.hub_id !== selectedHub.id),
                      });
                      setSelected(null);
                    }}
                    className="apple-press w-full py-2 rounded-xl border text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer"
                    style={{ borderColor: 'var(--border-hairline)', color: 'var(--accent-rose)' }}
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    删除该中心及下属站点
                  </button>
                )}
              </div>
            </>
          )}
        </div>
      )}

      {/* Bottom Minimal Floating Status Bar + Zoom (Edit Mode ONLY) */}
      {!isResult && (
      <div className="absolute bottom-4 left-4 right-4 z-20 flex flex-wrap items-center justify-between gap-2 pointer-events-none">
        <button
          onClick={onOpenPhysics}
          className="pointer-events-auto apple-press px-4 py-2 rounded-full border studio-floating-panel text-[11.5px] font-medium flex items-center gap-2.5 cursor-pointer"
        >
          <span>
            <strong className="tabular-nums">{network.hubs.length}</strong> 中心 ·{' '}
            <strong className="tabular-nums">{network.stops.length}</strong> 站点 ·{' '}
            <strong className="tabular-nums">{days}</strong> 天
          </span>
          <span className="h-3 w-px" style={{ backgroundColor: 'var(--border-strong)' }} />
          <span
            className="tabular-nums font-semibold"
            style={{ color: anyWeightLimit ? 'var(--accent-amber)' : 'var(--accent-primary)' }}
          >
            大车 {largeEffCap}笼({largeLimiting === 'weight' ? '载重限' : '体积限'}) · 小车 {smallEffCap}笼(
            {smallLimiting === 'weight' ? '载重限' : '体积限'})
          </span>
        </button>

        <div className="pointer-events-auto flex items-center gap-1 p-1 rounded-full border studio-floating-panel">
          <button
            onClick={() => setZoom((z) => clamp(z * 0.85, 0.38, 3.2))}
            className="w-7 h-7 rounded-full flex items-center justify-center hover:bg-black/5 cursor-pointer"
            title="缩小"
          >
            <Minus className="w-3.5 h-3.5" />
          </button>
          <span className="text-[11px] font-bold tabular-nums w-11 text-center">{Math.round((zoom / 2.2) * 100)}%</span>
          <button
            onClick={() => setZoom((z) => clamp(z * 1.18, 0.38, 3.2))}
            className="w-7 h-7 rounded-full flex items-center justify-center hover:bg-black/5 cursor-pointer"
            title="放大"
          >
            <Plus className="w-3.5 h-3.5" />
          </button>
          <button
            onClick={fitView}
            className="w-7 h-7 rounded-full flex items-center justify-center hover:bg-black/5 cursor-pointer"
            title="居中适配全部站点"
          >
            <LocateFixed className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>
      )}
    </div>
  );
};
