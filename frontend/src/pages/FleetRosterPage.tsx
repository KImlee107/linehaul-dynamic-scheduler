import React, { useEffect, useState } from 'react';
import { CheckCircle2, ShieldAlert, Truck } from 'lucide-react';
import { api } from '../api/client';
import type { FleetPayload, ScenarioCard } from '../types/api';

interface FleetRosterPageProps {
  scenarios: ScenarioCard[];
}

export const FleetRosterPage: React.FC<FleetRosterPageProps> = ({ scenarios }) => {
  const [scenarioId, setScenarioId] = useState<string>('builtin-mixed-cost-10');
  const [hub, setHub] = useState<string>('H02');
  const [kindFilter, setKindFilter] = useState<string>('ALL');
  const [fleet, setFleet] = useState<FleetPayload | null>(null);
  const [selectedVehicle, setSelectedVehicle] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    api.getFleet(scenarioId, hub).then((res) => {
      if (!active) return;
      setFleet(res);
      setSelectedVehicle(res.vehicles[0]?.vehicle ?? null);
    });
    return () => {
      active = false;
    };
  }, [scenarioId, hub]);

  const vehicles = (fleet?.vehicles ?? []).filter((v) => kindFilter === 'ALL' || v.kind === kindFilter);
  const inspected = vehicles.find((v) => v.vehicle === selectedVehicle) ?? vehicles[0] ?? null;

  return (
    <div className="space-y-5">
      {/* Header & filters */}
      <div className="surface-card p-5 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <h2 className="text-lg font-bold tracking-tight">车队资产与六日连勤排班矩阵</h2>
            <p className="text-xs mt-1" style={{ color: 'var(--text-secondary)' }}>
              基于命题 1（同质车辆池聚合 + 最短连勤优先派车），确保 280 辆自有车严格满足“单日最多 1 趟、连续出勤不超过 6 天强制休整”硬约束。
            </p>
          </div>
          {fleet && (
            <div
              className="inline-flex items-center gap-1.5 text-xs font-semibold px-3 py-1.5 rounded-full"
              style={{
                backgroundColor: fleet.streak_rule_passed ? 'var(--accent-emerald-soft)' : 'var(--accent-rose-soft)',
                color: fleet.streak_rule_passed ? 'var(--accent-emerald)' : 'var(--accent-rose)',
              }}
            >
              {fleet.streak_rule_passed ? <CheckCircle2 className="w-4 h-4" /> : <ShieldAlert className="w-4 h-4" />}
              最大连续出勤 {fleet.max_streak_observed} 天 · {fleet.streak_rule_passed ? '0 次违规' : '存在超限'}
            </div>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-3 text-xs pt-2 border-t" style={{ borderColor: 'var(--border-hairline)' }}>
          <label className="flex items-center gap-1.5">
            <span style={{ color: 'var(--text-muted)' }}>调度方案：</span>
            <select
              value={scenarioId}
              onChange={(e) => setScenarioId(e.target.value)}
              className="px-2.5 py-1.5 rounded-lg border font-medium"
              style={{ borderColor: 'var(--border-strong)', backgroundColor: 'var(--bg-surface)' }}
            >
              {scenarios.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.builtin ? '' : '[自建] '}{s.label}
                </option>
              ))}
            </select>
          </label>

          <label className="flex items-center gap-1.5">
            <span style={{ color: 'var(--text-muted)' }}>枢纽中心：</span>
            <select
              value={hub}
              onChange={(e) => setHub(e.target.value)}
              className="px-2.5 py-1.5 rounded-lg border font-medium"
              style={{ borderColor: 'var(--border-strong)', backgroundColor: 'var(--bg-surface)' }}
            >
              {(fleet?.hubs ?? ['H01', 'H02', 'H03', 'H04', 'H05', 'H06', 'H07', 'H08', 'H09', 'H10']).map((h) => (
                <option key={h} value={h}>
                  枢纽 {h}
                </option>
              ))}
              <option value="ALL">全部 10 枢纽 (280 车)</option>
            </select>
          </label>

          <div className="flex items-center gap-1">
            {['ALL', '30T', '14T'].map((k) => (
              <button
                key={k}
                onClick={() => setKindFilter(k)}
                className="px-2.5 py-1 rounded-md font-medium cursor-pointer"
                style={{
                  backgroundColor: kindFilter === k ? 'var(--accent-primary)' : 'var(--bg-subtle)',
                  color: kindFilter === k ? '#ffffff' : 'var(--text-secondary)',
                }}
              >
                {k === 'ALL' ? '全部车型' : `${k} 车型`}
              </button>
            ))}
          </div>

          <div className="ml-auto flex items-center gap-3 text-[11px]">
            <span className="inline-flex items-center gap-1">
              <span className="w-3 h-3 rounded-sm bg-[#1d4ed8] inline-block" /> 直达出勤
            </span>
            <span className="inline-flex items-center gap-1">
              <span className="w-3 h-3 rounded-sm bg-[#059669] inline-block" /> 串点合载
            </span>
            <span className="inline-flex items-center gap-1">
              <span className="w-3 h-3 rounded-sm border inline-block" style={{ backgroundColor: 'var(--bg-subtle)', borderColor: 'var(--border-strong)' }} /> 休整日
            </span>
          </div>
        </div>
      </div>

      {/* Heatmap Matrix */}
      <div className="surface-card p-5 overflow-x-auto">
        {!fleet ? (
          <div className="py-16 text-center text-xs" style={{ color: 'var(--text-muted)' }}>
            正在载入车队连勤排班矩阵...
          </div>
        ) : (
          <table className="w-full text-[11px] border-collapse">
            <thead>
              <tr style={{ color: 'var(--text-muted)' }}>
                <th className="text-left py-1.5 pr-3 sticky left-0 z-10" style={{ backgroundColor: 'var(--bg-surface)' }}>
                  车牌号 / 车型
                </th>
                <th className="text-right py-1.5 pr-3">出勤</th>
                {Array.from({ length: 30 }, (_, i) => i + 1).map((d) => (
                  <th key={d} className="text-center py-1.5 px-0.5 font-medium tabular-nums min-w-[22px]">
                    {d}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {vehicles.slice(0, 60).map((v) => {
                const isSel = inspected?.vehicle === v.vehicle;
                return (
                  <tr
                    key={v.vehicle}
                    onClick={() => setSelectedVehicle(v.vehicle)}
                    className="cursor-pointer transition-colors"
                    style={{ backgroundColor: isSel ? 'var(--bg-active)' : undefined }}
                  >
                    <td
                      className="py-1 pr-3 font-mono font-semibold whitespace-nowrap sticky left-0"
                      style={{ backgroundColor: isSel ? 'var(--bg-active)' : 'var(--bg-surface)' }}
                    >
                      {v.vehicle}{' '}
                      <span
                        className="text-[10px] font-sans px-1 py-0.5 rounded ml-1"
                        style={{
                          backgroundColor: v.kind === '30T' ? 'var(--accent-primary-soft)' : 'var(--accent-emerald-soft)',
                          color: v.kind === '30T' ? 'var(--accent-primary)' : 'var(--accent-emerald)',
                        }}
                      >
                        {v.kind}
                      </span>
                    </td>
                    <td className="py-1 pr-3 text-right tabular-nums font-medium" style={{ color: 'var(--text-secondary)' }}>
                      {v.work_days}天
                    </td>
                    {v.days.map((cell) => {
                      const bg =
                        cell.status === 'serial'
                          ? '#059669'
                          : cell.status === 'direct'
                          ? '#1d4ed8'
                          : 'var(--bg-subtle)';
                      return (
                        <td key={cell.day} className="p-0.5">
                          <div
                            title={`${v.vehicle} 第${cell.day}天：${cell.worked ? `出勤 ${cell.route ?? ''} (${cell.cages}笼, 连勤${cell.streak}天)` : '休整'}`}
                            className="h-5 rounded-[3px] flex items-center justify-center text-[9px] font-bold tabular-nums"
                            style={{
                              backgroundColor: bg,
                              color: cell.worked ? '#ffffff' : 'var(--text-muted)',
                            }}
                          >
                            {cell.worked ? cell.streak : ''}
                          </div>
                        </td>
                      );
                    })}
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>

      {/* Selected Vehicle Trajectory Detail */}
      {inspected && (
        <div className="surface-card p-5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Truck className="w-4 h-4" style={{ color: 'var(--accent-primary)' }} />
              <h3 className="text-sm font-bold">
                单车 30 天履历追溯：{inspected.vehicle}（{inspected.kind} · 所属枢纽 {inspected.home_hub}）
              </h3>
            </div>
            <div className="text-xs tabular-nums" style={{ color: 'var(--text-secondary)' }}>
              累计出勤 <strong>{inspected.work_days}</strong> 天 · 休整 <strong>{30 - inspected.work_days}</strong> 天 · 最高连勤{' '}
              <strong style={{ color: 'var(--accent-emerald)' }}>{inspected.max_streak} 天 (≤ 6)</strong>
            </div>
          </div>

          <div className="grid grid-cols-5 sm:grid-cols-10 gap-2 text-[11px]">
            {inspected.days.map((d) => (
              <div
                key={d.day}
                className="p-2 rounded-lg border"
                style={{
                  borderColor: d.worked ? 'var(--border-strong)' : 'var(--border-hairline)',
                  backgroundColor: d.worked ? 'var(--bg-surface)' : 'var(--bg-subtle)',
                }}
              >
                <div className="flex items-center justify-between">
                  <span className="font-bold tabular-nums">D{d.day}</span>
                  <span
                    className="text-[10px] font-semibold"
                    style={{ color: d.status === 'serial' ? 'var(--accent-emerald)' : d.worked ? 'var(--accent-primary)' : 'var(--text-muted)' }}
                  >
                    {d.status === 'serial' ? '串点' : d.worked ? '直达' : '休整'}
                  </span>
                </div>
                <div className="mt-1 truncate font-mono text-[10px]" style={{ color: 'var(--text-secondary)' }}>
                  {d.route ?? '场站休整'}
                </div>
                <div className="text-[10px] tabular-nums" style={{ color: 'var(--text-muted)' }}>
                  {d.worked ? `${d.cages} 笼 · 连${d.streak}` : '连勤清零'}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};
