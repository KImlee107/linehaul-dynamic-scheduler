import React, { useMemo } from 'react';
import type { TopologyPayload, TopologyTripRow } from '../types/api';

interface HubFocusCanvasProps {
  data: TopologyPayload | null;
  hubId: string;
  hoveredTripId: string | null;
  onHoverTrip: (id: string | null) => void;
}

const CAT_CONFIG: Record<string, { label: string; color: string; dash?: string }> = {
  direct: { label: '直达自有车', color: '#0071e3' },
  serial: { label: '多站串点合载', color: '#0284c7' },
  swap_down: { label: '大换小', color: '#059669' },
  swap_up: { label: '小换大', color: '#6d28d9' },
  outside: { label: '应急外包车', color: '#dc2626', dash: '6 4' },
};

export const HubFocusCanvas: React.FC<HubFocusCanvasProps> = ({
  data,
  hubId,
  hoveredTripId,
  onHoverTrip,
}) => {
  const { stops, trips, stopPos } = useMemo(() => {
    if (!data) return { stops: [], trips: [], stopPos: new Map<string, { x: number; y: number }>() };
    const hubStops = data.stops
      .filter((s) => s.hub === hubId)
      .sort((a, b) => a.id.localeCompare(b.id));
    const hubTrips = data.trips.filter((t) => t.hub === hubId);

    const pos = new Map<string, { x: number; y: number }>();
    const n = hubStops.length;
    const topY = 58;
    const bottomY = 474;
    hubStops.forEach((s, idx) => {
      const frac = n <= 1 ? 0.5 : idx / (n - 1);
      const y = topY + frac * (bottomY - topY);
      const bow = Math.sin(frac * Math.PI) * 56;
      const x = 492 + bow;
      pos.set(s.id, { x, y });
    });
    return { stops: hubStops, trips: hubTrips, stopPos: pos };
  }, [data, hubId]);

  if (!data) {
    return (
      <div className="h-[460px] flex items-center justify-center text-sm" style={{ color: 'var(--text-muted)' }}>
        正在加载枢纽发车路线图...
      </div>
    );
  }

  const cageKg = data.physics?.cage_weight_kg ?? 48.6;
  const vNames = data.physics?.vehicle_names ?? { '30T': '30T 干线重卡', '14T': '14T 灵活中卡' };
  const labelFor = (kind: string) => vNames[kind] ?? kind;

  const hubX = 112;
  const hubY = 266;

  const buildPath = (trip: TopologyTripRow, idxInGroup: number, groupSize: number) => {
    const pts = trip.stops.map((sid) => stopPos.get(sid)).filter(Boolean) as Array<{ x: number; y: number }>;
    if (!pts.length) return '';
    const offset = (idxInGroup - (groupSize - 1) / 2) * 14;
    const first = pts[0];
    const ctrlX = (hubX + first.x) * 0.48;
    const ctrlY = (hubY + first.y) * 0.5 + offset * 1.4;
    let d = `M ${hubX + 44} ${hubY} Q ${ctrlX.toFixed(1)} ${ctrlY.toFixed(1)}, ${(first.x - 10).toFixed(1)} ${(first.y + offset * 0.25).toFixed(1)}`;
    for (let i = 1; i < pts.length; i++) {
      const prev = pts[i - 1];
      const cur = pts[i];
      const midX = Math.min(prev.x, cur.x) - 42 - i * 12;
      const midY = (prev.y + cur.y) / 2;
      d += ` Q ${midX.toFixed(1)} ${midY.toFixed(1)}, ${(cur.x - 10).toFixed(1)} ${(cur.y + offset * 0.25).toFixed(1)}`;
    }
    return d;
  };

  const groupCounter = new Map<string, number>();
  trips.forEach((t) => {
    const sig = t.stops.join('|');
    groupCounter.set(sig, (groupCounter.get(sig) ?? 0) + 1);
  });
  const seenCounter = new Map<string, number>();
  const activeTrip = hoveredTripId ? trips.find((t) => t.id === hoveredTripId) ?? null : null;

  return (
    <div className="space-y-3">
      {/* Legend */}
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="flex flex-wrap items-center gap-3">
          {Object.entries(CAT_CONFIG).map(([key, cfg]) => {
            const count = trips.filter((t) => t.category === key).length;
            if (count === 0) return null;
            return (
              <span key={key} className="inline-flex items-center gap-1.5 text-[11px] font-medium">
                <span
                  className="w-3.5 h-0.5 inline-block rounded-full"
                  style={{
                    backgroundColor: cfg.color,
                    borderBottom: cfg.dash ? `2px dashed ${cfg.color}` : undefined,
                  }}
                />
                <span>{cfg.label}</span>
                <strong className="tabular-nums" style={{ color: cfg.color }}>
                  {count}趟
                </strong>
              </span>
            );
          })}
        </div>
        <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
          悬停路线或发车单，可单独高亮该趟路径
        </span>
      </div>

      {/* Spacious Apple Bento SVG Stage */}
      <div
        className="rounded-[18px] border overflow-hidden relative"
        style={{ backgroundColor: 'var(--bg-canvas)', borderColor: 'var(--border-hairline)' }}
      >
        <svg viewBox="0 0 760 532" className="w-full h-auto block select-none">
          <defs>
            <pattern id="hub-dots-apple" width="28" height="28" patternUnits="userSpaceOnUse">
              <circle cx="2" cy="2" r="1" fill="var(--border-strong)" opacity="0.4" />
            </pattern>
            <radialGradient id="hub-glow" cx="50%" cy="50%" r="50%">
              <stop offset="0%" stopColor="#0071e3" stopOpacity="0.22" />
              <stop offset="100%" stopColor="#0071e3" stopOpacity="0" />
            </radialGradient>
          </defs>
          <rect width="760" height="532" fill="url(#hub-dots-apple)" />

          {/* Route arcs + gentle vehicle flow dots */}
          {trips.map((trip, tIdx) => {
            const sig = trip.stops.join('|');
            const idx = seenCounter.get(sig) ?? 0;
            seenCounter.set(sig, idx + 1);
            const gSize = groupCounter.get(sig) ?? 1;

            const cfg = CAT_CONFIG[trip.category] ?? CAT_CONFIG.direct;
            const isHighlighted = hoveredTripId === trip.id;
            const isDimmed = hoveredTripId !== null && !isHighlighted;
            const d = buildPath(trip, idx, gSize);
            const dur = 3.8 + (tIdx % 4) * 0.7;

            return (
              <g
                key={trip.id}
                className="cursor-pointer transition-opacity duration-200"
                opacity={isDimmed ? 0.08 : isHighlighted ? 1 : 0.78}
                onMouseEnter={() => onHoverTrip(trip.id)}
                onMouseLeave={() => onHoverTrip(null)}
              >
                <path
                  d={d}
                  fill="none"
                  stroke={cfg.color}
                  strokeWidth={isHighlighted ? 4.0 : trip.stops.length > 1 || trip.swap_dir !== 'none' ? 2.5 : 1.7}
                  strokeDasharray={cfg.dash}
                  strokeLinecap="round"
                />

                {/* Soft moving light dot simulating active linehaul dispatch */}
                {(!isDimmed && (isHighlighted || tIdx % 2 === 0)) && (
                  <circle
                    r={isHighlighted ? 4.2 : 2.8}
                    fill={cfg.color}
                    stroke="#ffffff"
                    strokeWidth="1.2"
                    className="route-flow-dot"
                  >
                    <animateMotion
                      dur={`${dur}s`}
                      begin={`${(tIdx * 0.35) % 2.4}s`}
                      repeatCount="indefinite"
                      path={d}
                    />
                  </circle>
                )}

                {/* Sequence badges when hovered */}
                {isHighlighted &&
                  trip.stops.map((sid, sIdx) => {
                    const pt = stopPos.get(sid);
                    if (!pt) return null;
                    return (
                      <g key={`${trip.id}-${sid}`} transform={`translate(${pt.x - 24}, ${pt.y})`}>
                        <circle r="9.5" fill={cfg.color} stroke="#ffffff" strokeWidth="1.8" />
                        <text y="3.5" textAnchor="middle" fontSize="10" fontWeight="700" fill="#ffffff">
                          {sIdx + 1}
                        </text>
                      </g>
                    );
                  })}
              </g>
            );
          })}

          {/* Hub anchor with Apple soft glow */}
          <g transform={`translate(${hubX}, ${hubY})`}>
            <circle r="66" fill="url(#hub-glow)" />
            <circle r="38" fill="#0071e3" stroke="#ffffff" strokeWidth="3.5" />
            <text y="-2" textAnchor="middle" fontSize="16" fontWeight="800" fill="#ffffff">
              {hubId}
            </text>
            <text y="14" textAnchor="middle" fontSize="9.5" fill="#dbeafe">
              始发枢纽
            </text>
            <text y="62" textAnchor="middle" fontSize="11" fontWeight="600" fill="var(--text-secondary)" className="tabular-nums">
              {trips.length} 趟发车
            </text>
          </g>

          {/* Stop capsules showing cages + tons + km */}
          {stops.map((s) => {
            const pt = stopPos.get(s.id);
            if (!pt) return null;
            const touchedByActive = activeTrip ? activeTrip.stops.includes(s.id) : false;
            const dimmed = activeTrip !== null && !touchedByActive;
            const cages = s.actual_cages ?? 0;
            const tons = ((cages * cageKg) / 1000).toFixed(1);

            return (
              <g key={s.id} transform={`translate(${pt.x}, ${pt.y})`} opacity={dimmed ? 0.25 : 1}>
                <circle
                  cx="-6"
                  cy="0"
                  r={touchedByActive ? 6 : 4.5}
                  fill={s.nominal_kind === '30T' ? '#0071e3' : '#0284c7'}
                  stroke="#ffffff"
                  strokeWidth="1.6"
                />
                <rect
                  x="6"
                  y="-16"
                  width="216"
                  height="32"
                  rx="10"
                  fill="var(--bg-surface)"
                  stroke={touchedByActive ? '#0071e3' : 'var(--border-hairline)'}
                  strokeWidth={touchedByActive ? 1.8 : 1}
                />
                <text x="15" y="4" fontSize="10.8" fontWeight="700" fill="var(--text-primary)">
                  {s.name && s.name !== s.id ? s.name.slice(0, 5) : s.id}
                </text>
                <text x="78" y="4" fontSize="10.2" fill="var(--accent-primary)" fontWeight="700" className="tabular-nums">
                  {cages}笼/{tons}t
                </text>
                <text x="166" y="4" fontSize="9.8" fill="var(--text-muted)" className="tabular-nums">
                  {s.km}km
                </text>
              </g>
            );
          })}
        </svg>

        {activeTrip && (
          <div
            className="absolute bottom-3 left-3 right-3 px-4 py-2.5 rounded-2xl border text-xs flex flex-wrap items-center justify-between gap-2"
            style={{
              backgroundColor: 'var(--bg-glass)',
              backdropFilter: 'blur(16px)',
              borderColor: 'var(--accent-primary)',
            }}
          >
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-bold" style={{ color: 'var(--accent-primary)' }}>
                {activeTrip.vehicle || '应急外包车'}
              </span>
              <span>
                路径：<strong>{activeTrip.stops.map((sid) => {
                  const sn = stops.find((x) => x.id === sid);
                  return sn?.name && sn.name !== sn.id ? sn.name : sid;
                }).join(' → ')}</strong>
              </span>
              <span className="px-2 py-0.5 rounded-full text-[10.5px] font-semibold" style={{ backgroundColor: 'var(--bg-subtle)' }}>
                {labelFor(activeTrip.nominal_type)} → {labelFor(activeTrip.vehicle_type)}
              </span>
            </div>
            <div className="tabular-nums font-semibold">
              装 {activeTrip.cages}/{activeTrip.capacity} 笼（{((activeTrip.cages * cageKg) / 1000).toFixed(2)}吨 · {activeTrip.load_rate}%） · ¥{activeTrip.trip_cost.toLocaleString()}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
