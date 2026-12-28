import React, { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Download,
  FileSpreadsheet,
  FolderKanban,
  Loader2,
  Play,
  RefreshCw,
  Save,
  Sliders,
  Sparkles,
  Trash2,
  Upload,
  XCircle,
  Zap,
} from 'lucide-react';
import { api, fmtYuan } from '../api/client';
import { TruckPhysicsBentoCard, calcEffectiveCap } from '../components/TruckPhysicsBentoCard';
import type { DraftPayload, ScenarioCard, SolverJobState } from '../types/api';

interface ConfigSolvePageProps {
  scenarios: ScenarioCard[];
  activeJob: SolverJobState | null;
  onJobStarted: (job: SolverJobState, autoJump?: boolean) => void;
  onInspectScenario: (scenarioId: string) => void;
  onScenariosChanged: () => void;
}

const FLEET_PRESETS = [
  {
    id: 'standard_30_14',
    title: '干线标配',
    sub: '120笼/18吨 + 60笼/8吨',
    large_name: '30T 干线重卡',
    small_name: '14T 灵活中卡',
    large_cap: 120,
    large_payload_tons: 18,
    large_rate: 6.0,
    large_min: 1200,
    large_fuel_l100km: 32,
    small_cap: 60,
    small_payload_tons: 8,
    small_rate: 5.0,
    small_min: 480,
    small_fuel_l100km: 19,
  },
  {
    id: 'heavy_40_20',
    title: '城际重载',
    sub: '160笼/28吨 + 80笼/14吨',
    large_name: '40T 挂车牵引',
    small_name: '20T 高栏厢货',
    large_cap: 160,
    large_payload_tons: 28,
    large_rate: 7.5,
    large_min: 1500,
    large_fuel_l100km: 38,
    small_cap: 80,
    small_payload_tons: 14,
    small_rate: 5.8,
    small_min: 600,
    small_fuel_l100km: 24,
  },
  {
    id: 'light_20_10',
    title: '轻快城际',
    sub: '90笼/10吨 + 45笼/4.5吨',
    large_name: '20T 城际中卡',
    small_name: '10T 轻快支线',
    large_cap: 90,
    large_payload_tons: 10,
    large_rate: 5.2,
    large_min: 900,
    large_fuel_l100km: 24,
    small_cap: 45,
    small_payload_tons: 4.5,
    small_rate: 4.2,
    small_min: 380,
    small_fuel_l100km: 15,
  },
];

const REGIMES = [
  { id: 'promo', label: '电商大促峰值', hint: '翻倍高峰与周末回落' },
  { id: 'normal', label: '常态平稳运营', hint: '工作日稳定小幅波动' },
  { id: 'peak_drop', label: '峰后断崖骤降', hint: '考验风控护栏抗低载' },
  { id: 'under_bias', label: '预报持续偏低', hint: '因果纠偏防爆仓外包' },
  { id: 'over_bias', label: '预报持续偏高', hint: '减少多余空跑发车' },
  { id: 'tidal', label: '潮汐局部爆仓', hint: '枢纽间货量冷热不均' },
];

const STRATEGIES = [
  { id: 'mixed_cost', label: '双向混合车型（成本优先）', badge: '推荐', desc: '允许串点 + 大小车双向互换 + 最大流精确追索' },
  { id: 'mixed_prot', label: '双向混合车型（风控护栏）', badge: '抗骤降', desc: '叠加峰后骤降 70% 低载安全垫，大促与极端天气首选' },
  { id: 'native_consol', label: '同车型多站串点', badge: '保守', desc: '仅允许同车型顺路合载，不跨车型替换' },
  { id: 'direct_dyn', label: '直达动态调车', badge: '对照', desc: '只动态增减直达车辆，不串点不换型' },
];

