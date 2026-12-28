import React, { useState } from 'react';
import type { CostBreakdown, DailyPoint } from '../types/api';
import { fmtYuan } from '../api/client';

export const CostBreakdownBar: React.FC<{ cost: CostBreakdown; compact?: boolean }> = ({ cost, compact }) => {
  const total = Math.max(1, cost.total);
  const parts = [
    { key: 'own', label: '自有车费', val: cost.own, color: '#1d4ed8' },
    { key: 'outside', label: '应急外包', val: cost.outside, color: '#dc2626' },
    { key: 'underload', label: '低载损失', val: cost.underload, color: '#d97706' },
    { key: 'overflow', label: '溢出处置', val: cost.overflow, color: '#7c3aed' },
    { key: 'transfer', label: '空车调拨', val: cost.transfer, color: '#0284c7' },
  ];
  return (
    <div className="space-y-2">
      <div className="w-full h-3 rounded-full overflow-hidden flex" style={{ backgroundColor: 'var(--bg-subtle)' }}>
        {parts.map((p) =>
          p.val > 0 ? (
            <div
              key={p.key}
              style={{ width: `${(p.val / total) * 100}%`, backgroundColor: p.color }}
              title={`${p.label}：${fmtYuan(p.val, 2)} (${((p.val / total) * 100).toFixed(1)}%)`}
            />
          ) : null
        )}
      </div>
      {!compact && (
        <div className="flex flex-wrap gap-x-4 gap-y-1 text-[11px]">
          {parts.map((p) => (
            <div key={p.key} className="flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-sm inline-block" style={{ backgroundColor: p.color }} />
              <span style={{ color: 'var(--text-muted)' }}>{p.label}</span>
              <span className="font-semibold tabular-nums">{fmtYuan(p.val)}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};

interface DailyCostChartProps {
  primary: DailyPoint[];
  primaryLabel: string;
  baseline?: DailyPoint[];
  baselineLabel?: string;
  promoDays?: number[];
  troughDays?: number[];
  selectedDay?: number;
  onSelectDay?: (day: number) => void;
}

export const DailyCostChart: React.FC<DailyCostChartProps> = ({
  primary,
  primaryLabel,
  baseline,
  baselineLabel,
  promoDays = [9, 10, 24],
  troughDays = [4, 18],
  selectedDay,
  onSelectDay,
}) => {
  const [hoverDay, setHoverDay] = useState<number | null>(null);
  if (!primary.length) return null;

  const W = 760;
  const H = 250;
  const pad = { top: 20, right: 20, bottom: 30, left: 60 };
  const plotW = W - pad.left - pad.right;
  const plotH = H - pad.top - pad.bottom;

  const days = primary.map((d) => d.day);
  const maxDay = Math.max(...days, 2);
  const allVals = [...primary.map((d) => d.total), ...(baseline?.map((d) => d.total) ?? [])];
  const maxVal = Math.max(...allVals, 1) * 1.08;

  const xOf = (d: number) => pad.left + ((d - 1) / Math.max(1, maxDay - 1)) * plotW;
  const yOf = (v: number) => pad.top + plotH - (v / maxVal) * plotH;

  const toPath = (pts: DailyPoint[]) =>
    pts.map((p, i) => `${i === 0 ? 'M' : 'L'}${xOf(p.day).toFixed(1)},${yOf(p.total).toFixed(1)}`).join(' ');

  const activeDay = hoverDay ?? selectedDay ?? null;
  const activeP = activeDay ? primary.find((d) => d.day === activeDay) : null;
  const activeB = activeDay && baseline ? baseline.find((d) => d.day === activeDay) : null;

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="flex items-center gap-4">
          <span className="inline-flex items-center gap-1.5 font-medium">
            <span className="w-3 h-0.5 bg-[#1d4ed8] inline-block" /> {primaryLabel}
          </span>
          {baseline && baselineLabel && (
            <span className="inline-flex items-center gap-1.5" style={{ color: 'var(--text-muted)' }}>
              <span className="w-3 h-0.5 bg-[#94a3b8] border-t border-dashed border-[#64748b] inline-block" />{' '}
              {baselineLabel}
            </span>
          )}
          <span className="inline-flex items-center gap-1 text-[11px]" style={{ color: 'var(--accent-amber)' }}>
            <span className="w-2.5 h-2.5 rounded-sm bg-amber-400/25 border border-amber-500/40 inline-block" /> 峰值日 (D9/10/24)
          </span>
        </div>
        {activeP && (
          <div className="tabular-nums text-xs font-medium flex items-center gap-3">
            <span>第 {activeP.day} 天</span>
            <span style={{ color: 'var(--accent-primary)' }}>{fmtYuan(activeP.total)}</span>
            {activeB && (
              <span style={{ color: 'var(--accent-emerald)' }}>
                较对照省 {fmtYuan(activeB.total - activeP.total)}
              </span>
            )}
          </div>
        )}
      </div>

      <svg viewBox={`0 0 ${W} ${H}`} className="w-full h-auto select-none">
        {/* Horizontal grid */}
        {[0, 0.25, 0.5, 0.75, 1].map((frac) => {
          const val = maxVal * frac;
          const y = yOf(val);
          return (
            <g key={frac}>
              <line x1={pad.left} y1={y} x2={W - pad.right} y2={y} stroke="var(--border-hairline)" strokeDasharray="3 3" />
              <text x={pad.left - 8} y={y + 4} textAnchor="end" fontSize="10" fill="var(--text-muted)" className="tabular-nums">
                {(val / 10000).toFixed(0)}万
              </text>
            </g>
          );
        })}

        {/* Peak & trough highlight bands */}
        {promoDays.map((d) =>
          d <= maxDay ? (
            <rect
              key={`p-${d}`}
              x={xOf(d) - 9}
              y={pad.top}
              width={18}
              height={plotH}
              fill="rgba(245, 158, 11, 0.12)"
              rx={3}
            />
          ) : null
        )}
        {troughDays.map((d) =>
          d <= maxDay ? (
            <rect
              key={`t-${d}`}
              x={xOf(d) - 8}
              y={pad.top}
              width={16}
              height={plotH}
              fill="rgba(14, 165, 233, 0.1)"
              rx={3}
            />
          ) : null
        )}

        {/* Baseline line */}
        {baseline && baseline.length > 0 && (
          <path d={toPath(baseline)} fill="none" stroke="#94a3b8" strokeWidth="1.8" strokeDasharray="5 4" />
        )}

        {/* Primary area + line */}
        <path
          d={`${toPath(primary)} L${xOf(primary[primary.length - 1].day)},${pad.top + plotH} L${xOf(primary[0].day)},${pad.top + plotH} Z`}
          fill="rgba(29, 78, 216, 0.08)"
        />
        <path d={toPath(primary)} fill="none" stroke="#1d4ed8" strokeWidth="2.4" />

        {/* Interactive day dots */}
        {primary.map((p) => {
          const cx = xOf(p.day);
          const cy = yOf(p.total);
          const isActive = activeDay === p.day;
          return (
            <g
              key={p.day}
              className="cursor-pointer"
              onMouseEnter={() => setHoverDay(p.day)}
              onMouseLeave={() => setHoverDay(null)}
              onClick={() => onSelectDay?.(p.day)}
            >
              <rect x={cx - 10} y={pad.top} width={20} height={plotH} fill="transparent" />
              {isActive && (
                <line x1={cx} y1={pad.top} x2={cx} y2={pad.top + plotH} stroke="#1d4ed8" strokeWidth="1" strokeDasharray="2 2" />
              )}
              <circle
                cx={cx}
                cy={cy}
                r={isActive ? 4.5 : 2.5}
                fill={isActive ? '#1d4ed8' : '#ffffff'}
                stroke="#1d4ed8"
                strokeWidth="2"
              />
              {(p.day === 1 || p.day % 5 === 0 || p.day === maxDay) && (
                <text x={cx} y={H - 8} textAnchor="middle" fontSize="10" fill="var(--text-muted)" className="tabular-nums">
                  D{p.day}
                </text>
              )}
            </g>
          );
        })}
      </svg>
    </div>
  );
};

export const FrontierChart: React.FC<{
  points: Array<{ cap: number; mixedCost: number; nativeCost: number; slack: number }>;
  activeCap: number;
  onSelectCap: (cap: number) => void;
}> = ({ points, activeCap, onSelectCap }) => {
  if (!points.length) return null;
  const W = 540;
  const H = 230;
  const pad = { top: 20, right: 20, bottom: 32, left: 60 };
  const plotW = W - pad.left - pad.right;
  const plotH = H - pad.top - pad.bottom;

  const maxCap = Math.max(...points.map((p) => p.cap), 58);
  const vals = points.flatMap((p) => [p.mixedCost, p.nativeCost]);
  const minY = Math.min(...vals) * 0.96;
  const maxY = Math.max(...vals) * 1.03;

  const xOf = (c: number) => pad.left + (c / maxCap) * plotW;
  const yOf = (v: number) => pad.top + plotH - ((v - minY) / Math.max(1, maxY - minY)) * plotH;

  const mixPath = points.map((p, i) => `${i === 0 ? 'M' : 'L'}${xOf(p.cap).toFixed(1)},${yOf(p.mixedCost).toFixed(1)}`).join(' ');
  const natPath = points.map((p, i) => `${i === 0 ? 'M' : 'L'}${xOf(p.cap).toFixed(1)},${yOf(p.nativeCost).toFixed(1)}`).join(' ');

  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="w-full h-auto select-none">
      {[0, 0.33, 0.66, 1].map((f) => {
        const val = minY + (maxY - minY) * f;
        const y = yOf(val);
        return (
          <g key={f}>
            <line x1={pad.left} y1={y} x2={W - pad.right} y2={y} stroke="var(--border-hairline)" strokeDasharray="3 3" />
            <text x={pad.left - 8} y={y + 4} textAnchor="end" fontSize="10" fill="var(--text-muted)" className="tabular-nums">
              {(val / 10000).toFixed(0)}万
            </text>
          </g>
        );
      })}
      {/* 26 min golden elbow marker */}
      <line x1={xOf(26)} y1={pad.top} x2={xOf(26)} y2={pad.top + plotH} stroke="#059669" strokeWidth="1.2" strokeDasharray="4 3" />
      <text x={xOf(26) + 4} y={pad.top + 12} fontSize="10" fontWeight="600" fill="#059669">
        26 min 黄金拐点
      </text>

      <path d={natPath} fill="none" stroke="#94a3b8" strokeWidth="2" strokeDasharray="5 3" />
      <path d={mixPath} fill="none" stroke="#1d4ed8" strokeWidth="2.5" />

      {points.map((p) => {
        const active = p.cap === activeCap;
        return (
          <g key={p.cap} className="cursor-pointer" onClick={() => onSelectCap(p.cap)}>
            <circle
              cx={xOf(p.cap)}
              cy={yOf(p.mixedCost)}
              r={active ? 6 : 3.5}
              fill={active ? '#1d4ed8' : '#ffffff'}
              stroke="#1d4ed8"
              strokeWidth="2"
            />
            {[0, 14, 20, 26, 36, 50, 58].includes(p.cap) && (
              <text x={xOf(p.cap)} y={H - 8} textAnchor="middle" fontSize="9.5" fill="var(--text-muted)" className="tabular-nums">
                {p.cap}m
              </text>
            )}
          </g>
        );
      })}
    </svg>
  );
};

export const DistanceScatterChart: React.FC<{
  points: Array<{ hub: string; mean_30t_km: number; saving_pct: number; swaps: number }>;
  slope: number;
  intercept: number;
}> = ({ points, slope, intercept }) => {
  if (!points.length) return null;
  const W = 500;
  const H = 230;
  const pad = { top: 20, right: 24, bottom: 32, left: 48 };
  const plotW = W - pad.left - pad.right;
  const plotH = H - pad.top - pad.bottom;

  const minX = 90;
  const maxX = 195;
  const minY = 4;
  const maxY = 14;
  const xOf = (x: number) => pad.left + ((x - minX) / (maxX - minX)) * plotW;
  const yOf = (y: number) => pad.top + plotH - ((y - minY) / (maxY - minY)) * plotH;

  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="w-full h-auto select-none">
      {[5, 8, 11, 14].map((v) => (
        <g key={v}>
          <line x1={pad.left} y1={yOf(v)} x2={W - pad.right} y2={yOf(v)} stroke="var(--border-hairline)" strokeDasharray="3 3" />
          <text x={pad.left - 8} y={yOf(v) + 4} textAnchor="end" fontSize="10" fill="var(--text-muted)" className="tabular-nums">
            {v}%
          </text>
        </g>
      ))}
      {[100, 125, 150, 175, 190].map((km) => (
        <text key={km} x={xOf(km)} y={H - 8} textAnchor="middle" fontSize="10" fill="var(--text-muted)" className="tabular-nums">
          {km}km
        </text>
      ))}
      <line
        x1={xOf(98)}
        y1={yOf(intercept + slope * 98)}
        x2={xOf(188)}
        y2={yOf(intercept + slope * 188)}
        stroke="#0284c7"
        strokeWidth="2"
        strokeDasharray="6 3"
      />
      {points.map((pt) => (
        <g key={pt.hub}>
          <circle
            cx={xOf(pt.mean_30t_km)}
            cy={yOf(pt.saving_pct)}
            r={Math.max(5, Math.min(10, pt.swaps / 15))}
            fill="rgba(29, 78, 216, 0.78)"
            stroke="#ffffff"
            strokeWidth="1.5"
          />
          <text
            x={xOf(pt.mean_30t_km)}
            y={yOf(pt.saving_pct) - 10}
            textAnchor="middle"
            fontSize="10"
            fontWeight="600"
            fill="var(--text-primary)"
          >
            {pt.hub}
          </text>
        </g>
      ))}
    </svg>
  );
};
