import React, { useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Leaf,
  LocateFixed,
  Minus,
  Pause,
  Play,
  Plus,
  Sparkles,
  TrendingDown,
  AlertTriangle,
} from 'lucide-react';
import { fmtYuan } from '../api/client';
import type { ScenarioCard, TopologyHubNode } from '../types/api';
import type { RouteTransformCard } from '../utils/routeSavings';

interface CanvasResultOverlayProps {
  scenario: ScenarioCard;
  compareView: 'optimized' | 'baseline';
  onChangeCompareView: (v: 'optimized' | 'baseline') => void;
  cards: RouteTransformCard[];
  shiftBaseCost: number;
  shiftOptCost: number;
  shiftSaving: number;
  day: number;
  maxDays: number;
  slot: number | null;
  playing: boolean;
  onChangeDay: (d: number) => void;
  onChangeSlot: (s: number | null) => void;
  onTogglePlay: () => void;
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
  day,
  maxDays,
  slot,
  playing,
  onChangeDay,
  onChangeSlot,
  onTogglePlay,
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

  const visibleCards = cards.filter((c) => {
    if (focusHub !== 'ALL' && c.hub !== focusHub) return false;
    if (onlySavings && c.savingYuan <= 10) return false;
    return true;
  });

  const shiftSavingPct = shiftBaseCost > 0 ? (shiftSaving / shiftBaseCost) * 100 : 0;

