import React, { useEffect, useState } from 'react';
import {
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Download,
  Leaf,
  Pause,
  Play,
  SlidersHorizontal,
  Sparkles,
  TrendingDown,
} from 'lucide-react';
import { api, fmtYuan } from '../api/client';
import { CostBreakdownBar, DailyCostChart } from '../components/Charts';
import { HubFocusCanvas } from '../components/HubFocusCanvas';
import type { DashboardPayload, ScenarioCard, ScenarioDailyPayload, TopologyPayload } from '../types/api';

interface ScheduleViewPageProps {
  dashboard: DashboardPayload;
  selectedScenarioId: string;
  onSelectScenario: (id: string) => void;
  onBackToConfig: () => void;
}

export const ScheduleViewPage: React.FC<ScheduleViewPageProps> = ({
  dashboard,
  selectedScenarioId,
  onSelectScenario,
  onBackToConfig,
}) => {
  const scenario: ScenarioCard =
    dashboard.scenarios.find((s) => s.id === selectedScenarioId) ??
    dashboard.scenarios.find((s) => s.id === 'builtin-mixed-cost-10') ??
    dashboard.scenarios[0];

  const maxDays = scenario.days || 30;
  const [day, setDay] = useState<number>(Math.min(maxDays, maxDays >= 15 ? 9 : Math.max(3, maxDays - 2)));
  const [slotFilter, setSlotFilter] = useState<number | null>(1);
  const [selectedHub, setSelectedHub] = useState<string>('H01');
  const [hoveredTripId, setHoveredTripId] = useState<string | null>(null);
  const [listView, setListView] = useState<'optimized' | 'baseline'>('optimized');
  const [showTrend, setShowTrend] = useState(false);
  const [playing, setPlaying] = useState(false);

  const [optTopo, setOptTopo] = useState<TopologyPayload | null>(null);
  const [baseTopo, setBaseTopo] = useState<TopologyPayload | null>(null);
  const [dailyData, setDailyData] = useState<ScenarioDailyPayload | null>(null);
  const [fixedDaily, setFixedDaily] = useState<ScenarioDailyPayload | null>(null);

  useEffect(() => {
    const targetDay = scenario.days >= 15 ? 9 : Math.max(3, scenario.days - 2);
    setDay(Math.min(scenario.days, targetDay));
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
      if (opt.hubs.length && !opt.hubs.some((h) => h.id === selectedHub)) {
        setSelectedHub(opt.hubs[Math.min(1, opt.hubs.length - 1)].id);
      }
    });
    return () => {
      active = false;
    };
  }, [scenario.id, day, slotFilter, selectedHub]);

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

  useEffect(() => {
    if (!playing) return;
    const t = window.setInterval(() => setDay((d) => (d >= maxDays ? 1 : d + 1)), 2200);
    return () => window.clearInterval(t);
  }, [playing, maxDays]);

  const refBaselineTotal = scenario.builtin
    ? dashboard.fixed_baseline_total
    : scenario.paired_baseline_total ?? scenario.cost.total;
  const totalSaving = Math.max(0, refBaselineTotal - scenario.cost.total);
  const totalSavingPct = refBaselineTotal > 0 ? (totalSaving / refBaselineTotal) * 100 : 0;

  const envDelta = scenario.paired_baseline_env;
  const cageKg = scenario.physics?.cage_weight_kg ?? 48.6;
  const vNames = scenario.physics?.vehicle_names ?? { '30T': '30T 干线重卡', '14T': '14T 灵活中卡' };
  const labelFor = (kind: string) => vNames[kind] ?? kind;

  const optHubStats = new Map((optTopo?.hub_stats ?? []).map((h) => [h.hub, h]));
  const baseHubStats = new Map((baseTopo?.hub_stats ?? []).map((h) => [h.hub, h]));
  const curOptHub = optHubStats.get(selectedHub);
  const curBaseHub = baseHubStats.get(selectedHub);
  const curHubSaving = (curBaseHub?.cost ?? 0) - (curOptHub?.cost ?? 0);

  const displayedTopo = listView === 'optimized' ? optTopo : baseTopo;
  const curTrips = (displayedTopo?.trips ?? []).filter((t) => t.hub === selectedHub);

  // Build plain-language attribution sentence
  const attributionParts: string[] = [];
  if (scenario.serial_trips > 0) attributionParts.push(`多站串点合载 ${scenario.serial_trips} 趟`);
  if (scenario.total_swaps > 0) attributionParts.push(`大小车双向换型 ${scenario.total_swaps} 趟`);
  if (envDelta && envDelta.reduced_outside_trips > 0) attributionParts.push(`削减应急外包 ${envDelta.reduced_outside_trips} 趟`);
  const attributionText =
    totalSaving > 0
      ? `本方案通过 ${attributionParts.join('、') || '动态运力调节'}，较同场景固定班次累计节省 ${fmtYuan(totalSaving, 0)}（-${totalSavingPct.toFixed(2)}%）` +
        (envDelta && envDelta.saved_km > 0
          ? `，同时减少干线往返行驶 ${envDelta.saved_km.toLocaleString()} 公里、减排 CO₂ ${envDelta.saved_co2_tons} 吨。`
          : '。')
      : '当前方案为固定班次基准对照视图，切换至任意优化方案即可查看降本与减碳归因。';

  return (
    <div className="space-y-5">
      {/* Header Row */}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <div className="text-xs font-semibold tracking-wide mb-1" style={{ color: 'var(--accent-primary)' }}>
            STEP 2 · SCHEDULE & SAVINGS
          </div>
          <h2 className="text-2xl font-bold tracking-tight">清晰查看调度路线与省钱账单</h2>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            value={scenario.id}
            onChange={(e) => onSelectScenario(e.target.value)}
            className="text-xs font-semibold px-3.5 py-2 rounded-full border cursor-pointer"
            style={{ borderColor: 'var(--accent-primary)', backgroundColor: 'var(--bg-surface)', color: 'var(--text-primary)' }}
          >
            {dashboard.scenarios.map((s) => (
              <option key={s.id} value={s.id}>
                {s.builtin ? '[基准] ' : '[自建] '}{s.label} ({s.days}天)
              </option>
            ))}
          </select>
          <button
            onClick={() => void api.downloadExport(scenario.id, scenario.label)}
            className="apple-press inline-flex items-center gap-1.5 text-xs font-semibold px-3.5 py-2 rounded-full border cursor-pointer"
            style={{ borderColor: 'var(--border-strong)', backgroundColor: 'var(--bg-surface)', color: 'var(--text-primary)' }}
          >
            <Download className="w-3.5 h-3.5" style={{ color: 'var(--accent-primary)' }} /> {api.getEngineMode() === 'python' ? '导出 Excel' : '导出 CSV'}
          </button>
          <button
            onClick={onBackToConfig}
            className="apple-press inline-flex items-center gap-1.5 text-xs font-medium px-3.5 py-2 rounded-full border cursor-pointer"
            style={{ borderColor: 'var(--border-hairline)', backgroundColor: 'var(--bg-subtle)', color: 'var(--text-secondary)' }}
          >
            <SlidersHorizontal className="w-3.5 h-3.5" /> 返回改参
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
            <span className="font-bold px-2 py-0.5 rounded-full tabular-nums" style={{ backgroundColor: 'var(--accent-emerald-soft)', color: 'var(--accent-emerald)' }}>
              -{totalSavingPct.toFixed(2)}%
            </span>
            <span className="tabular-nums" style={{ color: 'var(--text-muted)' }}>原 {fmtYuan(refBaselineTotal, 0)}</span>
          </div>
        </div>

        <div className="bento-card p-5 space-y-2">
          <div className="text-xs font-medium" style={{ color: 'var(--text-muted)' }}>
            装载效率与独立审计
          </div>
          <div className="display-num text-2xl font-bold flex items-center gap-2">
            <span>{scenario.own_load_rate.toFixed(1)}%</span>
            <span className="inline-flex items-center gap-1 text-[11px] font-bold px-2 py-0.5 rounded-full" style={{ backgroundColor: 'var(--accent-emerald-soft)', color: 'var(--accent-emerald)' }}>
              <CheckCircle2 className="w-3 h-3" /> 0元过审
            </span>
          </div>
          <div className="text-[11px] tabular-nums" style={{ color: 'var(--text-muted)' }}>
            自有 {scenario.own_trips} 趟 · 外包 {scenario.outside_trips} 趟 · 换型 {scenario.total_swaps} 次
          </div>
        </div>

        <div
          className="bento-card p-5 space-y-2"
          style={{
            background: 'linear-gradient(145deg, rgba(5,150,105,0.09) 0%, var(--bg-surface) 72%)',
          }}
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

      {/* Plain-language Attribution Strip + Collapsible Trend */}
      <div className="bento-card px-5 py-3.5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3 text-xs">
          <div className="flex items-center gap-2 leading-relaxed">
            <span className="w-6 h-6 rounded-full inline-flex items-center justify-center shrink-0" style={{ backgroundColor: 'var(--accent-primary-soft)', color: 'var(--accent-primary)' }}>
              <Sparkles className="w-3.5 h-3.5" />
            </span>
            <span>{attributionText}</span>
          </div>
          <button
            onClick={() => setShowTrend((v) => !v)}
            className="text-xs font-semibold inline-flex items-center gap-1 shrink-0 cursor-pointer"
            style={{ color: 'var(--accent-primary)' }}
          >
            {showTrend ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
            {showTrend ? '收起日走势' : '展开每日成本走势'}
          </button>
        </div>

        {showTrend && dailyData && (
          <div className="pt-3 border-t" style={{ borderColor: 'var(--border-hairline)' }}>
            <DailyCostChart
              primary={dailyData.daily}
              primaryLabel={scenario.short_label}
              baseline={fixedDaily?.daily}
              baselineLabel="固定班次基准"
              selectedDay={day}
              onSelectDay={(d) => setDay(d)}
            />
          </div>
        )}
      </div>

      {/* Hub Fast Switcher Bar */}
      <div className="bento-card p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2 text-xs">
            <button onClick={() => setDay((d) => Math.max(1, d - 1))} className="apple-press p-1.5 rounded-full border cursor-pointer" style={{ borderColor: 'var(--border-hairline)' }}>
              <ChevronLeft className="w-4 h-4" />
            </button>
            <button onClick={() => setPlaying((p) => !p)} className="apple-press inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full font-semibold text-white cursor-pointer" style={{ backgroundColor: 'var(--accent-primary)' }}>
              {playing ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
              第 {day} / {maxDays} 天
            </button>
            <button onClick={() => setDay((d) => Math.min(maxDays, d + 1))} className="apple-press p-1.5 rounded-full border cursor-pointer" style={{ borderColor: 'var(--border-hairline)' }}>
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>

          <div className="flex items-center gap-1 p-1 rounded-full text-xs" style={{ backgroundColor: 'var(--bg-subtle)' }}>
            {[
              { val: 1, label: '早班 06:00' },
              { val: 2, label: '晚班 14:00' },
              { val: null, label: '全天双波次' },
            ].map((w) => (
              <button
                key={String(w.val)}
                onClick={() => setSlotFilter(w.val)}
                className="apple-press px-3 py-1 rounded-full font-semibold cursor-pointer"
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
        </div>

        <div className="flex items-center gap-2 overflow-x-auto pb-0.5">
          {(optTopo?.hubs ?? []).map((h) => {
            const oSt = optHubStats.get(h.id);
            const bSt = baseHubStats.get(h.id);
            const diff = (bSt?.cost ?? 0) - (oSt?.cost ?? 0);
            const active = selectedHub === h.id;
            return (
              <button
                key={h.id}
                onClick={() => {
                  setSelectedHub(h.id);
                  setHoveredTripId(null);
                }}
                className="apple-press px-3.5 py-2.5 rounded-[14px] border text-left shrink-0 cursor-pointer min-w-[116px]"
                style={{
                  borderColor: active ? 'var(--accent-primary)' : 'var(--border-hairline)',
                  backgroundColor: active ? 'var(--bg-active)' : 'var(--bg-subtle)',
                }}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-bold truncate" style={{ color: active ? 'var(--accent-primary)' : 'var(--text-primary)' }}>
                    {h.name && h.name !== h.id ? `${h.name}` : `中心 ${h.id}`}
                  </span>
                  <span className="text-[10px] tabular-nums shrink-0" style={{ color: 'var(--text-muted)' }}>
                    {(oSt?.own_trips ?? 0) + (oSt?.outside_trips ?? 0)}趟
                  </span>
                </div>
                <div className="text-[11px] font-bold tabular-nums mt-1" style={{ color: diff >= 0 ? 'var(--accent-emerald)' : 'var(--accent-rose)' }}>
                  {diff >= 0 ? `省 ${fmtYuan(diff)}` : `+${fmtYuan(-diff)}`}
                </div>
              </button>
            );
          })}
        </div>
      </div>

      {/* Main Stage: Spacious Single-Hub Flow Canvas + Side-by-Side Comparison */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
        <div className="xl:col-span-7 bento-card p-5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-[15px] font-bold tracking-tight">
                中心 {selectedHub} 发车路线图（第 {day} 天 · {slotFilter === 1 ? '早班' : slotFilter === 2 ? '晚班' : '全天'}）
              </h3>
              <p className="text-[11px] mt-0.5" style={{ color: 'var(--text-muted)' }}>
                {labelFor('30T')} / {labelFor('14T')} · 单笼 {cageKg} kg
              </p>
            </div>
            <div className="flex items-center gap-1 p-1 rounded-full text-xs" style={{ backgroundColor: 'var(--bg-subtle)' }}>
              <button
                onClick={() => { setListView('optimized'); setHoveredTripId(null); }}
                className="px-3 py-1 rounded-full font-semibold cursor-pointer"
                style={{
                  backgroundColor: listView === 'optimized' ? 'var(--bg-surface)' : 'transparent',
                  color: listView === 'optimized' ? 'var(--accent-primary)' : 'var(--text-secondary)',
                  boxShadow: listView === 'optimized' ? 'var(--shadow-pill)' : 'none',
                }}
              >
                优化后路线
              </button>
              <button
                onClick={() => { setListView('baseline'); setHoveredTripId(null); }}
                className="px-3 py-1 rounded-full font-semibold cursor-pointer"
                style={{
                  backgroundColor: listView === 'baseline' ? 'var(--bg-surface)' : 'transparent',
                  color: listView === 'baseline' ? 'var(--accent-rose)' : 'var(--text-secondary)',
                  boxShadow: listView === 'baseline' ? 'var(--shadow-pill)' : 'none',
                }}
              >
                原固定班次
              </button>
            </div>
          </div>

          <HubFocusCanvas
            data={displayedTopo}
            hubId={selectedHub}
            hoveredTripId={hoveredTripId}
            onHoverTrip={setHoveredTripId}
          />
        </div>

        <div className="xl:col-span-5 bento-card p-5 space-y-4">
          <div className="space-y-2.5">
            <h3 className="text-[15px] font-bold tracking-tight">中心 {selectedHub} 本班次省钱拆解</h3>
            <div className="grid grid-cols-2 gap-3 text-xs">
              <div className="bento-tile p-3.5">
                <div style={{ color: 'var(--text-muted)' }}>原固定班次</div>
                <div className="display-num text-lg font-bold mt-0.5">{fmtYuan(curBaseHub?.cost ?? 0)}</div>
                <div className="text-[11px] tabular-nums mt-0.5" style={{ color: 'var(--text-muted)' }}>
                  自有 {curBaseHub?.own_trips ?? 0} · 外包 <strong style={{ color: 'var(--accent-rose)' }}>{curBaseHub?.outside_trips ?? 0}</strong>
                </div>
              </div>
              <div className="p-3.5 rounded-[14px] border" style={{ borderColor: 'var(--accent-emerald)', backgroundColor: 'var(--accent-emerald-soft)' }}>
                <div style={{ color: 'var(--accent-emerald)' }} className="font-bold">
                  优化后（{curHubSaving >= 0 ? `省 ${fmtYuan(curHubSaving)}` : `增 ${fmtYuan(-curHubSaving)}`}）
                </div>
                <div className="display-num text-lg font-bold mt-0.5">{fmtYuan(curOptHub?.cost ?? 0)}</div>
                <div className="text-[11px] tabular-nums mt-0.5" style={{ color: 'var(--text-secondary)' }}>
                  自有 {curOptHub?.own_trips ?? 0} · 串点 {curOptHub?.serial_trips ?? 0} · 换型 {(curOptHub?.down_swaps ?? 0) + (curOptHub?.up_swaps ?? 0)}
                </div>
              </div>
            </div>
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between text-xs">
              <span className="font-bold">
                {listView === 'optimized' ? '优化方案发车单' : '原固定班次发车单'}（{curTrips.length} 趟）
              </span>
              <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>悬停高亮左图路线</span>
            </div>

            <div className="max-h-[430px] overflow-y-auto space-y-2 pr-1">
              {curTrips.map((t) => {
                const isHover = hoveredTripId === t.id;
                const badgeBg =
                  t.service === 'outside'
                    ? 'var(--accent-rose-soft)'
                    : t.swap_dir === 'down'
                    ? 'var(--accent-emerald-soft)'
                    : t.swap_dir === 'up'
                    ? 'var(--accent-violet-soft)'
                    : t.stops.length > 1
                    ? 'var(--accent-primary-soft)'
                    : 'var(--bg-subtle)';
                const badgeColor =
                  t.service === 'outside'
                    ? 'var(--accent-rose)'
                    : t.swap_dir === 'down'
                    ? 'var(--accent-emerald)'
                    : t.swap_dir === 'up'
                    ? 'var(--accent-violet)'
                    : t.stops.length > 1
                    ? 'var(--accent-primary)'
                    : 'var(--text-secondary)';
                const badgeText =
                  t.service === 'outside'
                    ? `外包 ${labelFor(t.vehicle_type)}`
                    : t.swap_dir === 'down'
                    ? `大换小 → ${labelFor(t.vehicle_type)}`
                    : t.swap_dir === 'up'
                    ? `小换大 → ${labelFor(t.vehicle_type)}`
                    : t.stops.length > 1
                    ? `串点 ${labelFor(t.vehicle_type)}`
                    : `直达 ${labelFor(t.vehicle_type)}`;

                const cargoTons = ((t.cages * cageKg) / 1000).toFixed(2);
                return (
                  <div
                    key={t.id}
                    onMouseEnter={() => setHoveredTripId(t.id)}
                    onMouseLeave={() => setHoveredTripId(null)}
                    className="p-3 rounded-[14px] border text-xs transition-all cursor-pointer"
                    style={{
                      borderColor: isHover ? 'var(--accent-primary)' : 'var(--border-hairline)',
                      backgroundColor: isHover ? 'var(--bg-active)' : 'var(--bg-surface)',
                    }}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2 min-w-0">
                        <span className="font-mono font-bold truncate">{t.vehicle || '临时外包车'}</span>
                        <span className="text-[10px] font-bold px-2 py-0.5 rounded-full shrink-0" style={{ backgroundColor: badgeBg, color: badgeColor }}>
                          {badgeText}
                        </span>
                      </div>
                      <span className="font-bold tabular-nums shrink-0">{fmtYuan(t.trip_cost + t.underload_cost + t.overflow_cost)}</span>
                    </div>
                    <div className="mt-1.5 flex items-center justify-between gap-2 text-[11px]" style={{ color: 'var(--text-secondary)' }}>
                      <span className="truncate font-medium">站点：{t.stops.join(' → ')}</span>
                      <span className="tabular-nums shrink-0">
                        {t.cages}/{t.capacity}笼 · {cargoTons}t ({t.load_rate}%)
                      </span>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
