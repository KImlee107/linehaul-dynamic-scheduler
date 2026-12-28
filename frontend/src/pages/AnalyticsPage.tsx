import React, { useMemo, useState } from 'react';
import {
  CheckCircle2,
  Cpu,
  Gauge,
  Route,
  ShieldCheck,
  Sliders,
} from 'lucide-react';
import { fmtYuan } from '../api/client';
import { DistanceScatterChart, FrontierChart } from '../components/Charts';
import type { AnalyticsPayload } from '../types/api';

interface AnalyticsPageProps {
  analytics: AnalyticsPayload;
}

export const AnalyticsPage: React.FC<AnalyticsPageProps> = ({ analytics }) => {
  const [tab, setTab] = useState<'tradeoff' | 'stress'>('tradeoff');

  const frontierPoints = useMemo(
    () =>
      analytics.frontier.map((r) => ({
        cap: Number(r.limit_min ?? 0),
        templates: Number(r.wave_templates ?? 0),
        nativeCost: Number(r.native_cost ?? 0),
        mixedCost: Number(r.mixed_cost ?? 0),
        slack: Number(r.min_slack_mix ?? 0),
      })),
    [analytics.frontier]
  );

  const [activeCap, setActiveCap] = useState<number>(26);
  const [transferCount, setTransferCount] = useState<number>(3);

  const curFrontier =
    frontierPoints.find((p) => p.cap === activeCap) ?? frontierPoints[frontierPoints.length - 1];
  const corridorPoint =
    analytics.corridor.curve.find((c) => c.transfer_30t === transferCount) ?? analytics.corridor.best;

  const totalStressMonths = analytics.stress_90.reduce((s, r) => s + r.months, 0);
  const totalCostDone = analytics.stress_90.reduce((s, r) => s + r.cost_complete, 0);
  const totalProtDone = analytics.stress_90.reduce((s, r) => s + r.prot_complete, 0);

  return (
    <div className="space-y-6">
      {/* Header & Dual Tab Switcher */}
      <div className="surface-card p-5 flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-lg font-bold tracking-tight">运筹实验与因果风控审计中心</h2>
          <p className="text-xs mt-1" style={{ color: 'var(--text-secondary)' }}>
            全量呈现成本—时效帕累托前沿、10 枢纽运距梯度、跨仓空车调拨 ROI、90 月压力测试与最大流求解加速比验证。
          </p>
        </div>

        <div className="flex items-center gap-1 p-1 rounded-xl" style={{ backgroundColor: 'var(--bg-subtle)' }}>
          <button
            onClick={() => setTab('tradeoff')}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-semibold cursor-pointer"
            style={{
              backgroundColor: tab === 'tradeoff' ? 'var(--bg-surface)' : 'transparent',
              color: tab === 'tradeoff' ? 'var(--accent-primary)' : 'var(--text-secondary)',
            }}
          >
            <Sliders className="w-3.5 h-3.5" /> 策略权衡与灵敏度实验
          </button>
          <button
            onClick={() => setTab('stress')}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-semibold cursor-pointer"
            style={{
              backgroundColor: tab === 'stress' ? 'var(--bg-surface)' : 'transparent',
              color: tab === 'stress' ? 'var(--accent-emerald)' : 'var(--text-secondary)',
            }}
          >
            <ShieldCheck className="w-3.5 h-3.5" /> 90 月压力测试与合规审计
          </button>
        </div>
      </div>

      {tab === 'tradeoff' ? (
        <div className="space-y-6">
          {/* Row 1: Pareto Frontier + Distance Gradient */}
          <div className="grid grid-cols-1 xl:grid-cols-2 gap-6">
            <div className="surface-card p-5 space-y-4">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <h3 className="text-sm font-bold">串点绕行“成本—时效”帕累托前沿（0–58 min）</h3>
                  <p className="text-xs mt-0.5" style={{ color: 'var(--text-muted)' }}>
                    拖动下方滑块或点击曲线节点，观察 26 分钟黄金拐点如何释放 96.6% 的总降本潜力
                  </p>
                </div>
                <span
                  className="text-[11px] font-semibold px-2 py-0.5 rounded-full tabular-nums"
                  style={{ backgroundColor: 'var(--accent-emerald-soft)', color: 'var(--accent-emerald)' }}
                >
                  当前上限：{activeCap} min
                </span>
              </div>

              <FrontierChart points={frontierPoints} activeCap={activeCap} onSelectCap={setActiveCap} />

              {curFrontier && (
                <div className="space-y-3 pt-2 border-t" style={{ borderColor: 'var(--border-hairline)' }}>
                  <div className="flex flex-wrap gap-1.5">
                    {frontierPoints.map((pt) => (
                      <button
                        key={pt.cap}
                        onClick={() => setActiveCap(pt.cap)}
                        className="px-2 py-1 rounded text-[11px] font-semibold tabular-nums cursor-pointer"
                        style={{
                          backgroundColor: activeCap === pt.cap ? 'var(--accent-primary)' : 'var(--bg-subtle)',
                          color: activeCap === pt.cap ? '#ffffff' : 'var(--text-secondary)',
                        }}
                      >
                        {pt.cap}m
                      </button>
                    ))}
                  </div>
                  <div className="grid grid-cols-3 gap-3 text-xs">
                    <div className="subtle-panel p-2.5">
                      <div style={{ color: 'var(--text-muted)' }}>双向混合总成本</div>
                      <div className="font-bold tabular-nums mt-0.5">{fmtYuan(curFrontier.mixedCost)}</div>
                    </div>
                    <div className="subtle-panel p-2.5">
                      <div style={{ color: 'var(--text-muted)' }}>最晚卸毕最小余量</div>
                      <div className="font-bold tabular-nums mt-0.5" style={{ color: 'var(--accent-emerald)' }}>
                        {curFrontier.slack} 分钟
                      </div>
                    </div>
                    <div className="subtle-panel p-2.5">
                      <div style={{ color: 'var(--text-muted)' }}>可用波次串点模板</div>
                      <div className="font-bold tabular-nums mt-0.5">{curFrontier.templates} 个</div>
                    </div>
                  </div>
                </div>
              )}
            </div>

            <div className="surface-card p-5 space-y-4">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <h3 className="text-sm font-bold">10 枢纽运距梯度与换型节费回归分析</h3>
                  <p className="text-xs mt-0.5" style={{ color: 'var(--text-muted)' }}>
                    越靠近短途保底区间（99–140 km），30T→14T 换型打破 1,200 元保底价的降本弹性越大
                  </p>
                </div>
                <span
                  className="text-[11px] font-semibold px-2 py-0.5 rounded-full tabular-nums"
                  style={{ backgroundColor: 'var(--accent-primary-soft)', color: 'var(--accent-primary)' }}
                >
                  R² = {analytics.distance_gradient.r2.toFixed(2)}
                </span>
              </div>

              <DistanceScatterChart
                points={analytics.distance_gradient.points}
                slope={analytics.distance_gradient.slope_pct_per_km}
                intercept={analytics.distance_gradient.intercept}
              />

              <div className="grid grid-cols-3 gap-3 text-xs pt-2 border-t" style={{ borderColor: 'var(--border-hairline)' }}>
                <div className="subtle-panel p-2.5">
                  <div style={{ color: 'var(--text-muted)' }}>回归斜率</div>
                  <div className="font-bold tabular-nums mt-0.5">
                    {analytics.distance_gradient.slope_pct_per_km.toFixed(3)} pp/km
                  </div>
                </div>
                <div className="subtle-panel p-2.5">
                  <div style={{ color: 'var(--text-muted)' }}>统计显著性</div>
                  <div className="font-bold tabular-nums mt-0.5" style={{ color: 'var(--accent-emerald)' }}>
                    p &lt; 0.0001
                  </div>
                </div>
                <div className="subtle-panel p-2.5">
                  <div style={{ color: 'var(--text-muted)' }}>误差对冲降幅</div>
                  <div className="font-bold tabular-nums mt-0.5">
                    -{analytics.mechanisms.pooling_reduction_pct.toFixed(2)}%
                  </div>
                </div>
              </div>
            </div>
          </div>

          {/* Row 2: Inter-hub Corridor Transfer ROI Simulator + Resilience Mechanisms */}
          <div className="grid grid-cols-1 xl:grid-cols-12 gap-6">
            <div className="xl:col-span-7 surface-card p-5 space-y-4">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <div className="flex items-center gap-1.5 text-xs font-semibold" style={{ color: 'var(--accent-violet)' }}>
                    <Route className="w-3.5 h-3.5" /> 跨仓空车调拨收益模拟器
                  </div>
                  <h3 className="text-sm font-bold mt-0.5">
                    走廊 {analytics.corridor.corridor}（{analytics.corridor.km} km · 单车调拨费 ¥{analytics.corridor.unit_fee_cny} · 峰值第 {analytics.corridor.peak_day} 天）
                  </h3>
                </div>
                <span
                  className="text-xs font-bold px-2.5 py-1 rounded-lg tabular-nums"
                  style={{ backgroundColor: 'var(--accent-violet-soft)', color: 'var(--accent-violet)' }}
                >
                  调拨 {transferCount} 辆 30T
                </span>
              </div>

              <div className="space-y-1.5">
                <input
                  type="range"
                  min={0}
                  max={10}
                  step={1}
                  value={transferCount}
                  onChange={(e) => setTransferCount(Number(e.target.value))}
                  className="w-full accent-blue-700 cursor-pointer"
                />
                <div className="flex justify-between text-[11px] tabular-nums" style={{ color: 'var(--text-muted)' }}>
                  {Array.from({ length: 11 }, (_, i) => (
                    <span key={i} className={i === 3 ? 'font-bold text-emerald-600' : ''}>
                      {i}辆{i === 3 ? '(最优)' : ''}
                    </span>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
                <div className="subtle-panel p-3">
                  <div style={{ color: 'var(--text-muted)' }}>调拨空驶费</div>
                  <div className="text-base font-bold tabular-nums mt-0.5">{fmtYuan(corridorPoint.transfer_fee)}</div>
                </div>
                <div className="subtle-panel p-3">
                  <div style={{ color: 'var(--text-muted)' }}>净节省总额</div>
                  <div className="text-base font-bold tabular-nums mt-0.5" style={{ color: 'var(--accent-emerald)' }}>
                    {fmtYuan(corridorPoint.net_saving)}
                  </div>
                </div>
                <div className="subtle-panel p-3">
                  <div style={{ color: 'var(--text-muted)' }}>单向投入产出比 ROI</div>
                  <div className="text-base font-bold tabular-nums mt-0.5" style={{ color: 'var(--accent-primary)' }}>
                    {corridorPoint.roi_oneway.toFixed(2)}×
                  </div>
                </div>
                <div className="subtle-panel p-3">
                  <div style={{ color: 'var(--text-muted)' }}>剩余应急外包趟</div>
                  <div className="text-base font-bold tabular-nums mt-0.5">{corridorPoint.outsourced_trips} 趟</div>
                </div>
              </div>
            </div>

            <div className="xl:col-span-5 surface-card p-5 space-y-4">
              <div className="flex items-center gap-1.5 text-xs font-semibold" style={{ color: 'var(--accent-emerald)' }}>
                <Gauge className="w-3.5 h-3.5" /> 抗噪声稳定性机理拆解
              </div>
              <h3 className="text-sm font-bold">为什么预测误差从 5% 飙到 20%，总费用仅波动 0.27%？</h3>
              <div className="space-y-3 text-xs">
                <div className="subtle-panel p-3.5 space-y-1">
                  <div className="flex justify-between font-semibold">
                    <span>机理 1：70%–99% 免罚装载缓冲带</span>
                    <span className="tabular-nums" style={{ color: 'var(--accent-primary)' }}>
                      {analytics.mechanisms.buffer_pct.toFixed(2)}% 趟次
                    </span>
                  </div>
                  <p className="leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
                    全月 {analytics.mechanisms.own_trips} 趟自有车中，有 {analytics.mechanisms.buffer_trips_70_99} 趟落入 70%–99% 零额外罚金区间，天然吸收了中小幅预测偏差。
                  </p>
                </div>
                <div className="subtle-panel p-3.5 space-y-1">
                  <div className="flex justify-between font-semibold">
                    <span>机理 2：多站串点组内正负误差对冲</span>
                    <span className="tabular-nums" style={{ color: 'var(--accent-emerald)' }}>
                      误差下降 {analytics.mechanisms.pooling_reduction_pct.toFixed(2)}%
                    </span>
                  </div>
                  <p className="leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
                    在 {analytics.mechanisms.shared_groups} 个串点共享组中，{analytics.mechanisms.opposing_groups} 组存在高低互补抵消，使总绝对误差从{' '}
                    {analytics.mechanisms.ind_abs_err.toLocaleString()} 笼骤降至 {analytics.mechanisms.grp_abs_err.toLocaleString()} 笼。
                  </p>
                </div>
              </div>
            </div>
          </div>
        </div>
      ) : (
        <div className="space-y-6">
          {/* Stress Test & Computation KPIs */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="surface-card p-4">
              <div className="text-xs" style={{ color: 'var(--text-muted)' }}>
                90 个压力月全周期通关率
              </div>
              <div className="text-2xl font-bold tabular-nums mt-1" style={{ color: 'var(--accent-emerald)' }}>
                {totalProtDone} / {totalStressMonths}
              </div>
              <div className="text-[11px] mt-1" style={{ color: 'var(--text-secondary)' }}>
                风控版全通关（无护栏成本版 {totalCostDone}/{totalStressMonths}）
              </div>
            </div>

            <div className="surface-card p-4">
              <div className="text-xs" style={{ color: 'var(--text-muted)' }}>
                40 个稳态月误触发率
              </div>
              <div className="text-2xl font-bold tabular-nums mt-1" style={{ color: 'var(--accent-primary)' }}>
                0 次 (0.0%)
              </div>
              <div className="text-[11px] mt-1" style={{ color: 'var(--text-secondary)' }}>
                因果漂移守卫严格零误报，无额外损耗
              </div>
            </div>

            <div className="surface-card p-4">
              <div className="text-xs" style={{ color: 'var(--text-muted)' }}>
                D0 最大流精确追索中位耗时
              </div>
              <div className="text-2xl font-bold tabular-nums mt-1">
                {analytics.runtime_stats.med_flow_ms} ms
              </div>
              <div className="text-[11px] mt-1" style={{ color: 'var(--text-secondary)' }}>
                较整数规划 IP 提速 17.0× · 1,800 次子问题 0 误差
              </div>
            </div>

            <div className="surface-card p-4">
              <div className="text-xs" style={{ color: 'var(--text-muted)' }}>
                1,500 线路单日大规模压测
              </div>
              <div className="text-2xl font-bold tabular-nums mt-1" style={{ color: 'var(--accent-violet)' }}>
                {analytics.syn1500.runtime_sec} s
              </div>
              <div className="text-[11px] mt-1" style={{ color: 'var(--text-secondary)' }}>
                {analytics.syn1500.shifts.toLocaleString()} 班次 / {analytics.syn1500.total_cages.toLocaleString()} 笼 · 省{' '}
                {analytics.syn1500.saving_vs_fixed_pct}%
              </div>
            </div>
          </div>

          {/* 90-month stress test table */}
          <div className="surface-card overflow-hidden">
            <div className="px-5 py-4 border-b flex items-center justify-between" style={{ borderColor: 'var(--border-hairline)' }}>
              <div>
                <h3 className="text-sm font-bold">90 个压力测试月（9 类极端情景 × 10 月）成对风控验证明细</h3>
                <p className="text-xs mt-0.5" style={{ color: 'var(--text-muted)' }}>
                  覆盖稳态噪声、持续系统性高/低报、月中方向反转以及大促峰后骤降，全面验证因果漂移纠偏与 70% 低载风控护栏
                </p>
              </div>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr className="border-b text-left" style={{ backgroundColor: 'var(--bg-subtle)', borderColor: 'var(--border-hairline)', color: 'var(--text-muted)' }}>
                    <th className="py-2.5 px-4">压力测试情景</th>
                    <th className="py-2.5 px-3 text-right">月数</th>
                    <th className="py-2.5 px-3 text-right">纠偏前/后 MAPE</th>
                    <th className="py-2.5 px-3 text-right">漂移纠偏月均节费</th>
                    <th className="py-2.5 px-3 text-right">纠偏前后外包趟</th>
                    <th className="py-2.5 px-3 text-center">成本版通关</th>
                    <th className="py-2.5 px-4 text-center">风控护栏版通关</th>
                  </tr>
                </thead>
                <tbody>
                  {analytics.stress_90.map((row) => (
                    <tr key={row.key} className="border-b" style={{ borderColor: 'var(--border-hairline)' }}>
                      <td className="py-2.5 px-4 font-semibold">{row.label}</td>
                      <td className="py-2.5 px-3 text-right tabular-nums">{row.months}</td>
                      <td className="py-2.5 px-3 text-right tabular-nums">
                        {row.raw_mape.toFixed(2)}% →{' '}
                        <strong style={{ color: row.corr_mape < row.raw_mape ? 'var(--accent-emerald)' : undefined }}>
                          {row.corr_mape.toFixed(2)}%
                        </strong>
                      </td>
                      <td className="py-2.5 px-3 text-right tabular-nums font-semibold" style={{ color: (row.drift_saving_k_mean ?? 0) > 0 ? 'var(--accent-emerald)' : 'var(--text-muted)' }}>
                        {(row.drift_saving_k_mean ?? 0) > 0
                          ? `+¥${((row.drift_saving_k_mean ?? 0) * 1000).toLocaleString('zh-CN', { maximumFractionDigits: 0 })}/月`
                          : row.group === 'peak_drop'
                          ? '触发骤降护栏'
                          : '0（未误触）'}
                      </td>
                      <td className="py-2.5 px-3 text-right tabular-nums">
                        {typeof row.out_trips_raw === 'number' && typeof row.out_trips_corr === 'number'
                          ? `${row.out_trips_raw.toFixed(1)} → ${row.out_trips_corr.toFixed(1)}`
                          : '—'}
                      </td>
                      <td className="py-2.5 px-3 text-center tabular-nums font-semibold" style={{ color: row.cost_complete < row.months ? 'var(--accent-rose)' : 'var(--text-primary)' }}>
                        {row.cost_complete} / {row.months}
                      </td>
                      <td className="py-2.5 px-4 text-center">
                        <span
                          className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold tabular-nums"
                          style={{ backgroundColor: 'var(--accent-emerald-soft)', color: 'var(--accent-emerald)' }}
                        >
                          <CheckCircle2 className="w-3 h-3" /> {row.prot_complete} / {row.months}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          {/* 8-Rule Audit & Non-Anticipativity Card */}
          <div className="surface-card p-5 space-y-3">
            <div className="flex items-center gap-2 text-sm font-bold">
              <Cpu className="w-4 h-4" style={{ color: 'var(--accent-primary)' }} />
              <span>独立审计与非预期性（防未来信息泄露）核验体系</span>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4 text-xs">
              <div className="subtle-panel p-3.5 space-y-1">
                <div className="font-semibold" style={{ color: 'var(--accent-emerald)' }}>
                  ✓ 8 项结算与运营规则 0.00 元零差额
                </div>
                <p style={{ color: 'var(--text-secondary)' }}>
                  逐车核验货量守恒、额定装载上限、换型 70% 硬下限、1 笼/站卸货、时间窗/24:00 返场、六日连勤与五项 Decimal 精确计费。
                </p>
              </div>
              <div className="subtle-panel p-3.5 space-y-1">
                <div className="font-semibold" style={{ color: 'var(--accent-emerald)' }}>
                  ✓ 篡改第 15 天后 7,560 条未来记录零变动
                </div>
                <p style={{ color: 'var(--text-secondary)' }}>
                  严格隔离未来实际需求流（DemandStream），任何截止日前已锁定的 D-2 承诺、D-1 派车与已结日账均产生 0 行差异。
                </p>
              </div>
              <div className="subtle-panel p-3.5 space-y-1">
                <div className="font-semibold" style={{ color: 'var(--accent-emerald)' }}>
                  ✓ 生产级求解时效裕量（65.9×）
                </div>
                <p style={{ color: 'var(--text-secondary)' }}>
                  890 次子问题求解中，D-1 联合 MILP 中位仅 {analytics.runtime_stats.med_plan_ms} ms，峰值日全网合计{' '}
                  {analytics.runtime_stats.peak_day_sec} s，远低于 300 s 决策红线。
                </p>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