  return (
    <>
      {/* Top Floating Compare & KPI Pill Bar */}
      <div className="absolute top-3.5 left-4 right-4 z-20 flex flex-wrap items-center justify-between gap-2 pointer-events-none">
        {/* Left: Exit + Before/After Segmented Switch */}
        <div className="pointer-events-auto flex flex-wrap items-center gap-2">
          <button
            onClick={onExitResult}
            className="apple-press inline-flex items-center gap-1.5 px-3 py-2 rounded-full border studio-floating-panel text-xs font-semibold cursor-pointer"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            返回改线路
          </button>

          <div
            className="flex items-center gap-1 p-1 rounded-full border studio-floating-panel text-xs font-semibold"
          >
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

        {/* Center/Right: Clean KPI Summary Strip + Full Bill CTA */}
        <div className="pointer-events-auto flex flex-wrap items-center gap-2 px-3.5 py-1.5 rounded-full border studio-floating-panel text-xs">
          <span className="tabular-nums hidden xl:inline" style={{ color: 'var(--text-muted)' }}>
            {scenario.days}天 原 {fmtYuan(refBaseTotal)} → 现{' '}
            <strong style={{ color: 'var(--text-primary)' }}>{fmtYuan(scenario.cost.total)}</strong>
          </span>
          <span
            className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full font-bold tabular-nums"
            style={{ backgroundColor: 'var(--accent-emerald-soft)', color: 'var(--accent-emerald)' }}
          >
            <TrendingDown className="w-3.5 h-3.5" />
            省 {fmtYuan(totalSaving)} (-{totalSavingPct.toFixed(1)}%)
          </span>
          {savedCo2 > 0 && (
            <span
              className="hidden sm:inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full font-bold tabular-nums"
              style={{ backgroundColor: 'rgba(5,150,105,0.1)', color: 'var(--accent-emerald)' }}
            >
              <Leaf className="w-3 h-3" />
              -{savedCo2}t CO₂
            </span>
          )}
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

      {/* Right Floating Plain-Chinese Transformation Cards */}
      <div className="absolute right-4 top-[68px] bottom-[72px] z-20 w-[346px] max-w-[calc(100vw-32px)] rounded-[22px] border studio-floating-panel flex flex-col overflow-hidden">
        <div className="px-4 py-3.5 border-b space-y-2" style={{ borderColor: 'var(--border-hairline)' }}>
          <div className="flex items-start justify-between gap-2">
            <div>
              <div className="text-[10.5px] font-bold uppercase tracking-wide" style={{ color: 'var(--accent-emerald)' }}>
                第 {day} 天 · {slot === 1 ? '早班 06:00' : slot === 2 ? '晚班 14:00' : '全天'} 省钱改造单
              </div>
              <div className="text-[15px] font-bold tabular-nums mt-0.5">
                {shiftSaving >= 0 ? (
                  <span style={{ color: 'var(--accent-emerald)' }}>
                    本班次省 {fmtYuan(shiftSaving)} ({shiftSavingPct.toFixed(1)}%)
                  </span>
                ) : (
                  <span>本班次 {fmtYuan(shiftOptCost)}</span>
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
              {compareView === 'optimized' ? '悬停/点击卡片高亮对应路线' : '当前显示原固定班次痛点'}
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
              当前筛选下没有可展示的线路改造记录
            </div>
          ) : (
            visibleCards.map((c) => {
              const active = hoveredCardId === c.id || selectedCardId === c.id;
              return (
                <button
                  key={c.id}
                  onMouseEnter={() => onHoverCard(c.id)}
                  onMouseLeave={() => onHoverCard(null)}
                  onClick={() => onSelectCard(selectedCardId === c.id ? null : c.id)}
                  className="apple-press w-full text-left p-3 rounded-[16px] border transition-all cursor-pointer space-y-1.5"
                  style={{
                    backgroundColor: active ? 'var(--bg-active)' : 'var(--bg-surface)',
                    borderColor: active ? c.highlightColor : 'var(--border-hairline)',
                  }}
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="min-w-0 flex items-center gap-1.5">
                      <span className="w-2 h-2 rounded-full shrink-0" style={{ backgroundColor: c.highlightColor }} />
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

                  <div className="flex items-center gap-1.5 text-[10.5px]">
                    <span
                      className="px-1.5 py-0.5 rounded-md font-semibold"
                      style={{ backgroundColor: `${c.highlightColor}18`, color: c.highlightColor }}
                    >
                      {c.actionTag}
                    </span>
                    <span className="tabular-nums" style={{ color: 'var(--text-muted)' }}>
                      {c.hubName} · {c.totalCages}笼 ({c.totalTons}t)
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

      {/* Bottom Floating Day / Shift / Hub Focus Control Bar */}
      <div className="absolute bottom-3.5 left-4 right-4 z-20 flex flex-wrap items-center justify-between gap-2 pointer-events-none">
        <div className="pointer-events-auto flex flex-wrap items-center gap-2">
          {/* Day scrubber */}
          <div className="flex items-center gap-1 p-1 rounded-full border studio-floating-panel text-xs">
            <button
              onClick={() => onChangeDay(Math.max(1, day - 1))}
              className="w-7 h-7 rounded-full flex items-center justify-center hover:bg-black/5 cursor-pointer"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>
            <button
              onClick={onTogglePlay}
              className="apple-press inline-flex items-center gap-1 px-2.5 py-1 rounded-full font-bold text-white tabular-nums cursor-pointer"
              style={{ backgroundColor: 'var(--accent-primary)' }}
            >
              {playing ? <Pause className="w-3 h-3" /> : <Play className="w-3 h-3" />}
              第 {day}/{maxDays} 天
            </button>
            <button
              onClick={() => onChangeDay(Math.min(maxDays, day + 1))}
              className="w-7 h-7 rounded-full flex items-center justify-center hover:bg-black/5 cursor-pointer"
            >
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>

          {/* Shift switcher */}
          <div className="flex items-center gap-0.5 p-1 rounded-full border studio-floating-panel text-[11px] font-semibold">
            {[
              { val: 1, label: '早班' },
              { val: 2, label: '晚班' },
              { val: null, label: '全天' },
            ].map((w) => (
              <button
                key={String(w.val)}
                onClick={() => onChangeSlot(w.val)}
                className="px-2.5 py-1 rounded-full cursor-pointer transition-all"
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

          {/* Hub quick focus pills */}
          {hubs.length > 1 && (
            <div className="hidden md:flex items-center gap-1 p-1 rounded-full border studio-floating-panel text-[11px] font-semibold">
              <button
                onClick={() => onFocusHub('ALL')}
                className="px-2.5 py-1 rounded-full cursor-pointer"
                style={{
                  backgroundColor: focusHub === 'ALL' ? 'var(--bg-surface)' : 'transparent',
                  color: focusHub === 'ALL' ? 'var(--accent-primary)' : 'var(--text-secondary)',
                  boxShadow: focusHub === 'ALL' ? 'var(--shadow-pill)' : 'none',
                }}
              >
                全部中心
              </button>
              {hubs.map((h) => (
                <button
                  key={h.id}
                  onClick={() => onFocusHub(h.id)}
                  className="px-2.5 py-1 rounded-full cursor-pointer truncate max-w-[96px]"
                  style={{
                    backgroundColor: focusHub === h.id ? 'var(--bg-surface)' : 'transparent',
                    color: focusHub === h.id ? 'var(--accent-primary)' : 'var(--text-secondary)',
                    boxShadow: focusHub === h.id ? 'var(--shadow-pill)' : 'none',
                  }}
                >
                  {h.name && h.name !== h.id ? h.name : h.id}
                </button>
              ))}
            </div>
          )}
        </div>

        {/* Zoom controls */}
        <div className="pointer-events-auto flex items-center gap-1 p-1 rounded-full border studio-floating-panel">
          <button
            onClick={onZoomOut}
            className="w-7 h-7 rounded-full flex items-center justify-center hover:bg-black/5 cursor-pointer"
            title="缩小"
          >
            <Minus className="w-3.5 h-3.5" />
          </button>
          <span className="text-[11px] font-bold tabular-nums w-11 text-center">{Math.round((zoom / 2.2) * 100)}%</span>
          <button
            onClick={onZoomIn}
            className="w-7 h-7 rounded-full flex items-center justify-center hover:bg-black/5 cursor-pointer"
            title="放大"
          >
            <Plus className="w-3.5 h-3.5" />
          </button>
          <button
            onClick={onFitView}
            className="w-7 h-7 rounded-full flex items-center justify-center hover:bg-black/5 cursor-pointer"
            title="居中适配"
          >
            <LocateFixed className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>
    </>
  );
};
