import React, { useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  Leaf,
  LocateFixed,
  Minus,
  Moon,
  Pause,
  Play,
  Plus,
  Sparkles,
  Sun,
  TrendingDown,
} from 'lucide-react';
import { fmtYuan } from '../api/client';
import type { ScenarioCard, TimeRulesMeta, TopologyHubNode } from '../types/api';
import { fmtClock, type RouteTransformCard } from '../utils/routeSavings';

interface CanvasResultOverlayProps {
  scenario: ScenarioCard;
  compareView: 'optimized' | 'baseline';
  onChangeCompareView: (v: 'optimized' | 'baseline') => void;
  cards: RouteTransformCard[];
  shiftBaseCost: number;
  shiftOptCost: number;
  shiftSaving: number;
  onTimePct: number;
  lateRouteCount: number;
  day: number;
  maxDays: number;
  slot: number | null;
  dayPlaying: boolean;
  onChangeDay: (d: number) => void;
  onChangeSlot: (s: number | null) => void;
  onToggleDayPlay: () => void;
  simMinute: number;
  simPlaying: boolean;
  simSpeed: 1 | 2 | 4;
  activeTruckCount: number;
  activeWaveSlot?: 1 | 2;
  timeRules: TimeRulesMeta;
  onChangeSimMinute: (m: number) => void;
  onJumpWave?: (slot: number | null, minute: number) => void;
  onToggleSimPlay: () => void;
  onCycleSimSpeed: () => void;
  hubs: TopologyHubNode[];
  focusHub: string;
  onFocusHub: (hubId: string) => void;
  hoveredCardId: string | null;
  onHoverCard: (id: string | null) => void;
  selectedCardId: string | null;
  onSelectCard: (id: string | null) => void;
  onExitResult: () => void;
  onOpenBillPage: () => void;
  zoom: number;
  onZoomIn: () => void;
  onZoomOut: () => void;
  onFitView: () => void;
}

