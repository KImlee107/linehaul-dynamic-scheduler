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
import type { CustomHubSpec, CustomNetworkSpec, CustomStopSpec } from '../types/api';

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
    { id: 'H01', name: '沪东中心', x: -170, y: -20, large_fleet: 12, small_fleet: 8 },
    { id: 'H02', name: '苏南中心', x: 0, y: 55, large_fleet: 12, small_fleet: 8 },
    { id: 'H03', name: '浙北中心', x: 175, y: -25, large_fleet: 12, small_fleet: 8 },
  ],
  stops: [
    { id: 'L0101', hub_id: 'H01', name: '昆山花桥', x: -245, y: -88, distance_km: 108, vehicle_type: '30T', am_cages: 74, pm_cages: 82, frequency: '每日', peak_multiplier: 2.0 },
    { id: 'L0102', hub_id: 'H01', name: '太仓港站', x: -260, y: 12, distance_km: 106, vehicle_type: '30T', am_cages: 64, pm_cages: 70, frequency: '每日', peak_multiplier: 1.8 },
    { id: 'L0103', hub_id: 'H01', name: '嘉定西站', x: -205, y: 65, distance_km: 102, vehicle_type: '14T', am_cages: 42, pm_cages: 48, frequency: '每日', peak_multiplier: 1.7 },
    { id: 'L0104', hub_id: 'H01', name: '青浦物流', x: -120, y: -110, distance_km: 114, vehicle_type: '14T', am_cages: 38, pm_cages: 42, frequency: '每日', peak_multiplier: 1.7 },
    { id: 'L0201', hub_id: 'H02', name: '苏州东站', x: -58, y: 138, distance_km: 112, vehicle_type: '30T', am_cages: 76, pm_cages: 84, frequency: '每日', peak_multiplier: 2.1 },
    { id: 'L0202', hub_id: 'H02', name: '无锡新区', x: 56, y: 145, distance_km: 118, vehicle_type: '30T', am_cages: 70, pm_cages: 76, frequency: '每日', peak_multiplier: 2.0 },
    { id: 'L0203', hub_id: 'H02', name: '常熟北站', x: -18, y: -38, distance_km: 104, vehicle_type: '14T', am_cages: 40, pm_cages: 45, frequency: '每日', peak_multiplier: 1.8 },
    { id: 'L0204', hub_id: 'H02', name: '江阴南站', x: 82, y: 20, distance_km: 100, vehicle_type: '14T', am_cages: 38, pm_cages: 42, frequency: '每日', peak_multiplier: 1.7 },
    { id: 'L0301', hub_id: 'H03', name: '嘉兴港站', x: 155, y: -122, distance_km: 110, vehicle_type: '30T', am_cages: 72, pm_cages: 80, frequency: '每日', peak_multiplier: 2.0 },
    { id: 'L0302', hub_id: 'H03', name: '杭州余杭', x: 256, y: -96, distance_km: 120, vehicle_type: '30T', am_cages: 80, pm_cages: 88, frequency: '每日', peak_multiplier: 2.2 },
    { id: 'L0303', hub_id: 'H03', name: '湖州南站', x: 264, y: 28, distance_km: 116, vehicle_type: '14T', am_cages: 42, pm_cages: 46, frequency: '每日', peak_multiplier: 1.7 },
    { id: 'L0304', hub_id: 'H03', name: '绍兴北站', x: 196, y: 80, distance_km: 118, vehicle_type: '14T', am_cages: 36, pm_cages: 40, frequency: '每日', peak_multiplier: 1.6 },
  ],
  pair_distance_overrides: [],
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
  onOpenPhysics: () => void;
  onOpenLibrary: () => void;
  activeDrawer: 'none' | 'physics' | 'library';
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
  onOpenPhysics,
  onOpenLibrary,
  activeDrawer,
}) => {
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
    const spanX = Math.max(180, maxX - minX + 160);
    const spanY = Math.max(160, maxY - minY + 140);
    const z = clamp(Math.min((viewSize.w - 220) / spanX, (viewSize.h - 140) / spanY), 0.75, 2.8);
    setZoom(z);
    setPan({ x: -cx * z, y: -cy * z });
  }, [network.hubs, network.stops, viewSize.w, viewSize.h]);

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
    setZoom((z) => clamp(z * factor, 0.55, 3.2));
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

  return (
    <div
      data-tour="canvas-stage"
      className="relative w-full overflow-hidden studio-dot-grid select-none"
      style={{ height: 'calc(100vh - 60px)' }}
    >
      {/* Active add-mode subtle hint chip */}
      {tool !== 'select' && (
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

        {/* Route edges + clickable distance pills */}
        {network.stops.map((s) => {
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
              {/* Clickable distance badge right on the line */}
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
            </g>
          );
        })}

        {/* Stop nodes */}
        {network.stops.map((s) => {
          const p = worldToScreen(s.x, s.y);
          const isSel = selected?.kind === 'stop' && selected.id === s.id;
          const tons = ((s.am_cages * cageWeightKg) / 1000).toFixed(1);
          const badgeColor = s.vehicle_type === '30T' ? '#0071e3' : '#0284c7';

          return (
            <g
              key={s.id}
              transform={`translate(${p.x}, ${p.y})`}
              className="cursor-grab active:cursor-grabbing"
              onPointerDown={(e) => {
                if (tool !== 'select') return;
                e.stopPropagation();
                setSelected({ kind: 'stop', id: s.id });
                setActiveHubId(s.hub_id);
                setEditingEdgeStopId(null);
                dragRef.current = {
                  type: 'stop',
                  id: s.id,
                  startX: e.clientX,
                  startY: e.clientY,
                  origX: s.x,
                  origY: s.y,
                };
                svgRef.current?.setPointerCapture(e.pointerId);
              }}
            >
              {isSel && (
                <circle r="24" fill="none" stroke="#0071e3" strokeOpacity="0.32" strokeWidth="5" />
              )}
              <circle r="13" fill="var(--bg-surface)" stroke={badgeColor} strokeWidth={isSel ? 3 : 2.2} />
              <circle r="4.5" fill={badgeColor} />

              {/* Crisp floating label capsule below stop */}
              <g transform="translate(0, 22)">
                <rect
                  x="-54"
                  y="0"
                  width="108"
                  height="34"
                  rx="10"
                  fill="var(--bg-surface)"
                  stroke={isSel ? '#0071e3' : 'var(--border-hairline)'}
                  strokeWidth={isSel ? 1.5 : 1}
                />
                <text y="14" textAnchor="middle" fontSize="11" fontWeight="700" fill="var(--text-primary)">
                  {s.name}
                </text>
                <text y="27" textAnchor="middle" fontSize="9.5" fill="var(--text-muted)" className="tabular-nums">
                  早{s.am_cages} · 晚{s.pm_cages}笼 ({tons}t)
                </text>
              </g>
            </g>
          );
        })}

        {/* Hub nodes */}
        {network.hubs.map((h) => {
          const p = worldToScreen(h.x, h.y);
          const isSel = selected?.kind === 'hub' && selected.id === h.id;
          const isActive = activeHubId === h.id;
          const stopCount = network.stops.filter((s) => s.hub_id === h.id).length;

          return (
            <g
              key={h.id}
              transform={`translate(${p.x}, ${p.y})`}
              className="cursor-grab active:cursor-grabbing"
              onPointerDown={(e) => {
                if (tool !== 'select') return;
                e.stopPropagation();
                setSelected({ kind: 'hub', id: h.id });
                setActiveHubId(h.id);
                setEditingEdgeStopId(null);
                dragRef.current = {
                  type: 'hub',
                  id: h.id,
                  startX: e.clientX,
                  startY: e.clientY,
                  origX: h.x,
                  origY: h.y,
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

              <g transform="translate(0, 38)">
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

      {/* Left Slim Floating Tool Dock (Apple/Figma style) */}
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
          <span className="text-[10px] font-semibold">车型载重</span>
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

      {/* Right Contextual Floating Inspector — ONLY visible when a hub/stop is selected */}
      {(selectedHub || selectedStop) && activeDrawer === 'none' && (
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

      {/* Bottom Minimal Floating Status Bar + Zoom */}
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
            onClick={() => setZoom((z) => clamp(z * 0.85, 0.55, 3.2))}
            className="w-7 h-7 rounded-full flex items-center justify-center hover:bg-black/5 cursor-pointer"
            title="缩小"
          >
            <Minus className="w-3.5 h-3.5" />
          </button>
          <span className="text-[11px] font-bold tabular-nums w-11 text-center">{Math.round((zoom / 2.2) * 100)}%</span>
          <button
            onClick={() => setZoom((z) => clamp(z * 1.18, 0.55, 3.2))}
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
    </div>
  );
};