export const ConfigSolvePage: React.FC<ConfigSolvePageProps> = ({
  scenarios,
  activeJob,
  onJobStarted,
  onInspectScenario,
  onScenariosChanged,
}) => {
  const [subTab, setSubTab] = useState<'sandbox' | 'upload' | 'library'>('sandbox');

  // --- Core Sandbox Parameters ---
  const [label, setLabel] = useState('3枢纽极速体验方案');
  const [hubs, setHubs] = useState(3);
  const [linesPerHub, setLinesPerHub] = useState(8);
  const [days, setDays] = useState(7);
  const [demandMult, setDemandMult] = useState(1.0);
  const [cageWeightKg, setCageWeightKg] = useState(48.6);
  const [fleetPreset, setFleetPreset] = useState('standard_30_14');
  const [regime, setRegime] = useState('promo');
  const [strategy, setStrategy] = useState('mixed_cost');
  const [showAdvanced, setShowAdvanced] = useState(false);

  // --- Physical Vehicle Specs (Directly editable!) ---
  const [largeName, setLargeName] = useState('30T 干线重卡');
  const [smallName, setSmallName] = useState('14T 灵活中卡');
  const [largeCap, setLargeCap] = useState(120);
  const [smallCap, setSmallCap] = useState(60);
  const [largePayloadTons, setLargePayloadTons] = useState(18);
  const [smallPayloadTons, setSmallPayloadTons] = useState(8);
  const [avgSpeedKmh, setAvgSpeedKmh] = useState(66);
  const [unloadMin, setUnloadMin] = useState(18);
  const [largeFuel, setLargeFuel] = useState(32);
  const [smallFuel, setSmallFuel] = useState(19);

  // --- Advanced Logistics Constraints ---
  const [distanceProfile, setDistanceProfile] = useState<'short' | 'standard' | 'long'>('standard');
  const [altDayRatio, setAltDayRatio] = useState(0.2);
  const [largeLineRatio, setLargeLineRatio] = useState(0.7);
  const [largeRate, setLargeRate] = useState(6.0);
  const [largeMin, setLargeMin] = useState(1200);
  const [smallRate, setSmallRate] = useState(5.0);
  const [smallMin, setSmallMin] = useState(480);
  const [largeFleetPerHub, setLargeFleetPerHub] = useState(18);
  const [smallFleetPerHub, setSmallFleetPerHub] = useState(10);
  const [promoMult, setPromoMult] = useState(2.2);
  const [errorTier, setErrorTier] = useState(10);
  const [allowConsol, setAllowConsol] = useState(true);
  const [allowMixedSwap, setAllowMixedSwap] = useState(true);
  const [maxExtra, setMaxExtra] = useState<string>('');
  const [underloadThreshold, setUnderloadThreshold] = useState(0.7);
  const [underloadUnitCost, setUnderloadUnitCost] = useState(9);
  const [outsourcingMult, setOutsourcingMult] = useState(1.5);
  const [outsideLimit, setOutsideLimit] = useState(4);
  const [overflowUnitCost, setOverflowUnitCost] = useState(12);

  const [submitting, setSubmitting] = useState(false);
  const [toast, setToast] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // --- Upload & Inline Editor State ---
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [draft, setDraft] = useState<DraftPayload | null>(null);
  const [loadingDraft, setLoadingDraft] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [savingEdit, setSavingEdit] = useState(false);
  const [editorMode, setEditorMode] = useState<'tariff' | 'demand'>('tariff');
  const [dayFilter, setDayFilter] = useState(9);
  const [hubFilter, setHubFilter] = useState('H02');
  const [tariffEdits, setTariffEdits] = useState<Record<string, string>>({});
  const [demandEdits, setDemandEdits] = useState<
    Record<string, { day: number; line: string; slot: number; actual?: number; d1_forecast?: number; d2_forecast?: number }>
  >({});

  const applyPreset = (pid: string) => {
    setFleetPreset(pid);
    const p = FLEET_PRESETS.find((x) => x.id === pid);
    if (p) {
      setLargeName(p.large_name);
      setSmallName(p.small_name);
      setLargeCap(p.large_cap);
      setLargePayloadTons(p.large_payload_tons);
      setLargeRate(p.large_rate);
      setLargeMin(p.large_min);
      setLargeFuel(p.large_fuel_l100km);
      setSmallCap(p.small_cap);
      setSmallPayloadTons(p.small_payload_tons);
      setSmallRate(p.small_rate);
      setSmallMin(p.small_min);
      setSmallFuel(p.small_fuel_l100km);
    }
  };

  const loadDraft = async (did: string | null, d = dayFilter, h = hubFilter) => {
    setLoadingDraft(true);
    try {
      const res = await api.getDraft(did, d, h, errorTier);
      setDraft(res);
      setTariffEdits({});
      setDemandEdits({});
    } catch (err) {
      setToast({ type: 'err', text: (err as Error).message });
    } finally {
      setLoadingDraft(false);
    }
  };

  useEffect(() => {
    if (subTab === 'upload' && !draft) {
      void loadDraft(null, 9, 'H02');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [subTab]);

  const handleSandboxSolve = async (override?: Partial<Record<string, unknown>>) => {
    setSubmitting(true);
    setToast(null);
    try {
      const payload = {
        label: (override?.label as string) ?? (label.trim() || `${hubs}枢纽·${linesPerHub}站·${days}天方案`),
        hubs,
        lines_per_hub: linesPerHub,
        days,
        distance_profile: distanceProfile,
        alt_day_ratio: altDayRatio,
        large_line_ratio: largeLineRatio,
        fleet_preset: fleetPreset,
        large_name: largeName,
        small_name: smallName,
        large_cap: largeCap,
        small_cap: smallCap,
        large_payload_tons: largePayloadTons,
        small_payload_tons: smallPayloadTons,
        cage_weight_kg: cageWeightKg,
        avg_speed_kmh: avgSpeedKmh,
        unload_min: unloadMin,
        large_fuel_l100km: largeFuel,
        small_fuel_l100km: smallFuel,
        large_rate: largeRate,
        large_min: largeMin,
        small_rate: smallRate,
        small_min: smallMin,
        large_fleet_per_hub: largeFleetPerHub,
        small_fleet_per_hub: smallFleetPerHub,
        demand_multiplier: demandMult,
        scenario_regime: regime,
        promo_multiplier: promoMult,
        error_tier: errorTier,
        underload_threshold: underloadThreshold,
        underload_unit_cost: underloadUnitCost,
        outsourcing_multiplier: outsourcingMult,
        outside_limit: outsideLimit,
        overflow_unit_cost: overflowUnitCost,
        strategy,
        allow_consol: allowConsol,
        allow_mixed_swap: allowMixedSwap,
        max_extra: maxExtra.trim() ? Number(maxExtra) : null,
        ...override,
      };
      const job = await api.generateAndSolve(payload);
      onJobStarted(job, true);
      setToast({ type: 'ok', text: `已启动「${job.label}」生成与求解，完成后自动展示清晰路线图！` });
    } catch (err) {
      setToast({ type: 'err', text: (err as Error).message });
    } finally {
      setSubmitting(false);
    }
  };

  const handleFileUpload = async (file: File) => {
    setUploading(true);
    setToast(null);
    try {
      const res = await api.uploadDraftFile(file, errorTier);
      setDraft(res);
      setTariffEdits({});
      setDemandEdits({});
      setToast({
        type: res.validation.ok ? 'ok' : 'err',
        text: res.validation.ok
          ? `已导入「${file.name}」，数据安检全部通过！`
          : `已解析「${file.name}」，发现 ${res.validation.error_count} 项红灯错误，请按提示修正。`,
      });
    } catch (err) {
      setToast({ type: 'err', text: `上传失败：${(err as Error).message}` });
    } finally {
      setUploading(false);
    }
  };

  const handleSaveInlineEdits = async () => {
    if (!draft) return;
    const tUpdates = Object.entries(tariffEdits).map(([k, val]) => {
      const [code, kind] = k.split('::');
      return { 参数编码: code, 车型: kind, 数值: val };
    });
    const dUpdates = Object.values(demandEdits);
    if (!tUpdates.length && !dUpdates.length) return;
    setSavingEdit(true);
    try {
      await api.editDraft(draft.draft_id, {
        tariff_updates: tUpdates.length ? tUpdates : undefined,
        demand_updates: dUpdates.length ? dUpdates : undefined,
        error_tier: errorTier,
      });
      await loadDraft(draft.draft_id, dayFilter, hubFilter);
      setToast({ type: 'ok', text: `已保存 ${tUpdates.length + dUpdates.length} 处修改并完成安检！` });
    } catch (err) {
      setToast({ type: 'err', text: (err as Error).message });
    } finally {
      setSavingEdit(false);
    }
  };

  const handleDraftSolve = async () => {
    if (!draft) return;
    setSubmitting(true);
    setToast(null);
    try {
      const job = await api.startSolve({
        draft_id: draft.draft_id,
        label: label.trim() || '自定义导入数据方案',
        strategy,
        error_tier: errorTier,
        max_extra: maxExtra.trim() ? Number(maxExtra) : null,
      });
      onJobStarted(job, true);
      setToast({ type: 'ok', text: `已启动导入数据求解任务「${job.label}」，完成后自动展示结果！` });
    } catch (err) {
      setToast({ type: 'err', text: (err as Error).message });
    } finally {
      setSubmitting(false);
    }
  };

  const largeEff = calcEffectiveCap(largeCap, largePayloadTons, cageWeightKg, underloadThreshold);
  const smallEff = calcEffectiveCap(smallCap, smallPayloadTons, cageWeightKg, underloadThreshold);
  const effSmallCap = smallEff.effectiveCap >= largeEff.effectiveCap ? Math.max(20, largeEff.effectiveCap - 10) : smallEff.effectiveCap;

  const totalLines = hubs * linesPerHub;
  const totalVehicles = hubs * (largeFleetPerHub + smallFleetPerHub);
  const estSeconds = Math.max(3, Math.round((hubs * days * linesPerHub) / 80));
  const isJobRunning = activeJob && (activeJob.status === 'queued' || activeJob.status === 'running');
  const pendingEdits = Object.keys(tariffEdits).length + Object.keys(demandEdits).length;

  return (
    <div className="space-y-6">
      {/* Header + Segmented Sub-tab */}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <div className="text-xs font-semibold tracking-wide mb-1" style={{ color: 'var(--accent-primary)' }}>
            STEP 1 · PHYSICAL SANDBOX & SOLVER
          </div>
          <h2 className="text-2xl font-bold tracking-tight">配置你的干线调度场景</h2>
          <p className="text-xs mt-1.5" style={{ color: 'var(--text-secondary)' }}>
            自由定制车辆载重吨位、容积、单笼均重（自动判定泡货/重货）、中心与站点规模；也可上传自有 Excel 数据一键重算。
          </p>
        </div>

        <div className="flex items-center gap-1 p-1 rounded-full border" style={{ backgroundColor: 'var(--bg-subtle)', borderColor: 'var(--border-hairline)' }}>
          {[
            { id: 'sandbox' as const, label: '自由沙盘配置', icon: Sliders },
            { id: 'upload' as const, label: '上传 Excel / 明细编辑', icon: FileSpreadsheet },
            { id: 'library' as const, label: `已存方案库 (${scenarios.length})`, icon: FolderKanban },
          ].map((t) => {
            const Icon = t.icon;
            const active = subTab === t.id;
            return (
              <button
                key={t.id}
                onClick={() => setSubTab(t.id)}
                className="apple-press inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full text-xs font-semibold cursor-pointer"
                style={{
                  backgroundColor: active ? 'var(--bg-surface)' : 'transparent',
                  color: active ? 'var(--text-primary)' : 'var(--text-secondary)',
                  boxShadow: active ? 'var(--shadow-pill)' : 'none',
                }}
              >
                <Icon className="w-3.5 h-3.5" /> {t.label}
              </button>
            );
          })}
        </div>
      </div>

      {toast && (
        <div
          className="px-4 py-3 rounded-2xl text-xs font-medium flex items-center gap-2 border"
          style={{
            backgroundColor: toast.type === 'ok' ? 'var(--accent-emerald-soft)' : 'var(--accent-rose-soft)',
            borderColor: 'var(--border-hairline)',
            color: toast.type === 'ok' ? 'var(--accent-emerald)' : 'var(--accent-rose)',
          }}
        >
          {toast.type === 'ok' ? <CheckCircle2 className="w-4 h-4 shrink-0" /> : <AlertCircle className="w-4 h-4 shrink-0" />}
          <span>{toast.text}</span>
        </div>
      )}

      {subTab === 'sandbox' && (
        <div className="space-y-6">
          {/* 3 Apple Bento One-Click Starter Cards */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <button
              disabled={submitting || !!isJobRunning}
              onClick={() => {
                setHubs(3);
                setLinesPerHub(8);
                setDays(7);
                setDemandMult(1.0);
                setCageWeightKg(48.6);
                applyPreset('standard_30_14');
                setRegime('promo');
                setLabel('3枢纽·7天极速体验');
                void handleSandboxSolve({
                  label: '3枢纽·7天极速体验',
                  hubs: 3,
                  lines_per_hub: 8,
                  days: 7,
                  fleet_preset: 'standard_30_14',
                  large_name: '30T 干线重卡',
                  small_name: '14T 灵活中卡',
                  large_cap: 120,
                  large_payload_tons: 18,
                  small_cap: 60,
                  small_payload_tons: 8,
                  cage_weight_kg: 48.6,
                  demand_multiplier: 1.0,
                  scenario_regime: 'promo',
                });
              }}
              className="bento-card bento-interactive apple-press p-5 text-left cursor-pointer group disabled:opacity-50"
            >
              <div className="flex items-center justify-between">
                <span className="inline-flex items-center gap-1 text-[11px] font-bold px-2.5 py-0.5 rounded-full" style={{ backgroundColor: 'var(--accent-primary-soft)', color: 'var(--accent-primary)' }}>
                  <Zap className="w-3 h-3" /> 新手首选 · 约 6 秒
                </span>
                <ArrowRight className="w-4 h-4 opacity-40 group-hover:translate-x-1 transition-transform" />
              </div>
              <div className="text-[15px] font-bold mt-3 tracking-tight">3 枢纽 · 7 天极速体验</div>
              <p className="text-xs mt-1 leading-relaxed" style={{ color: 'var(--text-muted)' }}>
                泡货标配车队（48.6kg/笼），实时算出固定班次对照与清晰单枢纽流光路线。
              </p>
            </button>

            <button
              disabled={submitting || !!isJobRunning}
              onClick={() => {
                setHubs(3);
                setLinesPerHub(8);
                setDays(7);
                setDemandMult(0.95);
                setCageWeightKg(110);
                setLargeName('17.5米重货挂车');
                setSmallName('9.6米载重厢车');
                setLargeCap(120);
                setLargePayloadTons(11);
                setSmallCap(60);
                setSmallPayloadTons(5.5);
                setRegime('promo');
                setLabel('重货限重·载重瓶颈实测');
                void handleSandboxSolve({
                  label: '重货限重·载重瓶颈实测',
                  hubs: 3,
                  lines_per_hub: 8,
                  days: 7,
                  large_name: '17.5米重货挂车',
                  small_name: '9.6米载重厢车',
                  large_cap: 120,
                  large_payload_tons: 11,
                  small_cap: 60,
                  small_payload_tons: 5.5,
                  cage_weight_kg: 110,
                  demand_multiplier: 0.95,
                  scenario_regime: 'promo',
                });
              }}
              className="bento-card bento-interactive apple-press p-5 text-left cursor-pointer group disabled:opacity-50"
            >
              <div className="flex items-center justify-between">
                <span className="inline-flex items-center gap-1 text-[11px] font-bold px-2.5 py-0.5 rounded-full" style={{ backgroundColor: 'var(--accent-amber-soft)', color: 'var(--accent-amber)' }}>
                  <Sparkles className="w-3 h-3" /> 重货限重 · 约 6 秒
                </span>
                <ArrowRight className="w-4 h-4 opacity-40 group-hover:translate-x-1 transition-transform" />
              </div>
              <div className="text-[15px] font-bold mt-3 tracking-tight">重货实测：110kg/笼 载重受限</div>
              <p className="text-xs mt-1 leading-relaxed" style={{ color: 'var(--text-muted)' }}>
                车厢没塞满就已触达 11 吨限重红线，体验物理双约束如何实时改写排车决策。
              </p>
            </button>

            <button
              onClick={() => onInspectScenario('builtin-mixed-cost-10')}
              className="bento-card bento-interactive apple-press p-5 text-left cursor-pointer group"
            >
              <div className="flex items-center justify-between">
                <span className="inline-flex items-center gap-1 text-[11px] font-bold px-2.5 py-0.5 rounded-full" style={{ backgroundColor: 'var(--accent-emerald-soft)', color: 'var(--accent-emerald)' }}>
                  0 秒直达 · 全量基准
                </span>
                <ArrowRight className="w-4 h-4 opacity-40 group-hover:translate-x-1 transition-transform" />
              </div>
              <div className="text-[15px] font-bold mt-3 tracking-tight">10 枢纽 · 30 天标准全网</div>
              <p className="text-xs mt-1 leading-relaxed" style={{ color: 'var(--text-muted)' }}>
                直看 SynLinehaul-30D 审计结果：省 37.77%，减排 CO₂ 227.67 吨。
              </p>
            </button>
          </div>

          {/* Main Apple Bento Grid: Left 7 cols config | Right 5 cols Live Truck Physics & Launch */}
          <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
            <div className="xl:col-span-7 space-y-5">
              {/* Bento Card A: Network Scale & Cargo Weight */}
              <div className="bento-card p-6 space-y-5">
                <div className="flex items-center justify-between">
                  <h3 className="text-[15px] font-bold tracking-tight">路网规模与货物特性</h3>
                  <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>滑块 1:1 实时联动右侧物理卡车</span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div className="bento-tile p-4 space-y-2.5">
                    <div className="flex justify-between text-xs items-baseline">
                      <span className="font-semibold">中心（枢纽）数量</span>
                      <span className="display-num text-base font-bold" style={{ color: 'var(--accent-primary)' }}>{hubs} 个</span>
                    </div>
                    <input type="range" min={1} max={10} value={hubs} onChange={(e) => setHubs(Number(e.target.value))} className="apple-slider" />
                    <div className="flex justify-between text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
                      <span>1 中心极简</span><span>10 中心全网</span>
                    </div>
                  </div>

                  <div className="bento-tile p-4 space-y-2.5">
                    <div className="flex justify-between text-xs items-baseline">
                      <span className="font-semibold">每中心站点数</span>
                      <span className="display-num text-base font-bold" style={{ color: 'var(--accent-primary)' }}>{linesPerHub} 站</span>
                    </div>
                    <input type="range" min={4} max={12} value={linesPerHub} onChange={(e) => setLinesPerHub(Number(e.target.value))} className="apple-slider" />
                    <div className="flex justify-between text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
                      <span>4 站清晰</span><span>12 站高密</span>
                    </div>
                  </div>

                  <div className="bento-tile p-4 space-y-2.5">
                    <div className="flex justify-between text-xs items-baseline">
                      <span className="font-semibold">滚动排班天数</span>
                      <span className="display-num text-base font-bold" style={{ color: 'var(--accent-primary)' }}>{days} 天</span>
                    </div>
                    <input type="range" min={5} max={30} value={days} onChange={(e) => setDays(Number(e.target.value))} className="apple-slider" />
                    <div className="flex justify-between text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
                      <span>5 天极速</span><span>30 天整月</span>
                    </div>
                  </div>

                  <div className="bento-tile p-4 space-y-2.5">
                    <div className="flex justify-between text-xs items-baseline">
                      <span className="font-semibold">整体货量倍率</span>
                      <span className="display-num text-base font-bold" style={{ color: 'var(--accent-emerald)' }}>{demandMult.toFixed(1)}×</span>
                    </div>
                    <input type="range" min={0.5} max={2.0} step={0.1} value={demandMult} onChange={(e) => setDemandMult(Number(e.target.value))} className="apple-slider apple-slider-emerald" />
                    <div className="flex justify-between text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
                      <span>0.5× 淡季</span><span>1.0× 标准</span><span>2.0× 爆仓</span>
                    </div>
                  </div>
                </div>

                {/* Highlight slider: Cage Weight (bulky parcel vs heavy freight) */}
                <div className="bento-tile p-4 space-y-2.5">
                  <div className="flex flex-wrap justify-between items-baseline gap-2 text-xs">
                    <div>
                      <span className="font-semibold">单笼平均货重（泡货 ↔ 重货开关）</span>
                      <span className="ml-2 text-[11px]" style={{ color: 'var(--text-muted)' }}>
                        决定车厢是先“塞满空间”还是先“压满载重”
                      </span>
                    </div>
                    <span className="display-num text-base font-bold" style={{ color: 'var(--accent-amber)' }}>
                      {cageWeightKg.toFixed(1)} kg / 笼
                    </span>
                  </div>
                  <input type="range" min={20} max={180} step={0.5} value={cageWeightKg} onChange={(e) => setCageWeightKg(Number(e.target.value))} className="apple-slider apple-slider-amber" />
                  <div className="flex justify-between text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
                    <span>20kg（蓬松泡货）</span>
                    <span>48.6kg（标准快递）</span>
                    <span>110kg（机电/生鲜重货）</span>
                    <span>180kg（极重货）</span>
                  </div>
                </div>
              </div>

              {/* Bento Card B: Vehicle Names, Payload Tons & Volume Cages */}
              <div className="bento-card p-6 space-y-4">
                <h3 className="text-[15px] font-bold tracking-tight">自定义车型、载重量（吨）与车厢容积（笼）</h3>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                  {FLEET_PRESETS.map((p) => {
                    const active = fleetPreset === p.id;
                    return (
                      <button
                        key={p.id}
                        type="button"
                        onClick={() => applyPreset(p.id)}
                        className="apple-press p-3 rounded-[14px] border text-left cursor-pointer"
                        style={{
                          borderColor: active ? 'var(--accent-primary)' : 'var(--border-hairline)',
                          backgroundColor: active ? 'var(--bg-active)' : 'var(--bg-subtle)',
                        }}
                      >
                        <div className="text-xs font-bold" style={{ color: active ? 'var(--accent-primary)' : 'var(--text-primary)' }}>
                          {p.title}
                        </div>
                        <div className="text-[11px] mt-0.5 tabular-nums" style={{ color: 'var(--text-muted)' }}>
                          {p.sub}
                        </div>
                      </button>
                    );
                  })}
                </div>

                {/* Direct inline editable rows for both vehicles */}
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
                  <div className="bento-tile p-3.5 space-y-2.5">
                    <div className="text-[11px] font-bold" style={{ color: 'var(--accent-primary)' }}>主力大车规格</div>
                    <input type="text" value={largeName} onChange={(e) => setLargeName(e.target.value)} maxLength={18} className="w-full px-2.5 py-1.5 rounded-lg border font-semibold" style={{ borderColor: 'var(--border-strong)', backgroundColor: 'var(--bg-surface)' }} placeholder="自定义名称" />
                    <div className="grid grid-cols-2 gap-2">
                      <label className="space-y-1">
                        <span className="text-[10.5px]" style={{ color: 'var(--text-muted)' }}>额定载重 (吨)</span>
                        <input type="number" min={4} max={45} step={0.5} value={largePayloadTons} onChange={(e) => setLargePayloadTons(Number(e.target.value))} className="w-full px-2.5 py-1.5 rounded-lg border tabular-nums font-semibold" style={{ borderColor: 'var(--border-strong)', backgroundColor: 'var(--bg-surface)' }} />
                      </label>
                      <label className="space-y-1">
                        <span className="text-[10.5px]" style={{ color: 'var(--text-muted)' }}>车厢容积 (笼)</span>
                        <input type="number" min={60} max={240} step={10} value={largeCap} onChange={(e) => setLargeCap(Number(e.target.value))} className="w-full px-2.5 py-1.5 rounded-lg border tabular-nums font-semibold" style={{ borderColor: 'var(--border-strong)', backgroundColor: 'var(--bg-surface)' }} />
                      </label>
                    </div>
                  </div>

                  <div className="bento-tile p-3.5 space-y-2.5">
                    <div className="text-[11px] font-bold" style={{ color: 'var(--accent-sky)' }}>灵活小车规格</div>
                    <input type="text" value={smallName} onChange={(e) => setSmallName(e.target.value)} maxLength={18} className="w-full px-2.5 py-1.5 rounded-lg border font-semibold" style={{ borderColor: 'var(--border-strong)', backgroundColor: 'var(--bg-surface)' }} placeholder="自定义名称" />
                    <div className="grid grid-cols-2 gap-2">
                      <label className="space-y-1">
                        <span className="text-[10.5px]" style={{ color: 'var(--text-muted)' }}>额定载重 (吨)</span>
                        <input type="number" min={2} max={25} step={0.5} value={smallPayloadTons} onChange={(e) => setSmallPayloadTons(Number(e.target.value))} className="w-full px-2.5 py-1.5 rounded-lg border tabular-nums font-semibold" style={{ borderColor: 'var(--border-strong)', backgroundColor: 'var(--bg-surface)' }} />
                      </label>
                      <label className="space-y-1">
                        <span className="text-[10.5px]" style={{ color: 'var(--text-muted)' }}>车厢容积 (笼)</span>
                        <input type="number" min={30} max={180} step={5} value={smallCap} onChange={(e) => setSmallCap(Number(e.target.value))} className="w-full px-2.5 py-1.5 rounded-lg border tabular-nums font-semibold" style={{ borderColor: 'var(--border-strong)', backgroundColor: 'var(--bg-surface)' }} />
                      </label>
                    </div>
                  </div>
                </div>
              </div>

              {/* Bento Card C: Regime + Collapsible 20+ Advanced Physics & Tariff Options */}
              <div className="bento-card p-6 space-y-4">
                <h3 className="text-[15px] font-bold tracking-tight">现实货量波动剧本</h3>
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                  {REGIMES.map((r) => {
                    const active = regime === r.id;
                    return (
                      <button
                        key={r.id}
                        type="button"
                        onClick={() => setRegime(r.id)}
                        className="apple-press px-3 py-2.5 rounded-[14px] border text-left cursor-pointer"
                        style={{
                          borderColor: active ? 'var(--accent-primary)' : 'var(--border-hairline)',
                          backgroundColor: active ? 'var(--bg-active)' : 'var(--bg-subtle)',
                        }}
                      >
                        <div className="text-xs font-semibold" style={{ color: active ? 'var(--accent-primary)' : 'var(--text-primary)' }}>
                          {r.label}
                        </div>
                        <div className="text-[10.5px] mt-0.5 truncate" style={{ color: 'var(--text-muted)' }}>{r.hint}</div>
                      </button>
                    );
                  })}
                </div>

                <div className="pt-2 border-t" style={{ borderColor: 'var(--border-hairline)' }}>
                  <button
                    type="button"
                    onClick={() => setShowAdvanced((v) => !v)}
                    className="w-full flex items-center justify-between py-1.5 text-xs font-semibold cursor-pointer"
                    style={{ color: 'var(--accent-primary)' }}
                  >
                    <span>展开更多高级物理与运营参数（车速、卸货时间、油耗、运价、车队配比、考核红线）</span>
                    {showAdvanced ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
                  </button>

                  {showAdvanced && (
                    <div className="mt-4 space-y-4 text-xs">
                      <div className="bento-tile p-4 space-y-3">
                        <div className="font-bold">A. 物理工况、油耗与时效</div>
                        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                          <label className="space-y-1">
                            <span style={{ color: 'var(--text-muted)' }}>平均车速 (km/h)</span>
                            <input type="number" min={40} max={100} value={avgSpeedKmh} onChange={(e) => setAvgSpeedKmh(Number(e.target.value))} className="w-full px-2.5 py-1.5 rounded-lg border tabular-nums" style={{ borderColor: 'var(--border-strong)', backgroundColor: 'var(--bg-surface)' }} />
                          </label>
                          <label className="space-y-1">
                            <span style={{ color: 'var(--text-muted)' }}>单站卸货 (分钟)</span>
                            <input type="number" min={8} max={45} value={unloadMin} onChange={(e) => setUnloadMin(Number(e.target.value))} className="w-full px-2.5 py-1.5 rounded-lg border tabular-nums" style={{ borderColor: 'var(--border-strong)', backgroundColor: 'var(--bg-surface)' }} />
                          </label>
                          <label className="space-y-1">
                            <span style={{ color: 'var(--text-muted)' }}>大车油耗 (L/100km)</span>
                            <input type="number" min={15} max={55} value={largeFuel} onChange={(e) => setLargeFuel(Number(e.target.value))} className="w-full px-2.5 py-1.5 rounded-lg border tabular-nums" style={{ borderColor: 'var(--border-strong)', backgroundColor: 'var(--bg-surface)' }} />
                          </label>
                          <label className="space-y-1">
                            <span style={{ color: 'var(--text-muted)' }}>小车油耗 (L/100km)</span>
                            <input type="number" min={10} max={35} value={smallFuel} onChange={(e) => setSmallFuel(Number(e.target.value))} className="w-full px-2.5 py-1.5 rounded-lg border tabular-nums" style={{ borderColor: 'var(--border-strong)', backgroundColor: 'var(--bg-surface)' }} />
                          </label>
                        </div>
                      </div>

                      <div className="bento-tile p-4 space-y-3">
                        <div className="font-bold">B. 路网结构、运价与配车</div>
                        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                          <label className="space-y-1">
                            <span style={{ color: 'var(--text-muted)' }}>运距类型</span>
                            <select value={distanceProfile} onChange={(e) => setDistanceProfile(e.target.value as 'short' | 'standard' | 'long')} className="w-full px-2 py-1.5 rounded-lg border" style={{ borderColor: 'var(--border-strong)', backgroundColor: 'var(--bg-surface)' }}>
                              <option value="short">短途密集</option>
                              <option value="standard">区域标准</option>
                              <option value="long">长途干线</option>
                            </select>
                          </label>
                          <label className="space-y-1">
                            <span style={{ color: 'var(--text-muted)' }}>隔日班期比例</span>
                            <input type="number" min={0} max={0.4} step={0.05} value={altDayRatio} onChange={(e) => setAltDayRatio(Number(e.target.value))} className="w-full px-2.5 py-1.5 rounded-lg border tabular-nums" style={{ borderColor: 'var(--border-strong)', backgroundColor: 'var(--bg-surface)' }} />
                          </label>
                          <label className="space-y-1">
                            <span style={{ color: 'var(--text-muted)' }}>每中心大车 (辆)</span>
                            <input type="number" min={6} max={36} value={largeFleetPerHub} onChange={(e) => setLargeFleetPerHub(Number(e.target.value))} className="w-full px-2.5 py-1.5 rounded-lg border tabular-nums" style={{ borderColor: 'var(--border-strong)', backgroundColor: 'var(--bg-surface)' }} />
                          </label>
                          <label className="space-y-1">
                            <span style={{ color: 'var(--text-muted)' }}>每中心小车 (辆)</span>
                            <input type="number" min={4} max={24} value={smallFleetPerHub} onChange={(e) => setSmallFleetPerHub(Number(e.target.value))} className="w-full px-2.5 py-1.5 rounded-lg border tabular-nums" style={{ borderColor: 'var(--border-strong)', backgroundColor: 'var(--bg-surface)' }} />
                          </label>
                          <label className="space-y-1">
                            <span style={{ color: 'var(--text-muted)' }}>大车运价 (元/km)</span>
                            <input type="number" min={1} max={30} step={0.5} value={largeRate} onChange={(e) => setLargeRate(Number(e.target.value))} className="w-full px-2.5 py-1.5 rounded-lg border tabular-nums" style={{ borderColor: 'var(--border-strong)', backgroundColor: 'var(--bg-surface)' }} />
                          </label>
                          <label className="space-y-1">
                            <span style={{ color: 'var(--text-muted)' }}>大车保底 (元/趟)</span>
                            <input type="number" min={100} max={5000} step={50} value={largeMin} onChange={(e) => setLargeMin(Number(e.target.value))} className="w-full px-2.5 py-1.5 rounded-lg border tabular-nums" style={{ borderColor: 'var(--border-strong)', backgroundColor: 'var(--bg-surface)' }} />
                          </label>
                          <label className="space-y-1">
                            <span style={{ color: 'var(--text-muted)' }}>小车运价 (元/km)</span>
                            <input type="number" min={1} max={30} step={0.5} value={smallRate} onChange={(e) => setSmallRate(Number(e.target.value))} className="w-full px-2.5 py-1.5 rounded-lg border tabular-nums" style={{ borderColor: 'var(--border-strong)', backgroundColor: 'var(--bg-surface)' }} />
                          </label>
                          <label className="space-y-1">
                            <span style={{ color: 'var(--text-muted)' }}>小车保底 (元/趟)</span>
                            <input type="number" min={80} max={3000} step={40} value={smallMin} onChange={(e) => setSmallMin(Number(e.target.value))} className="w-full px-2.5 py-1.5 rounded-lg border tabular-nums" style={{ borderColor: 'var(--border-strong)', backgroundColor: 'var(--bg-surface)' }} />
                          </label>
                        </div>
                      </div>

                      <div className="bento-tile p-4 space-y-3">
                        <div className="font-bold">C. 考核红线与波动参数</div>
                        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                          <label className="space-y-1">
                            <span style={{ color: 'var(--text-muted)' }}>大促峰值倍率</span>
                            <input type="number" min={1.3} max={3.0} step={0.1} value={promoMult} onChange={(e) => setPromoMult(Number(e.target.value))} className="w-full px-2.5 py-1.5 rounded-lg border tabular-nums" style={{ borderColor: 'var(--border-strong)', backgroundColor: 'var(--bg-surface)' }} />
                          </label>
                          <label className="space-y-1">
                            <span style={{ color: 'var(--text-muted)' }}>预报误差档位</span>
                            <select value={errorTier} onChange={(e) => setErrorTier(Number(e.target.value))} className="w-full px-2 py-1.5 rounded-lg border" style={{ borderColor: 'var(--border-strong)', backgroundColor: 'var(--bg-surface)' }}>
                              <option value={5}>±5% 精准</option>
                              <option value={10}>±10% 常规</option>
                              <option value={20}>±20% 高波动</option>
                            </select>
                          </label>
                          <label className="space-y-1">
                            <span style={{ color: 'var(--text-muted)' }}>满载考核底线</span>
                            <input type="number" min={0.5} max={0.85} step={0.05} value={underloadThreshold} onChange={(e) => setUnderloadThreshold(Number(e.target.value))} className="w-full px-2.5 py-1.5 rounded-lg border tabular-nums" style={{ borderColor: 'var(--border-strong)', backgroundColor: 'var(--bg-surface)' }} />
                          </label>
                          <label className="space-y-1">
                            <span style={{ color: 'var(--text-muted)' }}>低载罚金 (元/笼)</span>
                            <input type="number" min={0} max={50} value={underloadUnitCost} onChange={(e) => setUnderloadUnitCost(Number(e.target.value))} className="w-full px-2.5 py-1.5 rounded-lg border tabular-nums" style={{ borderColor: 'var(--border-strong)', backgroundColor: 'var(--bg-surface)' }} />
                          </label>
                          <label className="space-y-1">
                            <span style={{ color: 'var(--text-muted)' }}>外包倍率</span>
                            <input type="number" min={1.1} max={3.0} step={0.1} value={outsourcingMult} onChange={(e) => setOutsourcingMult(Number(e.target.value))} className="w-full px-2.5 py-1.5 rounded-lg border tabular-nums" style={{ borderColor: 'var(--border-strong)', backgroundColor: 'var(--bg-surface)' }} />
                          </label>
                          <label className="space-y-1">
                            <span style={{ color: 'var(--text-muted)' }}>外包上限 (辆/班)</span>
                            <input type="number" min={2} max={6} value={outsideLimit} onChange={(e) => setOutsideLimit(Number(e.target.value))} className="w-full px-2.5 py-1.5 rounded-lg border tabular-nums" style={{ borderColor: 'var(--border-strong)', backgroundColor: 'var(--bg-surface)' }} />
                          </label>
                          <label className="space-y-1">
                            <span style={{ color: 'var(--text-muted)' }}>溢出处置 (元/笼)</span>
                            <input type="number" min={0} max={50} value={overflowUnitCost} onChange={(e) => setOverflowUnitCost(Number(e.target.value))} className="w-full px-2.5 py-1.5 rounded-lg border tabular-nums" style={{ borderColor: 'var(--border-strong)', backgroundColor: 'var(--bg-surface)' }} />
                          </label>
                          <label className="space-y-1">
                            <span style={{ color: 'var(--text-muted)' }}>绕行上限 (分钟)</span>
                            <input type="number" min={0} max={60} placeholder="不限" value={maxExtra} onChange={(e) => setMaxExtra(e.target.value)} className="w-full px-2.5 py-1.5 rounded-lg border tabular-nums" style={{ borderColor: 'var(--border-strong)', backgroundColor: 'var(--bg-surface)' }} />
                          </label>
                        </div>
                        <div className="flex flex-wrap gap-5 pt-1">
                          <label className="inline-flex items-center gap-2 cursor-pointer font-medium">
                            <input type="checkbox" checked={allowConsol} onChange={(e) => setAllowConsol(e.target.checked)} />
                            允许一车多站串点合载
                          </label>
                          <label className="inline-flex items-center gap-2 cursor-pointer font-medium">
                            <input type="checkbox" checked={allowMixedSwap} onChange={(e) => setAllowMixedSwap(e.target.checked)} />
                            允许大小车双向互换
                          </label>
                          <label className="inline-flex items-center gap-2 font-medium">
                            <span style={{ color: 'var(--text-muted)' }}>大车线路占比</span>
                            <input type="number" min={0.4} max={0.85} step={0.05} value={largeLineRatio} onChange={(e) => setLargeLineRatio(Number(e.target.value))} className="w-16 px-2 py-0.5 rounded border tabular-nums" style={{ borderColor: 'var(--border-strong)', backgroundColor: 'var(--bg-surface)' }} />
                          </label>
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              </div>
            </div>

            {/* Right 5 cols: Sticky Live Truck Physics Card + Launch Panel */}
            <div className="xl:col-span-5 space-y-5 sticky top-22">
              <TruckPhysicsBentoCard
                largeName={largeName}
                smallName={smallName}
                largeVolCap={largeCap}
                smallVolCap={smallCap}
                largePayloadTons={largePayloadTons}
                smallPayloadTons={smallPayloadTons}
                cageWeightKg={cageWeightKg}
                underloadThreshold={underloadThreshold}
                avgSpeedKmh={avgSpeedKmh}
                unloadMin={unloadMin}
              />

              <div className="bento-card p-6 space-y-4">
                <div className="grid grid-cols-2 gap-2.5 text-center">
                  {[
                    { k: '干线线路', v: `${totalLines} 条` },
                    { k: '自有车队', v: `${totalVehicles} 辆` },
                    { k: '有效装笼上限', v: `${largeEff.effectiveCap} / ${effSmallCap}` },
                    { k: '预计耗时', v: `约 ${estSeconds} 秒` },
                  ].map((item) => (
                    <div key={item.k} className="bento-tile p-3">
                      <div className="text-[10.5px]" style={{ color: 'var(--text-muted)' }}>{item.k}</div>
                      <div className="display-num text-base font-bold mt-0.5">{item.v}</div>
                    </div>
                  ))}
                </div>

                <div className="space-y-2.5 text-xs">
                  <input
                    type="text"
                    value={label}
                    onChange={(e) => setLabel(e.target.value)}
                    placeholder="为本次方案起个名字..."
                    className="w-full px-3.5 py-2.5 rounded-xl border text-xs font-medium"
                    style={{ borderColor: 'var(--border-strong)', backgroundColor: 'var(--bg-subtle)', color: 'var(--text-primary)' }}
                  />

                  <div className="space-y-1.5">
                    {STRATEGIES.map((st) => (
                      <label
                        key={st.id}
                        className="apple-press flex items-start gap-2.5 p-2.5 rounded-xl border cursor-pointer"
                        style={{
                          borderColor: strategy === st.id ? 'var(--accent-primary)' : 'var(--border-hairline)',
                          backgroundColor: strategy === st.id ? 'var(--bg-active)' : 'var(--bg-subtle)',
                        }}
                      >
                        <input type="radio" name="sb_strategy" checked={strategy === st.id} onChange={() => setStrategy(st.id)} className="mt-0.5" />
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1.5 font-semibold">
                            <span>{st.label}</span>
                            <span className="text-[10px] px-1.5 py-0.5 rounded-full" style={{ backgroundColor: 'var(--bg-surface)', color: 'var(--accent-primary)' }}>
                              {st.badge}
                            </span>
                          </div>
                          <div className="text-[10.5px] mt-0.5" style={{ color: 'var(--text-muted)' }}>{st.desc}</div>
                        </div>
                      </label>
                    ))}
                  </div>
                </div>

                <button
                  onClick={() => void handleSandboxSolve()}
                  disabled={submitting || !!isJobRunning}
                  className="apple-press w-full py-3.5 px-5 rounded-full text-sm font-bold text-white flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
                  style={{
                    background: 'linear-gradient(135deg, #0071e3 0%, #0284c7 100%)',
                    boxShadow: '0 8px 20px -6px rgba(0, 113, 227, 0.5)',
                  }}
                >
                  {submitting || isJobRunning ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      {isJobRunning ? `正在求解与审计 (${activeJob.progress_pct}%)` : '正在生成路网...'}
                    </>
                  ) : (
                    <>
                      <Play className="w-4 h-4" /> 生成物理场景并开始求解
                    </>
                  )}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {subTab === 'upload' && (
        <div className="space-y-5">
          <div className="bento-card p-6 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="text-sm font-bold">导入外部 Excel / CSV 模板或在线编辑</h3>
                <p className="text-xs mt-0.5" style={{ color: 'var(--text-muted)' }}>
                  支持完整 8 表 .xlsx 与轻量需求 .csv 模板，上传后自动触发安检仪体检。
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                <a href={api.fullExcelTemplateUrl()} className="apple-press inline-flex items-center gap-1.5 text-xs font-medium px-3.5 py-2 rounded-full border" style={{ borderColor: 'var(--border-strong)', backgroundColor: 'var(--bg-surface)', color: 'var(--text-primary)' }}>
                  <FileSpreadsheet className="w-3.5 h-3.5" style={{ color: 'var(--accent-emerald)' }} /> 下载全量 8 表模板 (.xlsx)
                </a>
                <a href={api.quickCsvTemplateUrl(errorTier)} className="apple-press inline-flex items-center gap-1.5 text-xs font-medium px-3.5 py-2 rounded-full border" style={{ borderColor: 'var(--border-strong)', backgroundColor: 'var(--bg-surface)', color: 'var(--text-primary)' }}>
                  <Download className="w-3.5 h-3.5" style={{ color: 'var(--accent-sky)' }} /> 下载轻量需求模板 (.csv)
                </a>
                <button onClick={() => void loadDraft(null, dayFilter, hubFilter)} className="apple-press inline-flex items-center gap-1.5 text-xs px-3 py-2 rounded-full border cursor-pointer" style={{ borderColor: 'var(--border-hairline)', backgroundColor: 'var(--bg-subtle)' }}>
                  <RefreshCw className="w-3.5 h-3.5" /> 恢复标准基准
                </button>
              </div>
            </div>

            <div
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => {
                e.preventDefault();
                const f = e.dataTransfer.files?.[0];
                if (f) void handleFileUpload(f);
              }}
              onClick={() => fileInputRef.current?.click()}
              className="border-2 border-dashed rounded-[18px] p-5 flex flex-wrap items-center justify-between gap-3 cursor-pointer"
              style={{ borderColor: 'var(--border-strong)', backgroundColor: 'var(--bg-subtle)' }}
            >
              <input ref={fileInputRef} type="file" accept=".xlsx,.csv" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; if (f) void handleFileUpload(f); e.target.value = ''; }} />
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-2xl flex items-center justify-center" style={{ backgroundColor: 'var(--accent-primary-soft)', color: 'var(--accent-primary)' }}>
                  {uploading ? <Loader2 className="w-5 h-5 animate-spin" /> : <Upload className="w-5 h-5" />}
                </div>
                <div>
                  <div className="text-xs font-bold">点击或拖拽上传 .xlsx / .csv 文件</div>
                  <div className="text-[11px]" style={{ color: 'var(--text-muted)' }}>红黄绿灯自动体检，精准定位错误到工作表和行列</div>
                </div>
              </div>
              <span className="text-xs font-semibold px-3.5 py-1.5 rounded-full border" style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-hairline)', color: 'var(--accent-primary)' }}>
                选择文件
              </span>
            </div>
          </div>

          <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
            <div className="xl:col-span-8 bento-card p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-1 p-1 rounded-full" style={{ backgroundColor: 'var(--bg-subtle)' }}>
                  <button onClick={() => setEditorMode('tariff')} className="px-3.5 py-1.5 rounded-full text-xs font-semibold cursor-pointer" style={{ backgroundColor: editorMode === 'tariff' ? 'var(--bg-surface)' : 'transparent', color: editorMode === 'tariff' ? 'var(--text-primary)' : 'var(--text-secondary)', boxShadow: editorMode === 'tariff' ? 'var(--shadow-pill)' : 'none' }}>
                    中文费率参数表
                  </button>
                  <button onClick={() => setEditorMode('demand')} className="px-3.5 py-1.5 rounded-full text-xs font-semibold cursor-pointer" style={{ backgroundColor: editorMode === 'demand' ? 'var(--bg-surface)' : 'transparent', color: editorMode === 'demand' ? 'var(--text-primary)' : 'var(--text-secondary)', boxShadow: editorMode === 'demand' ? 'var(--shadow-pill)' : 'none' }}>
                    每日货量与预测明细
                  </button>
                </div>
                <button
                  onClick={() => void handleSaveInlineEdits()}
                  disabled={savingEdit || pendingEdits === 0}
                  className="apple-press inline-flex items-center gap-1.5 text-xs font-semibold px-3.5 py-1.5 rounded-full text-white cursor-pointer disabled:opacity-45"
                  style={{ backgroundColor: 'var(--accent-emerald)' }}
                >
                  <Save className="w-3.5 h-3.5" /> 保存修改 ({pendingEdits})
                </button>
              </div>

              {loadingDraft || !draft ? (
                <div className="py-16 text-center text-xs" style={{ color: 'var(--text-muted)' }}>载入表格中...</div>
              ) : editorMode === 'tariff' ? (
                <div className="overflow-x-auto border rounded-[14px]" style={{ borderColor: 'var(--border-hairline)' }}>
                  <table className="w-full text-xs">
                    <thead>
                      <tr className="border-b text-left" style={{ backgroundColor: 'var(--bg-subtle)', borderColor: 'var(--border-hairline)', color: 'var(--text-muted)' }}>
                        <th className="py-2.5 px-3 whitespace-nowrap">参数名称</th>
                        <th className="py-2.5 px-3 whitespace-nowrap">适用对象</th>
                        <th className="py-2.5 px-3 whitespace-nowrap">当前数值</th>
                        <th className="py-2.5 px-3 whitespace-nowrap">单位</th>
                        <th className="py-2.5 px-3">通俗说明</th>
                      </tr>
                    </thead>
                    <tbody>
                      {draft.tariffs.map((row) => {
                        const key = `${row.参数编码}::${row.车型}`;
                        const val = tariffEdits[key] ?? row.数值;
                        const dirty = key in tariffEdits;
                        return (
                          <tr key={key} className="border-b" style={{ borderColor: 'var(--border-hairline)' }}>
                            <td className="py-2 px-3 font-semibold whitespace-nowrap">{row.中文名称 || row.参数编码}</td>
                            <td className="py-2 px-3 whitespace-nowrap">
                              <span className="px-2 py-0.5 rounded-full text-[11px] font-medium" style={{ backgroundColor: 'var(--bg-subtle)' }}>
                                {row.车型}
                              </span>
                            </td>
                            <td className="py-1.5 px-3">
                              <input type="text" value={val} onChange={(e) => setTariffEdits((prev) => ({ ...prev, [key]: e.target.value }))} className="w-24 px-2 py-1 rounded-lg border text-xs tabular-nums font-bold" style={{ borderColor: dirty ? 'var(--accent-primary)' : 'var(--border-strong)', backgroundColor: dirty ? 'var(--accent-primary-soft)' : 'var(--bg-surface)' }} />
                            </td>
                            <td className="py-2 px-3 whitespace-nowrap" style={{ color: 'var(--text-muted)' }}>{row.单位 ?? '-'}</td>
                            <td className="py-2 px-3 leading-relaxed" style={{ color: 'var(--text-secondary)' }}>{row.说明 ?? '-'}</td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              ) : (
                <div className="space-y-3">
                  <div className="flex flex-wrap items-center gap-3 text-xs">
                    <select value={dayFilter} onChange={(e) => { const d = Number(e.target.value); setDayFilter(d); void loadDraft(draft.draft_id, d, hubFilter); }} className="px-3 py-1.5 rounded-full border" style={{ borderColor: 'var(--border-strong)', backgroundColor: 'var(--bg-surface)' }}>
                      {Array.from({ length: draft.validation.stats.days || 30 }, (_, i) => i + 1).map((d) => <option key={d} value={d}>第 {d} 天</option>)}
                    </select>
                    <select value={hubFilter} onChange={(e) => { const h = e.target.value; setHubFilter(h); void loadDraft(draft.draft_id, dayFilter, h); }} className="px-3 py-1.5 rounded-full border" style={{ borderColor: 'var(--border-strong)', backgroundColor: 'var(--bg-surface)' }}>
                      <option value="ALL">全部中心</option>
                      {draft.hubs.map((h) => <option key={h} value={h}>中心 {h}</option>)}
                    </select>
                  </div>
                  <div className="overflow-auto max-h-[360px] border rounded-[14px]" style={{ borderColor: 'var(--border-hairline)' }}>
                    <table className="w-full text-xs">
                      <thead className="sticky top-0" style={{ backgroundColor: 'var(--bg-subtle)' }}>
                        <tr className="border-b text-left" style={{ borderColor: 'var(--border-hairline)', color: 'var(--text-muted)' }}>
                          <th className="py-2 px-3">线路</th>
                          <th className="py-2 px-2">班次</th>
                          <th className="py-2 px-2">车型</th>
                          <th className="py-2 px-2 text-right">参考笼量</th>
                          <th className="py-2 px-2 text-right">实际笼量</th>
                          <th className="py-2 px-2 text-right">D-1 预测</th>
                          <th className="py-2 px-2 text-right">D-2 预测</th>
                        </tr>
                      </thead>
                      <tbody>
                        {draft.demand_rows.map((r) => {
                          const rowKey = `${r.day}-${r.line}-${r.slot}`;
                          const cur = demandEdits[rowKey];
                          const setField = (field: 'actual' | 'd1_forecast' | 'd2_forecast', val: number) =>
                            setDemandEdits((prev) => ({
                              ...prev,
                              [rowKey]: { ...(prev[rowKey] ?? {}), day: r.day, line: r.line, slot: r.slot, [field]: Number.isNaN(val) ? 0 : Math.max(0, val) },
                            }));
                          return (
                            <tr key={rowKey} className="border-b" style={{ borderColor: 'var(--border-hairline)' }}>
                              <td className="py-1.5 px-3 font-semibold">{r.line}</td>
                              <td className="py-1.5 px-2">{r.slot === 1 ? '早班' : '晚班'}</td>
                              <td className="py-1.5 px-2">{r.kind}</td>
                              <td className="py-1.5 px-2 text-right tabular-nums" style={{ color: 'var(--text-muted)' }}>{r.reference}</td>
                              {(['actual', 'd1_forecast', 'd2_forecast'] as const).map((field) => (
                                <td key={field} className="py-1 px-2 text-right">
                                  <input type="number" min={0} value={cur?.[field] ?? r[field]} onChange={(e) => setField(field, Number(e.target.value))} className="w-16 px-1.5 py-0.5 rounded-md border text-right tabular-nums" style={{ borderColor: cur?.[field] !== undefined ? 'var(--accent-primary)' : 'var(--border-hairline)', backgroundColor: 'var(--bg-surface)' }} />
                                </td>
                              ))}
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </div>

            <div className="xl:col-span-4 bento-card p-5 space-y-4">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-bold">数据安检仪</h3>
                {draft && (
                  <span className="inline-flex items-center gap-1 text-xs font-semibold px-2.5 py-0.5 rounded-full" style={{ backgroundColor: draft.validation.ok ? 'var(--accent-emerald-soft)' : 'var(--accent-rose-soft)', color: draft.validation.ok ? 'var(--accent-emerald)' : 'var(--accent-rose)' }}>
                    {draft.validation.ok ? <><CheckCircle2 className="w-3.5 h-3.5" /> 绿灯通过</> : <><XCircle className="w-3.5 h-3.5" /> 红灯 ({draft.validation.error_count})</>}
                  </span>
                )}
              </div>
              {draft && (
                <div className="space-y-3 text-xs">
                  <div className="grid grid-cols-2 gap-2">
                    <div className="bento-tile p-3">天数 / 枢纽：<strong>{draft.validation.stats.days}天 / {draft.validation.stats.hubs}个</strong></div>
                    <div className="bento-tile p-3">线路 / 车队：<strong>{draft.validation.stats.lines}条 / {draft.validation.stats.vehicles}辆</strong></div>
                  </div>
                  {draft.validation.issues.length === 0 ? (
                    <div className="p-3 rounded-xl" style={{ backgroundColor: 'var(--accent-emerald-soft)', color: 'var(--accent-emerald)' }}>
                      全部 8 张数据表字段、外键、时窗与连勤校验通过（0 错误）。
                    </div>
                  ) : (
                    <div className="max-h-40 overflow-y-auto space-y-1.5">
                      {draft.validation.issues.map((iss, i) => (
                        <div key={i} className="p-2.5 rounded-xl flex items-start gap-1.5" style={{ backgroundColor: iss.severity === 'error' ? 'var(--accent-rose-soft)' : 'var(--accent-amber-soft)', color: iss.severity === 'error' ? 'var(--accent-rose)' : 'var(--accent-amber)' }}>
                          {iss.severity === 'error' ? <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" /> : <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />}
                          <span>[{iss.sheet}{iss.row ? ` 第${iss.row}行` : ''}] {iss.message}</span>
                        </div>
                      ))}
                    </div>
                  )}
                  <button
                    onClick={() => void handleDraftSolve()}
                    disabled={submitting || !draft.validation.ok || !!isJobRunning}
                    className="apple-press w-full py-2.5 px-4 rounded-full text-xs font-bold text-white flex items-center justify-center gap-2 cursor-pointer disabled:opacity-45"
                    style={{ backgroundColor: 'var(--accent-primary)' }}
                  >
                    <Play className="w-4 h-4" /> 用当前数据开始求解
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {subTab === 'library' && (
        <div className="bento-card overflow-hidden">
          <div className="px-6 py-4 border-b flex items-center justify-between" style={{ borderColor: 'var(--border-hairline)' }}>
            <div>
              <h3 className="text-sm font-bold">已存方案版本库（共 {scenarios.length} 套）</h3>
              <p className="text-xs mt-0.5" style={{ color: 'var(--text-muted)' }}>点「查看路线」进入第 2 步查看单枢纽清晰路线图、减碳归因与省钱对比</p>
            </div>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b text-left" style={{ backgroundColor: 'var(--bg-subtle)', borderColor: 'var(--border-hairline)', color: 'var(--text-muted)' }}>
                  <th className="py-2.5 px-5">方案名称</th>
                  <th className="py-2.5 px-3">来源</th>
                  <th className="py-2.5 px-3">周期</th>
                  <th className="py-2.5 px-3 text-right">总成本</th>
                  <th className="py-2.5 px-3 text-right">装载率</th>
                  <th className="py-2.5 px-3 text-right">碳排估算</th>
                  <th className="py-2.5 px-3 text-center">独立审计</th>
                  <th className="py-2.5 px-5 text-right">操作</th>
                </tr>
              </thead>
              <tbody>
                {scenarios.map((sc) => (
                  <tr key={sc.id} className="border-b" style={{ borderColor: 'var(--border-hairline)' }}>
                    <td className="py-3 px-5 font-semibold">{sc.label}</td>
                    <td className="py-3 px-3">
                      <span className="text-[10.5px] font-semibold px-2.5 py-0.5 rounded-full" style={{ backgroundColor: sc.builtin ? 'var(--bg-subtle)' : 'var(--accent-violet-soft)', color: sc.builtin ? 'var(--text-secondary)' : 'var(--accent-violet)' }}>
                        {sc.builtin ? '内置基准' : '自建方案'}
                      </span>
                    </td>
                    <td className="py-3 px-3 tabular-nums">{sc.days} 天</td>
                    <td className="py-3 px-3 text-right font-bold tabular-nums">{fmtYuan(sc.cost.total, 2)}</td>
                    <td className="py-3 px-3 text-right tabular-nums">{sc.own_load_rate.toFixed(1)}%</td>
                    <td className="py-3 px-3 text-right tabular-nums" style={{ color: 'var(--accent-emerald)' }}>
                      {sc.env ? `${sc.env.co2_tons} t` : '—'}
                    </td>
                    <td className="py-3 px-3 text-center">
                      <span className="font-semibold" style={{ color: sc.audit_passed ? 'var(--accent-emerald)' : 'var(--accent-rose)' }}>
                        {sc.audit_passed ? '0.00元通过' : '告警'}
                      </span>
                    </td>
                    <td className="py-3 px-5 text-right">
                      <div className="inline-flex items-center gap-2">
                        <button onClick={() => onInspectScenario(sc.id)} className="apple-press px-3 py-1 rounded-full text-[11px] font-semibold text-white cursor-pointer" style={{ backgroundColor: 'var(--accent-primary)' }}>
                          查看路线
                        </button>
                        <a href={api.exportScenarioUrl(sc.id)} className="px-2.5 py-1 rounded-full border text-[11px]" style={{ borderColor: 'var(--border-hairline)', color: 'var(--text-secondary)' }}>
                          导出
                        </a>
                        {!sc.builtin && (
                          <button
                            onClick={async () => {
                              await api.deleteScenario(sc.id);
                              onScenariosChanged();
                            }}
                            className="p-1 rounded-full hover:bg-red-500/10 cursor-pointer"
                            style={{ color: 'var(--accent-rose)' }}
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
};