export const CanvasResultOverlay: React.FC<CanvasResultOverlayProps> = ({
  scenario,
  compareView,
  onChangeCompareView,
  cards,
  shiftBaseCost,
  shiftOptCost,
  shiftSaving,
  onTimePct,
  lateRouteCount,
  day,
  maxDays,
  slot,
  onChangeDay,
  onChangeSlot,
  simMinute,
  simPlaying,
  simSpeed,
  activeTruckCount,
  activeWaveSlot,
  timeRules,
  onChangeSimMinute,
  onJumpWave,
  onToggleSimPlay,
  onCycleSimSpeed,
  hubs,
  focusHub,
  onFocusHub,
  hoveredCardId,
  onHoverCard,
  selectedCardId,
  onSelectCard,
  onExitResult,
  onOpenBillPage,
  zoom,
  onZoomIn,
  onZoomOut,
  onFitView,
}) => {
  const [onlySavings, setOnlySavings] = useState(false);

  const refBaseTotal = scenario.paired_baseline_total ?? scenario.cost.total + (scenario.saving_yuan ?? 0);
  const totalSaving = Math.max(0, refBaseTotal - scenario.cost.total);
  const totalSavingPct = refBaseTotal > 0 ? (totalSaving / refBaseTotal) * 100 : 0;
  const savedCo2 = scenario.paired_baseline_env?.saved_co2_tons ?? 0;
  const totalCo2 = scenario.env?.co2_tons ?? 0;

  const isDaytime = simMinute >= 360 && simMinute < 1080;

  const visibleCards = cards.filter((c) => {
    if (focusHub !== 'ALL' && c.hub !== focusHub) return false;
    if (onlySavings && c.savingYuan <= 10) return false;
    return true;
  });

  const shiftSavingPct = shiftBaseCost > 0 ? (shiftSaving / shiftBaseCost) * 100 : 0;

  // Timeline wave highlight percentages on 0..1440 scale
  const pct = (m: number) => `${Math.max(0, Math.min(100, (m / 1440) * 100)).toFixed(1)}%`;
  const widthPct = (a: number, b: number) =>
    `${Math.max(1, Math.min(100, ((b - a) / 1440) * 100)).toFixed(1)}%`;

  return (
    <>
      {/* Top Floating Compare & KPI Pill Bar */}
      <div className="absolute top-3.5 left-4 right-4 z-20 flex flex-wrap items-center justify-between gap-2 pointer-events-none">
        <div className="pointer-events-auto flex flex-wrap items-center gap-2">
          <button
            onClick={onExitResult}
            className="apple-press inline-flex items-center gap-1.5 px-3 py-2 rounded-full border studio-floating-panel text-xs font-semibold cursor-pointer"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            返回改线路
          </button>

          <div className="flex items-center gap-1 p-1 rounded-full border studio-floating-panel text-xs font-semibold">
            <button
              onClick={() => onChangeCompareView('optimized')}
              className="apple-press inline-flex items-center gap-1.5 px-3 py-1 rounded-full cursor-pointer transition-all"
              style={{
                backgroundColor: compareView === 'optimized' ? '#059669' : 'transparent',
                color: compareView === 'optimized' ? '#ffffff' : 'var(--text-secondary)',
              }}
            >
              <Sparkles className="w-3.5 h-3.5" />
              优化后方案
            </button>
            <button
              onClick={() => onChangeCompareView('baseline')}
              className="apple-press inline-flex items-center gap-1.5 px-3 py-1 rounded-full cursor-pointer transition-all"
              style={{
                backgroundColor: compareView === 'baseline' ? '#dc2626' : 'transparent',
                color: compareView === 'baseline' ? '#ffffff' : 'var(--text-secondary)',
              }}
            >
              <AlertTriangle className="w-3.5 h-3.5" />
              优化前（固定班次）
            </button>
          </div>
        </div>

        {/* Center/Right: Clean KPI Summary Strip (Savings + On-Time SLA + CO2 + Audit) */}
        <div className="pointer-events-auto flex flex-wrap items-center gap-2 px-3.5 py-1.5 rounded-full border studio-floating-panel text-xs">
          <span className="tabular-nums hidden 2xl:inline" style={{ color: 'var(--text-muted)' }}>
            原 {fmtYuan(refBaseTotal)} → 现 <strong style={{ color: 'var(--text-primary)' }}>{fmtYuan(scenario.cost.total)}</strong>
          </span>
          <span
            className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full font-bold tabular-nums"
            style={{ backgroundColor: 'var(--accent-emerald-soft)', color: 'var(--accent-emerald)' }}
          >
            <TrendingDown className="w-3.5 h-3.5" />
            省 {fmtYuan(totalSaving)} (-{totalSavingPct.toFixed(1)}%)
          </span>

          <span
            className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full font-bold tabular-nums"
            style={{
              backgroundColor: lateRouteCount === 0 ? 'rgba(5,150,105,0.1)' : 'rgba(220,38,38,0.1)',
              color: lateRouteCount === 0 ? '#059669' : '#dc2626',
            }}
          >
            <Clock className="w-3 h-3" />
            {lateRouteCount === 0 ? `准点 ${onTimePct}%` : `准点 ${onTimePct}% (${lateRouteCount}线超时)`}
          </span>

          <span
            className="hidden sm:inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full font-bold tabular-nums"
            style={{ backgroundColor: 'rgba(5,150,105,0.08)', color: 'var(--accent-emerald)' }}
          >
            <Leaf className="w-3 h-3" />
            {savedCo2 > 0 ? `-${savedCo2}t CO₂` : `${totalCo2}t CO₂`}
          </span>

          <span
            className="hidden lg:inline-flex items-center gap-1 text-[11px] font-semibold"
            style={{ color: 'var(--accent-emerald)' }}
          >
            <CheckCircle2 className="w-3.5 h-3.5" />
            0元过审
          </span>

          <button
            onClick={onOpenBillPage}
            className="apple-press inline-flex items-center gap-1 pl-2 border-l font-semibold cursor-pointer"
            style={{ borderColor: 'var(--border-hairline)', color: 'var(--accent-primary)' }}
          >
            完整账单
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Right Floating Plain-Chinese Transformation & Arrival Cards */}
      <div className="absolute right-4 top-[68px] bottom-[92px] z-20 w-[346px] max-w-[calc(100vw-32px)] rounded-[22px] border studio-floating-panel flex flex-col overflow-hidden">
        <div className="px-4 py-3.5 border-b space-y-2" style={{ borderColor: 'var(--border-hairline)' }}>
          <div className="flex items-start justify-between gap-2">
            <div>
              <div className="text-[10.5px] font-bold uppercase tracking-wide" style={{ color: 'var(--accent-emerald)' }}>
                第 {day} 天 · {slot === 1 ? '白班波次' : slot === 2 ? '夜班波次' : '24h 全天双波次'}
              </div>
              <div className="text-[15px] font-bold tabular-nums mt-0.5">
                {shiftSaving >= 0 ? (
                  <span style={{ color: 'var(--accent-emerald)' }}>
                    本时段省 {fmtYuan(shiftSaving)} ({shiftSavingPct.toFixed(1)}%)
                  </span>
                ) : (
                  <span>本时段 {fmtYuan(shiftOptCost)}</span>
                )}
              </div>
            </div>
            <div className="text-right text-[10.5px] tabular-nums" style={{ color: 'var(--text-muted)' }}>
              <div>原 {fmtYuan(shiftBaseCost)}</div>
              <div className="font-bold" style={{ color: 'var(--text-primary)' }}>
                现 {fmtYuan(shiftOptCost)}
              </div>
            </div>
          </div>

          <div className="flex items-center justify-between gap-2 text-[11px]">
            <span style={{ color: 'var(--text-muted)' }}>
              {compareView === 'optimized' ? '悬停卡片聚焦路线与车头动效' : '当前显示原固定班次痛点'}
            </span>
            <button
              onClick={() => setOnlySavings((v) => !v)}
              className="px-2 py-0.5 rounded-full border font-semibold cursor-pointer"
              style={{
                borderColor: onlySavings ? 'var(--accent-emerald)' : 'var(--border-hairline)',
                backgroundColor: onlySavings ? 'var(--accent-emerald-soft)' : 'transparent',
                color: onlySavings ? 'var(--accent-emerald)' : 'var(--text-secondary)',
              }}
            >
              {onlySavings ? '已筛省钱项' : '只看省钱项'}
            </button>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto p-3 space-y-2">
          {visibleCards.length === 0 ? (
            <div className="py-12 text-center text-xs" style={{ color: 'var(--text-muted)' }}>
              当前筛选下没有可展示的线路记录
            </div>
          ) : (
            visibleCards.map((c) => {
              const active = hoveredCardId === c.id || selectedCardId === c.id;
              const inactiveWave =
                slot === null && activeWaveSlot !== undefined && c.slot !== activeWaveSlot && !active;
              return (
                <button
                  key={c.id}
                  onMouseEnter={() => onHoverCard(c.id)}
                  onMouseLeave={() => onHoverCard(null)}
                  onClick={() => onSelectCard(selectedCardId === c.id ? null : c.id)}
                  className={`apple-press w-full text-left p-3 rounded-[16px] border transition-all cursor-pointer space-y-1.5 ${
                    inactiveWave ? 'opacity-80 hover:opacity-100' : ''
                  }`}
                  style={{
                    backgroundColor: active ? 'var(--bg-active)' : 'var(--bg-surface)',
                    borderColor: active ? c.highlightColor : 'var(--border-hairline)',
                  }}
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="min-w-0 flex items-center gap-1.5">
                      <span className="text-[10px] font-bold px-1.5 py-0.5 rounded-md shrink-0" style={{ backgroundColor: c.slot === 1 ? 'rgba(245,158,11,0.14)' : 'rgba(99,102,241,0.14)', color: c.slot === 1 ? '#b45309' : '#4f46e5' }}>
                        {c.slot === 1 ? '白' : '夜'}
                      </span>
                      <span className="text-[12.5px] font-bold truncate">{c.title}</span>
                    </div>
                    {c.savingYuan > 0 ? (
                      <span
                        className="text-[11px] font-bold px-2 py-0.5 rounded-full tabular-nums shrink-0"
                        style={{ backgroundColor: 'var(--accent-emerald-soft)', color: 'var(--accent-emerald)' }}
                      >
                        省 {fmtYuan(c.savingYuan)}
                      </span>
                    ) : (
                      <span className="text-[10.5px] font-medium shrink-0" style={{ color: 'var(--text-muted)' }}>
                        持平
                      </span>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5 text-[10.5px]">
                    <span
                      className="px-1.5 py-0.5 rounded-md font-semibold"
                      style={{ backgroundColor: `${c.highlightColor}18`, color: c.highlightColor }}
                    >
                      {c.actionTag}
                    </span>
                    <span
                      className="px-1.5 py-0.5 rounded-md font-semibold tabular-nums"
                      style={{
                        backgroundColor: c.maxLateMin > 0 ? 'rgba(220,38,38,0.1)' : 'rgba(5,150,105,0.08)',
                        color: c.maxLateMin > 0 ? '#dc2626' : '#059669',
                      }}
                    >
                      {c.arrivalSummary}
                    </span>
                  </div>

                  <div className="text-[11px] space-y-0.5 pt-1 border-t" style={{ borderColor: 'var(--border-hairline)' }}>
                    <div className="flex items-center justify-between gap-2" style={{ color: 'var(--text-muted)' }}>
                      <span className="truncate">原：{c.beforeSummary}</span>
                      <span className="tabular-nums shrink-0 line-through">{fmtYuan(c.beforeCost)}</span>
                    </div>
                    <div className="flex items-center justify-between gap-2 font-semibold">
                      <span className="truncate" style={{ color: 'var(--text-primary)' }}>
                        现：{c.afterSummary}
                      </span>
                      <span className="tabular-nums shrink-0" style={{ color: c.highlightColor }}>
                        {fmtYuan(c.afterCost)}
                      </span>
                    </div>
                  </div>
                </button>
              );
            })
          )}
        </div>
      </div>

      {/* Bottom Floating 24-Hour Day/Night Live Simulation Scrubber */}
      <div className="absolute bottom-3.5 left-4 right-4 z-20 flex flex-wrap items-center justify-between gap-2 pointer-events-none">
        <div className="pointer-events-auto flex-1 min-w-[320px] max-w-[1060px] flex flex-wrap items-center gap-2.5 px-3.5 py-2 rounded-[22px] border studio-floating-panel text-xs">
          {/* Play/Pause 24h Truck Animation */}
          <button
            onClick={onToggleSimPlay}
            className="apple-press w-8 h-8 rounded-full flex items-center justify-center text-white cursor-pointer shrink-0"
            style={{
              backgroundColor: isDaytime ? '#0071e3' : '#4f46e5',
              boxShadow: isDaytime ? '0 3px 10px rgba(0,113,227,0.3)' : '0 3px 10px rgba(79,70,229,0.3)',
            }}
            title={simPlaying ? '暂停仿真时钟' : '播放 24h 车流仿真'}
          >
            {simPlaying ? <Pause className="w-3.5 h-3.5 fill-current" /> : <Play className="w-3.5 h-3.5 fill-current ml-0.5" />}
          </button>

          {/* Live Day/Night Clock Readout */}
          <div
            className="flex items-center gap-1.5 px-2.5 py-1 rounded-full font-bold tabular-nums shrink-0"
            style={{
              backgroundColor: isDaytime ? 'rgba(245,158,11,0.12)' : 'rgba(99,102,241,0.14)',
              color: isDaytime ? '#b45309' : '#4f46e5',
            }}
          >
            {isDaytime ? <Sun className="w-3.5 h-3.5" /> : <Moon className="w-3.5 h-3.5" />}
            <span className="text-[13px]">{fmtClock(simMinute)}</span>
            <span className="text-[10px] font-semibold hidden sm:inline">
              {activeTruckCount > 0 ? `${activeTruckCount}组在途` : '整备中'}
            </span>
          </div>

          {/* Speed toggle */}
          <button
            onClick={onCycleSimSpeed}
            className="apple-press px-2 py-1 rounded-full border text-[11px] font-bold tabular-nums cursor-pointer shrink-0"
            style={{ borderColor: 'var(--border-hairline)', backgroundColor: 'var(--bg-surface)' }}
            title="切换仿真倍速"
          >
            {simSpeed}×
          </button>

          {/* 24-Hour Wave Timeline Track */}
          <div className="flex-1 min-w-[160px] flex flex-col gap-0.5">
            <div className="relative h-5 flex items-center">
              {/* Base track */}
              <div className="absolute inset-x-0 h-2 rounded-full overflow-hidden" style={{ backgroundColor: 'var(--border-strong)' }}>
                {/* Day Wave band */}
                <div
                  className="absolute top-0 bottom-0 rounded-full"
                  style={{
                    left: pct(timeRules.day_dep_min),
                    width: widthPct(timeRules.day_dep_min, timeRules.day_sla_min),
                    backgroundColor: 'rgba(245, 158, 11, 0.45)',
                  }}
                />
                {/* Night Wave band */}
                <div
                  className="absolute top-0 bottom-0 rounded-full"
                  style={{
                    left: pct(timeRules.night_dep_min),
                    width: widthPct(timeRules.night_dep_min, Math.min(1440, timeRules.night_sla_min)),
                    backgroundColor: 'rgba(99, 102, 241, 0.5)',
                  }}
                />
              </div>
              <input
                type="range"
                min={0}
                max={1439}
                step={1}
                value={Math.round(simMinute) % 1440}
                onChange={(e) => onChangeSimMinute(Number(e.target.value))}
                aria-label="24小时仿真时钟"
                className="relative z-10 w-full appearance-none bg-transparent cursor-pointer apple-slider"
                style={{ background: 'transparent' }}
              />
            </div>
            <div className="flex justify-between text-[9.5px] tabular-nums font-medium" style={{ color: 'var(--text-muted)' }}>
              <span>00:00</span>
              <span>06:00 白班</span>
              <span>12:00</span>
              <span>18:00 夜班</span>
              <span>24:00</span>
            </div>
          </div>

          {/* Shift Quick Filter */}
          <div className="hidden lg:flex items-center gap-0.5 p-0.5 rounded-full border shrink-0" style={{ backgroundColor: 'var(--bg-subtle)', borderColor: 'var(--border-hairline)' }}>
            {[
              { val: null, label: '24h' },
              { val: 1, label: '白班' },
              { val: 2, label: '夜班' },
            ].map((w) => (
              <button
                key={String(w.val)}
                onClick={() => {
                  if (w.val === 1) {
                    const m = Math.min(1439, timeRules.day_dep_min + 35);
                    if (onJumpWave) onJumpWave(1, m);
                    else {
                      onChangeSlot(1);
                      onChangeSimMinute(m);
                    }
                  } else if (w.val === 2) {
                    const m = Math.min(1439, timeRules.night_dep_min + 35);
                    if (onJumpWave) onJumpWave(2, m);
                    else {
                      onChangeSlot(2);
                      onChangeSimMinute(m);
                    }
                  } else {
                    onChangeSlot(null);
                  }
                }}
                className="px-2 py-0.5 rounded-full text-[11px] font-semibold cursor-pointer"
                style={{
                  backgroundColor: slot === w.val ? 'var(--bg-surface)' : 'transparent',
                  color: slot === w.val ? 'var(--text-primary)' : 'var(--text-secondary)',
                  boxShadow: slot === w.val ? 'var(--shadow-pill)' : 'none',
                }}
              >
                {w.label}
              </button>
            ))}
          </div>

          {/* Day Selector */}
          <div className="flex items-center gap-0.5 shrink-0">
            <button onClick={() => onChangeDay(Math.max(1, day - 1))} className="w-6 h-6 rounded-full flex items-center justify-center hover:bg-black/5 cursor-pointer">
              <ChevronLeft className="w-3.5 h-3.5" />
            </button>
            <span className="text-[11px] font-bold tabular-nums px-1">第{day}/{maxDays}天</span>
            <button onClick={() => onChangeDay(Math.min(maxDays, day + 1))} className="w-6 h-6 rounded-full flex items-center justify-center hover:bg-black/5 cursor-pointer">
              <ChevronRight className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        {/* Right: Hub Focus (compact) + Zoom */}
        <div className="pointer-events-auto flex items-center gap-2">
          {hubs.length > 1 && (
            <select
              value={focusHub}
              onChange={(e) => onFocusHub(e.target.value)}
              className="px-3 py-2 rounded-full border studio-floating-panel text-[11px] font-semibold outline-none cursor-pointer"
            >
              <option value="ALL">全部中心</option>
              {hubs.map((h) => (
                <option key={h.id} value={h.id}>
                  {h.name && h.name !== h.id ? h.name : h.id}
                </option>
              ))}
            </select>
          )}
          <div className="flex items-center gap-0.5 p-1 rounded-full border studio-floating-panel">
            <button onClick={onZoomOut} className="w-7 h-7 rounded-full flex items-center justify-center hover:bg-black/5 cursor-pointer" title="缩小">
              <Minus className="w-3.5 h-3.5" />
            </button>
            <span className="text-[11px] font-bold tabular-nums w-10 text-center">{Math.round((zoom / 2.2) * 100)}%</span>
            <button onClick={onZoomIn} className="w-7 h-7 rounded-full flex items-center justify-center hover:bg-black/5 cursor-pointer" title="放大">
              <Plus className="w-3.5 h-3.5" />
            </button>
            <button onClick={onFitView} className="w-7 h-7 rounded-full flex items-center justify-center hover:bg-black/5 cursor-pointer" title="居中适配">
              <LocateFixed className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      </div>
    </>
  );
};
