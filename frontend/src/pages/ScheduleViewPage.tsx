import React, { useEffect, useMemo, useState } from 'react';
import {
  CheckCircle2,
  Download,
  GitMerge,
  Leaf,
  Map as MapIcon,
  Repeat2,
  ShieldCheck,
  SlidersHorizontal,
  TrendingDown,
} from 'lucide-react';
import { api, fmtYuan } from '../api/client';
import { CostBreakdownBar, DailyCostChart } from '../components/Charts';
import { buildRouteTransformCards } from '../utils/routeSavings';
import type { DashboardPayload, ScenarioCard, ScenarioDailyPayload, TopologyPayload } from '../types/api';

interface ScheduleViewPageProps {
  dashboard: DashboardPayload;
  selectedScenarioId: string;
  onSelectScenario: (id: string) => void;
  onBackToConfig: () => void;
  onInspectInCanvas: (scenarioId: string) => void;
}

export const ScheduleViewPage: React.FC<ScheduleViewPageProps> = ({
  dashboard,
  selectedScenarioId,
  onSelectScenario,
  onBackToConfig,
  onInspectInCanvas,
}) => {
  const scenario: ScenarioCard =
    dashboard.scenarios.find((s) => s.id === selectedScenarioId) ??
    dashboard.scenarios.find((s) => s.id === 'builtin-mixed-cost-10') ??
    dashboard.scenarios[0];

  const maxDays = scenario.days || 30;
  const [day, setDay] = useState<number>(Math.min(maxDays, maxDays >= 15 ? 9 : Math.max(3, maxDays - 2)));
  const [slotFilter, setSlotFilter] = useState<number | null>(1);
  const [hubFilter, setHubFilter] = useState<string>('ALL');
  const [onlySavings, setOnlySavings] = useState(false);

  const [optTopo, setOptTopo] = useState<TopologyPayload | null>(null);
  const [baseTopo, setBaseTopo] = useState<TopologyPayload | null>(null);
  const [dailyData, setDailyData] = useState<ScenarioDailyPayload | null>(null);
  const [fixedDaily, setFixedDaily] = useState<ScenarioDailyPayload | null>(null);

  useEffect(() => {
    const targetDay = scenario.days >= 15 ? 9 : Math.max(3, scenario.days - 2);
    setDay(Math.min(scenario.days, targetDay));
    setHubFilter('ALL');
  }, [scenario.id, scenario.days]);

  useEffect(() => {
    let active = true;
    Promise.all([
      api.getTopology(scenario.id, day, slotFilter, false),
      api.getTopology(scenario.id, day, slotFilter, true),
    ]).then(([opt, base]) => {
      if (!active) return;
      setOptTopo(opt);
      setBaseTopo(base);
    });
    return () => {
      active = false;
    };
  }, [scenario.id, day, slotFilter]);

  useEffect(() => {
    let active = true;
    api.getScenarioDaily(scenario.id).then((d) => {
      if (active) setDailyData(d);
    });
    if (scenario.builtin) {
      api.getScenarioDaily('builtin-fixed-10').then((d) => {
        if (active) setFixedDaily(d);
      });
    } else {
      setFixedDaily(null);
    }
    return () => {
      active = false;
    };
  }, [scenario.id, scenario.builtin]);

  const refBaselineTotal = scenario.builtin
    ? dashboard.fixed_baseline_total
    : scenario.paired_baseline_total ?? scenario.cost.total + (scenario.saving_yuan ?? 0);
  const totalSaving = Math.max(0, refBaselineTotal - scenario.cost.total);
  const totalSavingPct = refBaselineTotal > 0 ? (totalSaving / refBaselineTotal) * 100 : 0;
  const envDelta = scenario.paired_baseline_env;
  const cageKg = scenario.physics?.cage_weight_kg ?? 48.6;

  const { cards, shiftBaseCost, shiftOptCost, shiftSaving } = useMemo(
    () => buildRouteTransformCards(optTopo, baseTopo, scenario.physics),
    [optTopo, baseTopo, scenario.physics]
  );

  const tableRows = useMemo(
    () =>
      cards.filter((c) => {
        if (hubFilter !== 'ALL' && c.hub !== hubFilter) return false;
        if (onlySavings && c.savingYuan <= 10) return false;
        return true;
      }),
    [cards, hubFilter, onlySavings]
  );

  return (
    <div className="space-y-5 pb-10">
      {/* Clean Page Header (Zero overlap with sticky nav!) */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-[20px] font-bold tracking-tight">成本账单与减碳报告</h2>
          <p className="text-xs mt-0.5" style={{ color: 'var(--text-muted)' }}>
            汇总每日成本走势、三大省钱抓手与逐线「原方案 vs 优化后」透明对照表
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            value={scenario.id}
            onChange={(e) => onSelectScenario(e.target.value)}
            className="text-xs font-semibold px-3 py-2 rounded-full border outline-none cursor-pointer max-w-[280px]"
            style={{
              borderColor: 'var(--border-hairline)',
              backgroundColor: 'var(--bg-surface)',
              color: 'var(--text-primary)',
            }}
          >
            {dashboard.scenarios.map((s) => (
              <option key={s.id} value={s.id}>
                {s.builtin ? '[基准] ' : '[自建] '}
                {s.label} ({s.days}天)
              </option>
            ))}
          </select>

          <button
            onClick={() => onInspectInCanvas(scenario.id)}
            className="apple-press inline-flex items-center gap-1.5 text-xs font-semibold px-3.5 py-2 rounded-full text-white cursor-pointer"
            style={{ background: 'linear-gradient(135deg, #0071e3 0%, #0ea5e9 100%)' }}
          >
            <MapIcon className="w-3.5 h-3.5" />
            在空间画布查看动态对比
          </button>

          <button
            onClick={() => void api.downloadExport(scenario.id, scenario.label)}
            className="apple-press inline-flex items-center gap-1.5 text-xs font-semibold px-3.5 py-2 rounded-full border cursor-pointer"
            style={{
              borderColor: 'var(--border-strong)',
              backgroundColor: 'var(--bg-surface)',
              color: 'var(--text-primary)',
            }}
          >
            <Download className="w-3.5 h-3.5" style={{ color: 'var(--accent-primary)' }} />
            {api.getEngineMode() === 'python' ? '导出 Excel' : '导出 CSV'}
          </button>

          <button
            onClick={onBackToConfig}
            className="apple-press inline-flex items-center gap-1.5 text-xs font-medium px-3 py-2 rounded-full border cursor-pointer"
            style={{
              borderColor: 'var(--border-hairline)',
              backgroundColor: 'var(--bg-subtle)',
              color: 'var(--text-secondary)',
            }}
          >
            <SlidersHorizontal className="w-3.5 h-3.5" />
            去改线路
          </button>
        </div>
      </div>

      {/* Apple Bento 4-Card KPI Wall */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <div className="bento-card p-5 space-y-2.5">
          <div className="text-xs font-medium" style={{ color: 'var(--text-muted)' }}>
            {scenario.days} 天总结算成本
          </div>
          <div className="display-num text-2xl font-bold">{fmtYuan(scenario.cost.total, 0)}</div>
          <CostBreakdownBar cost={scenario.cost} compact />
        </div>

        <div className="bento-card p-5 space-y-2">
          <div className="text-xs font-medium" style={{ color: 'var(--text-muted)' }}>
            较同场景固定班次节省
          </div>
          <div className="display-num text-2xl font-bold flex items-center gap-2" style={{ color: 'var(--accent-emerald)' }}>
            <TrendingDown className="w-5 h-5" />
            <span>{fmtYuan(totalSaving, 0)}</span>
          </div>
          <div className="flex items-center gap-2 text-xs">
            <span
              className="font-bold px-2 py-0.5 rounded-full tabular-nums"
              style={{ backgroundColor: 'var(--accent-emerald-soft)', color: 'var(--accent-emerald)' }}
            >
              -{totalSavingPct.toFixed(2)}%
            </span>
            <span className="tabular-nums" style={{ color: 'var(--text-muted)' }}>
              原 {fmtYuan(refBaselineTotal, 0)}
            </span>
          </div>
        </div>

        <div className="bento-card p-5 space-y-2">
          <div className="text-xs font-medium" style={{ color: 'var(--text-muted)' }}>
            装载效率与独立审计
          </div>
          <div className="display-num text-2xl font-bold flex items-center gap-2">
            <span>{scenario.own_load_rate.toFixed(1)}%</span>
            <span
              className="inline-flex items-center gap-1 text-[11px] font-bold px-2 py-0.5 rounded-full"
              style={{ backgroundColor: 'var(--accent-emerald-soft)', color: 'var(--accent-emerald)' }}
            >
              <CheckCircle2 className="w-3 h-3" /> 0元过审
            </span>
          </div>
          <div className="text-[11px] tabular-nums" style={{ color: 'var(--text-muted)' }}>
            自有 {scenario.own_trips} 趟 · 外包 {scenario.outside_trips} 趟 · 换型 {scenario.total_swaps} 次
          </div>
        </div>

        <div
          className="bento-card p-5 space-y-2"
          style={{ background: 'linear-gradient(145deg, rgba(5,150,105,0.09) 0%, var(--bg-surface) 72%)' }}
        >
          <div className="text-xs font-medium flex items-center gap-1.5" style={{ color: 'var(--accent-emerald)' }}>
            <Leaf className="w-3.5 h-3.5" /> 绿色减碳估算（往返）
          </div>
          <div className="display-num text-2xl font-bold" style={{ color: 'var(--accent-emerald)' }}>
            {envDelta && envDelta.saved_co2_tons > 0
              ? `-${envDelta.saved_co2_tons} t CO₂`
              : `${scenario.env?.co2_tons ?? 0} t CO₂`}
          </div>
          <div className="text-[11px] tabular-nums" style={{ color: 'var(--text-secondary)' }}>
            {envDelta && envDelta.saved_km > 0
              ? `少跑 ${envDelta.saved_km.toLocaleString()} km · 省油 ${envDelta.saved_fuel_liters.toLocaleString()} L`
              : `共承运 ${scenario.env?.total_tons ?? 0} 吨货（单笼 ${cageKg}kg）`}
          </div>
        </div>
      </div>

      {/* 3-Pillar Plain-Chinese Optimization Attribution Tiles */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <div className="bento-tile p-4 flex items-center gap-3.5 border" style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-hairline)' }}>
          <div className="w-10 h-10 rounded-2xl flex items-center justify-center shrink-0" style={{ backgroundColor: 'var(--accent-emerald-soft)', color: 'var(--accent-emerald)' }}>
            <ShieldCheck className="w-5 h-5" />
          </div>
          <div>
            <div className="text-[11px] font-medium" style={{ color: 'var(--text-muted)' }}>削减高价应急外包</div>
            <div className="text-lg font-bold tabular-nums">
              减少 {Math.max(0, envDelta?.reduced_outside_trips ?? 0)} 趟
            </div>
            <div className="text-[11px]" style={{ color: 'var(--text-secondary)' }}>当前全期仅外包 {scenario.outside_trips} 趟</div>
          </div>
        </div>

        <div className="bento-tile p-4 flex items-center gap-3.5 border" style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-hairline)' }}>
          <div className="w-10 h-10 rounded-2xl flex items-center justify-center shrink-0" style={{ backgroundColor: 'var(--accent-primary-soft)', color: 'var(--accent-primary)' }}>
            <GitMerge className="w-5 h-5" />
          </div>
          <div>
            <div className="text-[11px] font-medium" style={{ color: 'var(--text-muted)' }}>多站顺路串点合载</div>
            <div className="text-lg font-bold tabular-nums">合并 {scenario.serial_trips} 趟</div>
            <div className="text-[11px]" style={{ color: 'var(--text-secondary)' }}>两/三站拼一车跑，减少空载出发</div>
          </div>
        </div>

        <div className="bento-tile p-4 flex items-center gap-3.5 border" style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-hairline)' }}>
          <div className="w-10 h-10 rounded-2xl flex items-center justify-center shrink-0" style={{ backgroundColor: 'rgba(124,58,237,0.1)', color: '#7c3aed' }}>
            <Repeat2 className="w-5 h-5" />
          </div>
          <div>
            <div className="text-[11px] font-medium" style={{ color: 'var(--text-muted)' }}>大小车双向智能换型</div>
            <div className="text-lg font-bold tabular-nums">共 {scenario.total_swaps} 次</div>
            <div className="text-[11px]" style={{ color: 'var(--text-secondary)' }}>
              大换小 {scenario.down_swaps} 次 · 小换大 {scenario.up_swaps} 次
            </div>
          </div>
        </div>
      </div>

      {/* Full-Width Daily Cost Trend Chart */}
      <div className="bento-card p-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-bold">每日总成本对比趋势（点击任意柱/日期可切换下方对照表）</h3>
            <p className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
              当前选中：第 {day} / {maxDays} 天
            </p>
          </div>
          <div className="flex items-center gap-1.5 text-xs">
            <button
              onClick={() => setDay((d) => Math.max(1, d - 1))}
              className="px-2.5 py-1 rounded-full border cursor-pointer"
              style={{ borderColor: 'var(--border-hairline)', backgroundColor: 'var(--bg-subtle)' }}
            >
              上一天
            </button>
            <button
              onClick={() => setDay((d) => Math.min(maxDays, d + 1))}
              className="px-2.5 py-1 rounded-full border cursor-pointer"
              style={{ borderColor: 'var(--border-hairline)', backgroundColor: 'var(--bg-subtle)' }}
            >
              下一天
            </button>
          </div>
        </div>
        {dailyData && (
          <DailyCostChart
            primary={dailyData.daily}
            primaryLabel={scenario.short_label}
            baseline={fixedDaily?.daily}
            baselineLabel="固定班次基准"
            selectedDay={day}
            onSelectDay={(d) => setDay(d)}
          />
        )}
      </div>

      {/* Clean Plain-Chinese Before/After Route Transformation Ledger */}
      <div className="bento-card overflow-hidden">
        <div className="p-5 border-b flex flex-wrap items-center justify-between gap-3" style={{ borderColor: 'var(--border-hairline)' }}>
          <div>
            <h3 className="text-sm font-bold">
              第 {day} 天 · {slotFilter === 1 ? '早班 06:00' : slotFilter === 2 ? '晚班 14:00' : '全天双波次'} 逐线改造账单
            </h3>
            <p className="text-[11px] mt-0.5 tabular-nums" style={{ color: 'var(--text-muted)' }}>
              本班次原固定班次 {fmtYuan(shiftBaseCost)} → 优化后 {fmtYuan(shiftOptCost)}（
              <span style={{ color: 'var(--accent-emerald)', fontWeight: 700 }}>
                {shiftSaving >= 0 ? `省 ${fmtYuan(shiftSaving)}` : `+${fmtYuan(-shiftSaving)}`}
              </span>
              ）
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 text-xs">
            <select
              value={hubFilter}
              onChange={(e) => setHubFilter(e.target.value)}
              className="px-3 py-1.5 rounded-full border outline-none cursor-pointer"
              style={{ borderColor: 'var(--border-hairline)', backgroundColor: 'var(--bg-surface)' }}
            >
              <option value="ALL">全部中心</option>
              {(optTopo?.hubs ?? []).map((h) => (
                <option key={h.id} value={h.id}>
                  {h.name && h.name !== h.id ? `${h.name} (${h.id})` : h.id}
                </option>
              ))}
            </select>

            <div className="flex items-center gap-0.5 p-0.5 rounded-full border" style={{ backgroundColor: 'var(--bg-subtle)', borderColor: 'var(--border-hairline)' }}>
              {[
                { val: 1, label: '早班' },
                { val: 2, label: '晚班' },
                { val: null, label: '全天' },
              ].map((w) => (
                <button
                  key={String(w.val)}
                  onClick={() => setSlotFilter(w.val)}
                  className="px-2.5 py-1 rounded-full font-semibold cursor-pointer"
                  style={{
                    backgroundColor: slotFilter === w.val ? 'var(--bg-surface)' : 'transparent',
                    color: slotFilter === w.val ? 'var(--text-primary)' : 'var(--text-secondary)',
                    boxShadow: slotFilter === w.val ? 'var(--shadow-pill)' : 'none',
                  }}
                >
                  {w.label}
                </button>
              ))}
            </div>

            <label className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-full border cursor-pointer" style={{ borderColor: 'var(--border-hairline)' }}>
              <input type="checkbox" checked={onlySavings} onChange={(e) => setOnlySavings(e.target.checked)} />
              只看省钱改动
            </label>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-xs text-left">
            <thead>
              <tr className="border-b" style={{ backgroundColor: 'var(--bg-subtle)', borderColor: 'var(--border-hairline)', color: 'var(--text-muted)' }}>
                <th className="py-2.5 px-4 font-semibold">中心</th>
                <th className="py-2.5 px-4 font-semibold">线路站点</th>
                <th className="py-2.5 px-4 font-semibold">货量</th>
                <th className="py-2.5 px-4 font-semibold">预计卸毕 / 准点</th>
                <th className="py-2.5 px-4 font-semibold">优化动作</th>
                <th className="py-2.5 px-4 font-semibold">原固定班次方案 & 费用</th>
                <th className="py-2.5 px-4 font-semibold">优化后方案 & 费用</th>
                <th className="py-2.5 px-4 font-semibold text-right">单线节省</th>
              </tr>
            </thead>
            <tbody>
              {tableRows.length === 0 ? (
                <tr>
                  <td colSpan={8} className="py-10 text-center" style={{ color: 'var(--text-muted)' }}>
                    当前筛选条件下暂无线路记录
                  </td>
                </tr>
              ) : (
                tableRows.map((row) => (
                  <tr key={row.id} className="border-b last:border-b-0 hover:bg-black/[0.02]" style={{ borderColor: 'var(--border-hairline)' }}>
                    <td className="py-3 px-4 font-medium whitespace-nowrap">{row.hubName}</td>
                    <td className="py-3 px-4 font-bold">{row.title}</td>
                    <td className="py-3 px-4 tabular-nums whitespace-nowrap" style={{ color: 'var(--text-secondary)' }}>
                      {row.totalCages}笼 / {row.totalTons}t
                    </td>
                    <td className="py-3 px-4 whitespace-nowrap tabular-nums">
                      <span
                        className="px-2 py-0.5 rounded-full text-[11px] font-semibold"
                        style={{
                          backgroundColor: row.maxLateMin > 0 ? 'rgba(220,38,38,0.1)' : 'rgba(5,150,105,0.08)',
                          color: row.maxLateMin > 0 ? '#dc2626' : '#059669',
                        }}
                      >
                        {row.arrivalSummary}
                      </span>
                    </td>
                    <td className="py-3 px-4 whitespace-nowrap">
                      <span
                        className="px-2 py-0.5 rounded-full text-[11px] font-semibold"
                        style={{ backgroundColor: `${row.highlightColor}18`, color: row.highlightColor }}
                      >
                        {row.actionTag}
                      </span>
                    </td>
                    <td className="py-3 px-4" style={{ color: 'var(--text-muted)' }}>
                      <div>{row.beforeSummary}</div>
                      <div className="tabular-nums font-semibold">{fmtYuan(row.beforeCost)}</div>
                    </td>
                    <td className="py-3 px-4">
                      <div className="font-medium">{row.afterSummary}</div>
                      <div className="tabular-nums font-bold" style={{ color: row.highlightColor }}>
                        {fmtYuan(row.afterCost)}
                      </div>
                    </td>
                    <td className="py-3 px-4 text-right tabular-nums whitespace-nowrap font-bold">
                      {row.savingYuan > 0 ? (
                        <span style={{ color: 'var(--accent-emerald)' }}>省 {fmtYuan(row.savingYuan)}</span>
                      ) : (
                        <span style={{ color: 'var(--text-muted)' }}>持平</span>
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
