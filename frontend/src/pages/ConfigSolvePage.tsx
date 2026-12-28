import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Download,
  FileSpreadsheet,
  FolderKanban,
  Loader2,
  Play,
  Sparkles,
  Trash2,
  Upload,
  X,
  Zap,
} from 'lucide-react';
import { api, fmtYuan } from '../api/client';
import { parseQuickCsvToNetwork } from '../engine/browserSolver';
import {
  NetworkStudioCanvas,
  STARTER_1HUB_6STOPS,
  STARTER_3HUB_REGIONAL,
  STARTER_8HUB_48STOPS,
  STARTER_EMPTY_1HUB,
} from '../components/NetworkStudioCanvas';
import { DEFAULT_TIME_RULES, minToTimeInput, timeInputToMin } from '../utils/routeSavings';
import { TruckPhysicsBentoCard, calcEffectiveCap } from '../components/TruckPhysicsBentoCard';
import type {
  CustomNetworkSpec,
  DraftPayload,
  EngineMode,
  ScenarioCard,
  SolverJobState,
  TopologyPayload,
} from '../types/api';

interface ConfigSolvePageProps {
  scenarios: ScenarioCard[];
  engineMode: EngineMode;
  activeJob: SolverJobState | null;
  tourOpen: boolean;
  onCloseTour: () => void;
  canvasResultId: string | null;
  onChangeCanvasResultId: (id: string | null) => void;
  onRenderHeaderAction: (node: React.ReactNode) => void;
  onJobStarted: (job: SolverJobState, showInCanvas?: boolean) => void;
  onInspectScenario: (scenarioId: string) => void;
  onScenariosChanged: () => void;
}

const FLEET_PRESETS = [
  {
    id: 'standard_30_14',
    title: '干线标配',
    sub: '120笼/18t + 60笼/8t',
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
    sub: '160笼/28t + 80笼/14t',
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
    sub: '90笼/10t + 45笼/4.5t',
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
  { id: 'promo', label: '电商大促峰值' },
  { id: 'normal', label: '常态平稳运营' },
  { id: 'peak_drop', label: '峰后断崖骤降' },
  { id: 'under_bias', label: '预报持续偏低' },
  { id: 'over_bias', label: '预报持续偏高' },
  { id: 'tidal', label: '潮汐局部爆仓' },
];

const STRATEGIES = [
  { id: 'mixed_cost', label: '混合成本优先', desc: '串点 + 双向换型' },
  { id: 'mixed_prot', label: '混合风控护栏', desc: '叠加峰后骤降缓冲' },
  { id: 'native_consol', label: '同型多站串点', desc: '仅同车型合载' },
  { id: 'direct_dyn', label: '直达动态调车', desc: '仅直达不串点' },
];

function cloneNet(net: CustomNetworkSpec): CustomNetworkSpec {
  return {
    hubs: net.hubs.map((h) => ({ ...h })),
    stops: net.stops.map((s) => ({ ...s })),
    pair_distance_overrides: net.pair_distance_overrides.map((o) => ({ ...o })),
  };
}

export const ConfigSolvePage: React.FC<ConfigSolvePageProps> = ({
  scenarios,
  engineMode,
  activeJob,
  tourOpen,
  onCloseTour,
  canvasResultId,
  onChangeCanvasResultId,
  onRenderHeaderAction,
  onJobStarted,
  onInspectScenario,
  onScenariosChanged,
}) => {
  const [network, setNetwork] = useState<CustomNetworkSpec>(() => cloneNet(STARTER_1HUB_6STOPS));
  const [fitKey, setFitKey] = useState(0);
  const [activeDrawer, setActiveDrawer] = useState<'none' | 'physics' | 'library'>('none');
  const [libTab, setLibTab] = useState<'templates' | 'upload' | 'saved'>('templates');

  useEffect(() => {
    if (tourOpen) setActiveDrawer('none');
  }, [tourOpen]);

  // In-canvas Result Mode state (default to 24h full day so Day & Night waves both run!)
  const [compareView, setCompareView] = useState<'optimized' | 'baseline'>('optimized');
  const [resDay, setResDay] = useState<number>(5);
  const [resSlot, setResSlot] = useState<number | null>(null);
  const [resPlaying, setResPlaying] = useState<boolean>(false);
  const [optTopo, setOptTopo] = useState<TopologyPayload | null>(null);
  const [baseTopo, setBaseTopo] = useState<TopologyPayload | null>(null);

  // Physics & solver config
  const [days, setDays] = useState(7);
  const [demandMult, setDemandMult] = useState(1.0);
  const [cageWeightKg, setCageWeightKg] = useState(48.6);
  const [fleetPreset, setFleetPreset] = useState('standard_30_14');
  const [regime, setRegime] = useState('promo');
  const [strategy, setStrategy] = useState('mixed_cost');
  const [showAdvanced, setShowAdvanced] = useState(false);

  const [largeName, setLargeName] = useState('30T 干线重卡');
  const [smallName, setSmallName] = useState('14T 灵活中卡');
  const [largeCap, setLargeCap] = useState(120);
  const [smallCap, setSmallCap] = useState(60);
  const [largePayloadTons, setLargePayloadTons] = useState(18);
  const [smallPayloadTons, setSmallPayloadTons] = useState(8);
  const [avgSpeedKmh, setAvgSpeedKmh] = useState(66);
  const [largeSpeedKmh, setLargeSpeedKmh] = useState(65);
  const [smallSpeedKmh, setSmallSpeedKmh] = useState(80);
  const [dayDepMin, setDayDepMin] = useState(360);
  const [nightDepMin, setNightDepMin] = useState(1080);
  const [dayCongestion, setDayCongestion] = useState(1.0);
  const [nightCongestion, setNightCongestion] = useState(0.85);
  const [daySlaMin, setDaySlaMin] = useState(570);
  const [nightSlaMin, setNightSlaMin] = useState(1290);
  const [returnCurfewMin, setReturnCurfewMin] = useState(1440);
  const [latePenaltyPerMin, setLatePenaltyPerMin] = useState(15);
  const [unloadMin, setUnloadMin] = useState(18);
  const [largeFuel, setLargeFuel] = useState(32);
  const [smallFuel, setSmallFuel] = useState(19);
  const [largeRate, setLargeRate] = useState(6.0);
  const [largeMin, setLargeMin] = useState(1200);
  const [smallRate, setSmallRate] = useState(5.0);
  const [smallMin, setSmallMin] = useState(480);
  const [allowConsol, setAllowConsol] = useState(true);
  const [allowMixedSwap, setAllowMixedSwap] = useState(true);
  const [maxExtra, setMaxExtra] = useState<string>('');
  const [underloadThreshold, setUnderloadThreshold] = useState(0.7);
  const [underloadUnitCost, setUnderloadUnitCost] = useState(9);
  const [outsourcingMult, setOutsourcingMult] = useState(1.5);
  const [outsideLimit, setOutsideLimit] = useState(4);
  const [overflowUnitCost, setOverflowUnitCost] = useState(12);
  const [customLabel, setCustomLabel] = useState('');

  const [submitting, setSubmitting] = useState(false);
  const [toast, setToast] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // Python mode Excel/CSV upload draft state
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [draft, setDraft] = useState<DraftPayload | null>(null);
  const [uploading, setUploading] = useState(false);

  const resultScenario = useMemo(
    () => (canvasResultId ? scenarios.find((s) => s.id === canvasResultId) ?? null : null),
    [canvasResultId, scenarios]
  );

  // Reset showcase day & view whenever a new result scenario opens in-canvas
  useEffect(() => {
    if (!resultScenario) {
      setOptTopo(null);
      setBaseTopo(null);
      setResPlaying(false);
      return;
    }
    const maxD = resultScenario.days || 7;
    setResDay(Math.min(maxD, maxD >= 15 ? 9 : Math.max(3, maxD - 2)));
    setResSlot(null);
    setCompareView('optimized');
    setActiveDrawer('none');
  }, [resultScenario?.id, resultScenario?.days]);

  // Fetch paired optimized & baseline topology for In-Canvas Result Mode
  useEffect(() => {
    if (!resultScenario) return;
    let active = true;
    Promise.all([
      api.getTopology(resultScenario.id, resDay, resSlot, false),
      api.getTopology(resultScenario.id, resDay, resSlot, true),
    ]).then(([opt, base]) => {
      if (!active) return;
      setOptTopo(opt);
      setBaseTopo(base);
    });
    return () => {
      active = false;
    };
  }, [resultScenario, resDay, resSlot]);

  useEffect(() => {
    if (!resPlaying || !resultScenario) return;
    const maxD = resultScenario.days || 7;
    const t = window.setInterval(() => setResDay((d) => (d >= maxD ? 1 : d + 1)), 2200);
    return () => window.clearInterval(t);
  }, [resPlaying, resultScenario]);

  // Auto-dismiss toast after 4s
  useEffect(() => {
    if (!toast) return;
    const t = window.setTimeout(() => setToast(null), 4200);
    return () => window.clearTimeout(t);
  }, [toast]);

  const largePhys = useMemo(
    () => calcEffectiveCap(largeCap, largePayloadTons, cageWeightKg, underloadThreshold),
    [largeCap, largePayloadTons, cageWeightKg, underloadThreshold]
  );
  const smallPhys = useMemo(
    () => calcEffectiveCap(smallCap, smallPayloadTons, cageWeightKg, underloadThreshold),
    [smallCap, smallPayloadTons, cageWeightKg, underloadThreshold]
  );

  const applyPreset = (pid: string) => {
    setFleetPreset(pid);
    const p = FLEET_PRESETS.find((x) => x.id === pid);
    if (!p) return;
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
  };

  const handleSolve = useCallback(
    async (overrideNet?: CustomNetworkSpec, overrideLabel?: string) => {
      const targetNet = overrideNet ?? network;
      if (!targetNet.stops.length) {
        setToast({ type: 'err', text: '请先在画布上至少添加 1 个站点后再求解。' });
        return;
      }
      setSubmitting(true);
      setToast(null);
      setActiveDrawer('none');
      try {
        const autoLabel =
          overrideLabel ||
          customLabel.trim() ||
          `${targetNet.hubs.length}中心·${targetNet.stops.length}站·${days}天自建路网`;
        const payload = {
          label: autoLabel,
          days,
          demand_multiplier: demandMult,
          cage_weight_kg: cageWeightKg,
          fleet_preset: fleetPreset,
          scenario_regime: regime,
          promo_multiplier: 2.0,
          error_tier: 10,
          strategy,
          large_name: largeName,
          small_name: smallName,
          large_cap: largeCap,
          small_cap: smallCap,
          large_payload_tons: largePayloadTons,
          small_payload_tons: smallPayloadTons,
          avg_speed_kmh: avgSpeedKmh,
          large_speed_kmh: largeSpeedKmh,
          small_speed_kmh: smallSpeedKmh,
          day_dep_min: dayDepMin,
          night_dep_min: nightDepMin,
          day_congestion: dayCongestion,
          night_congestion: nightCongestion,
          day_sla_min: daySlaMin,
          night_sla_min: nightSlaMin,
          return_curfew_min: returnCurfewMin,
          late_penalty_per_min: latePenaltyPerMin,
          unload_min: unloadMin,
          large_fuel_l100km: largeFuel,
          small_fuel_l100km: smallFuel,
          large_rate: largeRate,
          large_min: largeMin,
          small_rate: smallRate,
          small_min: smallMin,
          allow_consol: allowConsol,
          allow_mixed_swap: allowMixedSwap,
          max_extra: maxExtra.trim() ? Number(maxExtra) : null,
          underload_threshold: underloadThreshold,
          underload_unit_cost: underloadUnitCost,
          outsourcing_multiplier: outsourcingMult,
          outside_limit: outsideLimit,
          overflow_unit_cost: overflowUnitCost,
          transfer_per_km: 3.2,
          custom_network: targetNet,
        };
        const job = await api.generateAndSolve(payload);
        onJobStarted(job, true);
      } catch (err) {
        setToast({ type: 'err', text: (err as Error).message });
      } finally {
        setSubmitting(false);
      }
    },
    [
      network,
      customLabel,
      days,
      demandMult,
      cageWeightKg,
      fleetPreset,
      regime,
      strategy,
      largeName,
      smallName,
      largeCap,
      smallCap,
      largePayloadTons,
      smallPayloadTons,
      avgSpeedKmh,
      largeSpeedKmh,
      smallSpeedKmh,
      dayDepMin,
      nightDepMin,
      dayCongestion,
      nightCongestion,
      daySlaMin,
      nightSlaMin,
      returnCurfewMin,
      latePenaltyPerMin,
      unloadMin,
      largeFuel,
      smallFuel,
      largeRate,
      largeMin,
      smallRate,
      smallMin,
      allowConsol,
      allowMixedSwap,
      maxExtra,
      underloadThreshold,
      underloadUnitCost,
      outsourcingMult,
      outsideLimit,
      overflowUnitCost,
      onJobStarted,
    ]
  );

  // Mount clean primary CTA directly inside the slim top navigation bar
  const isBusy = submitting || activeJob?.status === 'running' || activeJob?.status === 'queued';
  useEffect(() => {
    onRenderHeaderAction(
      <button
        data-tour="solve-cta"
        disabled={isBusy || network.stops.length === 0}
        onClick={() => void handleSolve()}
        className="apple-press inline-flex items-center gap-1.5 px-4 py-1.5 rounded-full text-xs font-semibold text-white cursor-pointer disabled:opacity-50"
        style={{
          background: 'linear-gradient(135deg, #0071e3 0%, #0ea5e9 100%)',
          boxShadow: '0 4px 12px rgba(0, 113, 227, 0.28)',
        }}
      >
        {isBusy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Play className="w-3.5 h-3.5 fill-current" />}
        <span>{isBusy ? '求解中...' : '一键排班求解'}</span>
      </button>
    );
  }, [isBusy, network.stops.length, handleSolve, onRenderHeaderAction]);

  const loadTemplate = (kind: 'starter' | 'heavy' | 'regional' | 'mega' | 'empty') => {
    if (kind === 'starter') {
      setNetwork(cloneNet(STARTER_1HUB_6STOPS));
      setCageWeightKg(48.6);
      setLargePayloadTons(18);
      setSmallPayloadTons(8);
      setDays(7);
      setCustomLabel('');
      setToast({ type: 'ok', text: '已载入「1 中心 · 6 站点」示范路网' });
    } else if (kind === 'heavy') {
      setNetwork(cloneNet(STARTER_1HUB_6STOPS));
      setCageWeightKg(110);
      setLargeName('17.5米重货挂车');
      setSmallName('9.6米载重厢车');
      setLargePayloadTons(11);
      setSmallPayloadTons(5.5);
      setDays(7);
      setCustomLabel('重货限重·载重瓶颈实测');
      setToast({ type: 'ok', text: '已切换重货参数（110 kg/笼）：大车上限自动受限于载重！' });
    } else if (kind === 'regional') {
      setNetwork(cloneNet(STARTER_3HUB_REGIONAL));
      setCageWeightKg(48.6);
      setLargePayloadTons(18);
      setSmallPayloadTons(8);
      setDays(7);
      setCustomLabel('3中心·12站区域协作网');
      setToast({ type: 'ok', text: '已载入「3 中心 · 12 站点」区域协同路网' });
    } else if (kind === 'mega') {
      setNetwork(cloneNet(STARTER_8HUB_48STOPS));
      setCageWeightKg(48.6);
      setLargePayloadTons(18);
      setSmallPayloadTons(8);
      setDays(7);
      setCustomLabel('全国干线枢纽网（8中心·48站）');
      setToast({ type: 'ok', text: '已载入「8 中心 · 48 站点」全国超大干线枢纽网！可滚轮缩放或点任意中心聚焦。' });
    } else {
      setNetwork(cloneNet(STARTER_EMPTY_1HUB));
      setCustomLabel('自绘新路网');
      setToast({ type: 'ok', text: '已清空站点，点击左侧「加站点」自由绘制！' });
    }
    setActiveDrawer('none');
    onChangeCanvasResultId(null);
    setFitKey((k) => k + 1);
  };

  const handleUpload = async (file: File) => {
    setUploading(true);
    setToast(null);
    try {
      if (engineMode === 'browser') {
        const text = await file.text();
        const parsed = parseQuickCsvToNetwork(text);
        if (!parsed) throw new Error('CSV 格式不匹配，请先下载轻量 CSV 模板对照列名。');
        setNetwork(parsed);
        setActiveDrawer('none');
        setToast({ type: 'ok', text: `已导入 ${parsed.hubs.length} 个中心、${parsed.stops.length} 个站点到画布！` });
        return;
      }
      const res = await api.uploadDraftFile(file, 10);
      setDraft(res);
      setToast({
        type: res.validation.ok ? 'ok' : 'err',
        text: res.validation.ok
          ? `数据安检通过（0 错误），共 ${res.validation.stats.lines} 条线路`
          : `发现 ${res.validation.error_count} 项错误，请检查模板内容`,
      });
    } catch (err) {
      setToast({ type: 'err', text: (err as Error).message });
    } finally {
      setUploading(false);
    }
  };

  const handleDeleteScenario = async (id: string) => {
    try {
      await api.deleteScenario(id);
      if (canvasResultId === id) onChangeCanvasResultId(null);
      onScenariosChanged();
      setToast({ type: 'ok', text: '已删除该方案' });
    } catch (err) {
      setToast({ type: 'err', text: (err as Error).message });
    }
  };

  return (
    <div className="relative w-full overflow-hidden">
      {/* Full-bleed Figma / Apple Maps Spatial Canvas */}
      <NetworkStudioCanvas
        network={network}
        onChangeNetwork={setNetwork}
        cageWeightKg={cageWeightKg}
        largeName={largeName}
        smallName={smallName}
        largeEffCap={largePhys.effectiveCap}
        smallEffCap={smallPhys.effectiveCap}
        largeLimiting={largePhys.limiting}
        smallLimiting={smallPhys.limiting}
        days={days}
        unloadMin={unloadMin}
        fitKey={fitKey}
        timeRules={{
          ...DEFAULT_TIME_RULES,
          large_speed_kmh: largeSpeedKmh,
          small_speed_kmh: smallSpeedKmh,
          day_dep_min: dayDepMin,
          night_dep_min: nightDepMin,
          day_congestion: dayCongestion,
          night_congestion: nightCongestion,
          day_sla_min: daySlaMin,
          night_sla_min: nightSlaMin,
          return_curfew_min: returnCurfewMin,
          late_penalty_per_min: latePenaltyPerMin,
        }}
        activeDrawer={activeDrawer}
        onOpenPhysics={() => setActiveDrawer((d) => (d === 'physics' ? 'none' : 'physics'))}
        onOpenLibrary={() => setActiveDrawer((d) => (d === 'library' ? 'none' : 'library'))}
        resultView={
          resultScenario
            ? {
                scenario: resultScenario,
                optTopo,
                baseTopo,
                compareView,
                onChangeCompareView: setCompareView,
                day: resDay,
                maxDays: resultScenario.days || 7,
                slot: resSlot,
                playing: resPlaying,
                onChangeDay: setResDay,
                onChangeSlot: setResSlot,
                onTogglePlay: () => setResPlaying((p) => !p),
                onExitResult: () => onChangeCanvasResultId(null),
                onOpenBillPage: () => onInspectScenario(resultScenario.id),
              }
            : null
        }
      />

      {/* Crisp floating toast notification */}
      {toast && (
        <div
          className="fixed top-[72px] left-1/2 -translate-x-1/2 z-40 px-4 py-2 rounded-full border text-xs font-semibold flex items-center gap-2 studio-floating-panel"
          style={{
            borderColor: toast.type === 'ok' ? 'var(--accent-emerald)' : 'var(--accent-rose)',
            color: toast.type === 'ok' ? 'var(--accent-emerald)' : 'var(--accent-rose)',
          }}
        >
          <CheckCircle2 className="w-3.5 h-3.5" />
          <span>{toast.text}</span>
        </div>
      )}

      {/* Slide-over Drawer: Vehicle Physics & Rules */}
      {activeDrawer === 'physics' && (
        <div
          className="fixed top-[68px] bottom-4 left-[88px] z-30 w-[410px] max-w-[calc(100vw-108px)] rounded-[24px] border studio-floating-panel flex flex-col overflow-hidden"
        >
          <div className="px-5 py-4 border-b flex items-center justify-between" style={{ borderColor: 'var(--border-hairline)' }}>
            <div>
              <h2 className="text-[15px] font-bold">车型载重、24h时效与策略</h2>
              <p className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                实时联动容积/载重双约束、车速拥堵与 SLA 截点
              </p>
            </div>
            <button
              onClick={() => setActiveDrawer('none')}
              className="p-1.5 rounded-full hover:bg-black/5 cursor-pointer"
              aria-label="关闭抽屉"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="flex-1 overflow-y-auto p-5 space-y-4 text-xs">
            {/* Live Dual-Constraint Physics Card */}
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

            {/* Core Sliders */}
            <div className="space-y-3 p-3.5 rounded-2xl border" style={{ backgroundColor: 'var(--bg-canvas)', borderColor: 'var(--border-hairline)' }}>
              <label className="block space-y-1">
                <div className="flex justify-between">
                  <span className="font-semibold">单笼平均货重</span>
                  <span className="font-bold tabular-nums" style={{ color: 'var(--accent-amber)' }}>
                    {cageWeightKg.toFixed(1)} kg / 笼
                  </span>
                </div>
                <input
                  type="range"
                  min={20}
                  max={180}
                  step={1}
                  value={cageWeightKg}
                  onChange={(e) => setCageWeightKg(Number(e.target.value))}
                  className="apple-slider apple-slider-amber"
                />
              </label>

              <label className="block space-y-1">
                <div className="flex justify-between">
                  <span className="font-semibold">排班仿真天数</span>
                  <span className="font-bold tabular-nums">{days} 天</span>
                </div>
                <input
                  type="range"
                  min={5}
                  max={30}
                  step={1}
                  value={days}
                  onChange={(e) => setDays(Number(e.target.value))}
                  className="apple-slider"
                />
              </label>

              <label className="block space-y-1">
                <div className="flex justify-between">
                  <span className="font-semibold">整体货量倍率</span>
                  <span className="font-bold tabular-nums">{demandMult.toFixed(1)}×</span>
                </div>
                <input
                  type="range"
                  min={0.5}
                  max={2.0}
                  step={0.1}
                  value={demandMult}
                  onChange={(e) => setDemandMult(Number(e.target.value))}
                  className="apple-slider"
                />
              </label>
            </div>

            {/* Fleet presets */}
            <div className="space-y-2">
              <div className="font-semibold" style={{ color: 'var(--text-secondary)' }}>车型快捷包</div>
              <div className="grid grid-cols-3 gap-2">
                {FLEET_PRESETS.map((p) => (
                  <button
                    key={p.id}
                    onClick={() => applyPreset(p.id)}
                    className="apple-press p-2 rounded-xl border text-left cursor-pointer"
                    style={{
                      borderColor: fleetPreset === p.id ? 'var(--accent-primary)' : 'var(--border-hairline)',
                      backgroundColor: fleetPreset === p.id ? 'var(--accent-primary-soft)' : 'var(--bg-surface)',
                    }}
                  >
                    <div className="font-bold text-[11.5px]">{p.title}</div>
                    <div className="text-[9.5px] mt-0.5 tabular-nums" style={{ color: 'var(--text-muted)' }}>
                      {p.sub}
                    </div>
                  </button>
                ))}
              </div>
            </div>

            {/* Inline editable Large & Small vehicle specs */}
            <div className="grid grid-cols-2 gap-2.5">
              {[
                {
                  tag: '主力大车',
                  name: largeName,
                  setName: setLargeName,
                  tons: largePayloadTons,
                  setTons: setLargePayloadTons,
                  vol: largeCap,
                  setVol: setLargeCap,
                },
                {
                  tag: '灵活小车',
                  name: smallName,
                  setName: setSmallName,
                  tons: smallPayloadTons,
                  setTons: setSmallPayloadTons,
                  vol: smallCap,
                  setVol: setSmallCap,
                },
              ].map((v) => (
                <div key={v.tag} className="p-3 rounded-2xl border space-y-2" style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-hairline)' }}>
                  <div className="text-[10px] font-bold" style={{ color: 'var(--accent-primary)' }}>{v.tag}</div>
                  <input
                    value={v.name}
                    onChange={(e) => v.setName(e.target.value)}
                    className="w-full px-2 py-1 rounded-lg border text-[11.5px] font-semibold outline-none"
                    style={{ borderColor: 'var(--border-hairline)', backgroundColor: 'var(--bg-canvas)' }}
                  />
                  <label className="flex items-center justify-between text-[11px]">
                    <span style={{ color: 'var(--text-muted)' }}>载重(t)</span>
                    <input
                      type="number"
                      min={2}
                      max={45}
                      step={0.5}
                      value={v.tons}
                      onChange={(e) => v.setTons(Number(e.target.value) || 4)}
                      className="w-14 px-1.5 py-0.5 rounded-lg border text-right font-bold tabular-nums outline-none"
                      style={{ borderColor: 'var(--border-hairline)', backgroundColor: 'var(--bg-canvas)' }}
                    />
                  </label>
                  <label className="flex items-center justify-between text-[11px]">
                    <span style={{ color: 'var(--text-muted)' }}>容积(笼)</span>
                    <input
                      type="number"
                      min={30}
                      max={240}
                      step={5}
                      value={v.vol}
                      onChange={(e) => v.setVol(Number(e.target.value) || 60)}
                      className="w-14 px-1.5 py-0.5 rounded-lg border text-right font-bold tabular-nums outline-none"
                      style={{ borderColor: 'var(--border-hairline)', backgroundColor: 'var(--bg-canvas)' }}
                    />
                  </label>
                </div>
              ))}
            </div>

            {/* 24h Delivery Time Window, Speed & Congestion Rules */}
            <div className="p-3.5 rounded-2xl border space-y-2.5" style={{ backgroundColor: 'var(--bg-canvas)', borderColor: 'var(--border-hairline)' }}>
              <div className="flex items-center justify-between">
                <span className="font-bold">24h 配送时效与车速规则</span>
                <div className="flex gap-1">
                  {[
                    { id: 'std', lbl: '标准', fn: () => { setDayDepMin(360); setNightDepMin(1080); setDaySlaMin(570); setNightSlaMin(1290); setDayCongestion(1.0); setNightCongestion(0.85); setLargeSpeedKmh(65); setSmallSpeedKmh(80); setLatePenaltyPerMin(15); } },
                    { id: 'fast', lbl: '次晨急件', fn: () => { setDayDepMin(360); setNightDepMin(1080); setDaySlaMin(500); setNightSlaMin(1220); setLatePenaltyPerMin(25); } },
                    { id: 'jam', lbl: '晚高峰拥堵', fn: () => { setNightCongestion(0.65); setDayCongestion(0.9); setLatePenaltyPerMin(20); } },
                  ].map((p) => (
                    <button
                      key={p.id}
                      onClick={p.fn}
                      className="apple-press px-2 py-0.5 rounded-full border text-[10px] font-semibold cursor-pointer"
                      style={{ borderColor: 'var(--border-hairline)', backgroundColor: 'var(--bg-surface)' }}
                    >
                      {p.lbl}
                    </button>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <label className="space-y-1">
                  <span className="text-[10px]" style={{ color: 'var(--text-muted)' }}>大车限速 (km/h)</span>
                  <input type="number" min={35} max={110} value={largeSpeedKmh} onChange={(e) => setLargeSpeedKmh(Number(e.target.value) || 65)} className="w-full px-2 py-1 rounded-lg border font-bold tabular-nums outline-none" style={{ borderColor: 'var(--border-hairline)', backgroundColor: 'var(--bg-surface)' }} />
                </label>
                <label className="space-y-1">
                  <span className="text-[10px]" style={{ color: 'var(--text-muted)' }}>小车限速 (km/h)</span>
                  <input type="number" min={40} max={120} value={smallSpeedKmh} onChange={(e) => setSmallSpeedKmh(Number(e.target.value) || 80)} className="w-full px-2 py-1 rounded-lg border font-bold tabular-nums outline-none" style={{ borderColor: 'var(--border-hairline)', backgroundColor: 'var(--bg-surface)' }} />
                </label>
                <label className="space-y-1">
                  <span className="text-[10px]" style={{ color: 'var(--text-muted)' }}>☀️ 白班发车</span>
                  <input type="time" value={minToTimeInput(dayDepMin)} onChange={(e) => setDayDepMin(timeInputToMin(e.target.value, false))} className="w-full px-2 py-1 rounded-lg border font-bold tabular-nums outline-none" style={{ borderColor: 'var(--border-hairline)', backgroundColor: 'var(--bg-surface)' }} />
                </label>
                <label className="space-y-1">
                  <span className="text-[10px]" style={{ color: 'var(--text-muted)' }}>☀️ 白班默认截点</span>
                  <input type="time" value={minToTimeInput(daySlaMin)} onChange={(e) => setDaySlaMin(timeInputToMin(e.target.value, false))} className="w-full px-2 py-1 rounded-lg border font-bold tabular-nums outline-none" style={{ borderColor: 'var(--border-hairline)', backgroundColor: 'var(--bg-surface)' }} />
                </label>
                <label className="space-y-1">
                  <span className="text-[10px]" style={{ color: 'var(--text-muted)' }}>🌙 夜班发车</span>
                  <input type="time" value={minToTimeInput(nightDepMin)} onChange={(e) => setNightDepMin(timeInputToMin(e.target.value, false))} className="w-full px-2 py-1 rounded-lg border font-bold tabular-nums outline-none" style={{ borderColor: 'var(--border-hairline)', backgroundColor: 'var(--bg-surface)' }} />
                </label>
                <label className="space-y-1">
                  <span className="text-[10px]" style={{ color: 'var(--text-muted)' }}>🌙 夜班默认截点</span>
                  <input type="time" value={minToTimeInput(nightSlaMin)} onChange={(e) => setNightSlaMin(timeInputToMin(e.target.value, true))} className="w-full px-2 py-1 rounded-lg border font-bold tabular-nums outline-none" style={{ borderColor: 'var(--border-hairline)', backgroundColor: 'var(--bg-surface)' }} />
                </label>
                <label className="space-y-1">
                  <span className="text-[10px]" style={{ color: 'var(--text-muted)' }}>白班路况 ({dayCongestion.toFixed(2)}×)</span>
                  <input type="range" min={0.5} max={1.1} step={0.05} value={dayCongestion} onChange={(e) => setDayCongestion(Number(e.target.value))} className="apple-slider" />
                </label>
                <label className="space-y-1">
                  <span className="text-[10px]" style={{ color: 'var(--text-muted)' }}>夜班拥堵 ({nightCongestion.toFixed(2)}×)</span>
                  <input type="range" min={0.5} max={1.1} step={0.05} value={nightCongestion} onChange={(e) => setNightCongestion(Number(e.target.value))} className="apple-slider apple-slider-amber" />
                </label>
                <label className="space-y-1">
                  <span className="text-[10px]" style={{ color: 'var(--text-muted)' }}>超时罚金 (元/分)</span>
                  <input type="number" min={0} max={200} value={latePenaltyPerMin} onChange={(e) => setLatePenaltyPerMin(Number(e.target.value) || 0)} className="w-full px-2 py-1 rounded-lg border font-bold tabular-nums outline-none" style={{ borderColor: 'var(--border-hairline)', backgroundColor: 'var(--bg-surface)' }} />
                </label>
                <label className="space-y-1">
                  <span className="text-[10px]" style={{ color: 'var(--text-muted)' }}>返场门禁 (分钟)</span>
                  <input type="number" min={1200} max={1680} step={30} value={returnCurfewMin} onChange={(e) => setReturnCurfewMin(Number(e.target.value) || 1440)} className="w-full px-2 py-1 rounded-lg border font-bold tabular-nums outline-none" style={{ borderColor: 'var(--border-hairline)', backgroundColor: 'var(--bg-surface)' }} />
                </label>
              </div>
            </div>

            {/* Regime & Strategy */}
            <div className="space-y-2">
              <div className="font-semibold" style={{ color: 'var(--text-secondary)' }}>波动剧本</div>
              <div className="flex flex-wrap gap-1.5">
                {REGIMES.map((r) => (
                  <button
                    key={r.id}
                    onClick={() => setRegime(r.id)}
                    className="apple-press px-2.5 py-1 rounded-full border text-[11px] font-medium cursor-pointer"
                    style={{
                      borderColor: regime === r.id ? 'var(--accent-primary)' : 'var(--border-hairline)',
                      backgroundColor: regime === r.id ? 'var(--accent-primary-soft)' : 'var(--bg-surface)',
                      color: regime === r.id ? 'var(--accent-primary)' : 'var(--text-secondary)',
                    }}
                  >
                    {r.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="space-y-2">
              <div className="font-semibold" style={{ color: 'var(--text-secondary)' }}>优化策略</div>
              <div className="grid grid-cols-2 gap-1.5">
                {STRATEGIES.map((st) => (
                  <button
                    key={st.id}
                    onClick={() => setStrategy(st.id)}
                    className="apple-press p-2 rounded-xl border text-left cursor-pointer"
                    style={{
                      borderColor: strategy === st.id ? 'var(--accent-primary)' : 'var(--border-hairline)',
                      backgroundColor: strategy === st.id ? 'var(--accent-primary-soft)' : 'var(--bg-surface)',
                    }}
                  >
                    <div className="font-bold text-[11px]">{st.label}</div>
                    <div className="text-[10px]" style={{ color: 'var(--text-muted)' }}>{st.desc}</div>
                  </button>
                ))}
              </div>
            </div>

            {/* Collapsible advanced rules */}
            <div className="border-t pt-2" style={{ borderColor: 'var(--border-hairline)' }}>
              <button
                onClick={() => setShowAdvanced((v) => !v)}
                className="w-full py-1.5 flex items-center justify-between font-semibold cursor-pointer"
                style={{ color: 'var(--text-secondary)' }}
              >
                <span>高级运价、油耗与风控规则</span>
                {showAdvanced ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
              </button>
              {showAdvanced && (
                <div className="grid grid-cols-2 gap-2.5 pt-2">
                  {[
                    { lbl: '巡航车速 (km/h)', val: avgSpeedKmh, set: setAvgSpeedKmh },
                    { lbl: '单站卸货 (分钟)', val: unloadMin, set: setUnloadMin },
                    { lbl: '大车油耗 (L/100km)', val: largeFuel, set: setLargeFuel },
                    { lbl: '小车油耗 (L/100km)', val: smallFuel, set: setSmallFuel },
                    { lbl: '大车单价 (元/km)', val: largeRate, set: setLargeRate },
                    { lbl: '小车单价 (元/km)', val: smallRate, set: setSmallRate },
                    { lbl: '大车保底 (元/趟)', val: largeMin, set: setLargeMin },
                    { lbl: '小车保底 (元/趟)', val: smallMin, set: setSmallMin },
                    { lbl: '满载门槛 (0.5-0.85)', val: underloadThreshold, set: setUnderloadThreshold, step: 0.05 },
                    { lbl: '低载罚金 (元/笼)', val: underloadUnitCost, set: setUnderloadUnitCost },
                    { lbl: '外包倍率', val: outsourcingMult, set: setOutsourcingMult, step: 0.1 },
                    { lbl: '单班外包上限', val: outsideLimit, set: setOutsideLimit },
                    { lbl: '溢出处置 (元/笼)', val: overflowUnitCost, set: setOverflowUnitCost },
                  ].map((f) => (
                    <label key={f.lbl} className="space-y-1">
                      <span className="text-[10.5px]" style={{ color: 'var(--text-muted)' }}>{f.lbl}</span>
                      <input
                        type="number"
                        step={f.step ?? 1}
                        value={f.val}
                        onChange={(e) => f.set(Number(e.target.value))}
                        className="w-full px-2 py-1 rounded-lg border font-bold tabular-nums outline-none"
                        style={{ borderColor: 'var(--border-hairline)', backgroundColor: 'var(--bg-surface)' }}
                      />
                    </label>
                  ))}
                  <label className="space-y-1">
                    <span className="text-[10.5px]" style={{ color: 'var(--text-muted)' }}>绕行上限 (分钟)</span>
                    <input
                      placeholder="默认 60"
                      value={maxExtra}
                      onChange={(e) => setMaxExtra(e.target.value)}
                      className="w-full px-2 py-1 rounded-lg border outline-none"
                      style={{ borderColor: 'var(--border-hairline)', backgroundColor: 'var(--bg-surface)' }}
                    />
                  </label>
                  <div className="col-span-2 flex items-center gap-4 pt-1">
                    <label className="flex items-center gap-1.5 cursor-pointer">
                      <input type="checkbox" checked={allowConsol} onChange={(e) => setAllowConsol(e.target.checked)} />
                      允许串点合载
                    </label>
                    <label className="flex items-center gap-1.5 cursor-pointer">
                      <input type="checkbox" checked={allowMixedSwap} onChange={(e) => setAllowMixedSwap(e.target.checked)} />
                      允许双向换型
                    </label>
                  </div>
                </div>
              )}
            </div>
          </div>

          <div className="p-4 border-t" style={{ borderColor: 'var(--border-hairline)' }}>
            <button
              onClick={() => void handleSolve()}
              disabled={isBusy || network.stops.length === 0}
              className="apple-press w-full py-2.5 rounded-full text-xs font-bold text-white flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
              style={{ background: 'linear-gradient(135deg, #0071e3 0%, #0ea5e9 100%)' }}
            >
              <Zap className="w-3.5 h-3.5" />
              应用并立即求解
            </button>
          </div>
        </div>
      )}

      {/* Slide-over Drawer: Templates, Import & Saved Scenarios */}
      {activeDrawer === 'library' && (
        <div className="fixed top-[68px] bottom-4 left-[88px] z-30 w-[410px] max-w-[calc(100vw-108px)] rounded-[24px] border studio-floating-panel flex flex-col overflow-hidden">
          <div className="px-5 py-4 border-b flex items-center justify-between" style={{ borderColor: 'var(--border-hairline)' }}>
            <h2 className="text-[15px] font-bold">案例模板、导入与方案库</h2>
            <button
              onClick={() => setActiveDrawer('none')}
              className="p-1.5 rounded-full hover:bg-black/5 cursor-pointer"
              aria-label="关闭抽屉"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          {/* Segmented mini tabs */}
          <div className="px-5 pt-3">
            <div className="grid grid-cols-3 p-1 rounded-full border text-[11.5px] font-semibold" style={{ backgroundColor: 'var(--bg-subtle)', borderColor: 'var(--border-hairline)' }}>
              {[
                { id: 'templates', label: '画布模板' },
                { id: 'upload', label: '表格导入' },
                { id: 'saved', label: `方案库 (${scenarios.length})` },
              ].map((t) => (
                <button
                  key={t.id}
                  onClick={() => setLibTab(t.id as typeof libTab)}
                  className="py-1.5 rounded-full cursor-pointer transition-all"
                  style={{
                    backgroundColor: libTab === t.id ? 'var(--bg-surface)' : 'transparent',
                    color: libTab === t.id ? 'var(--text-primary)' : 'var(--text-secondary)',
                    boxShadow: libTab === t.id ? 'var(--shadow-pill)' : 'none',
                  }}
                >
                  {t.label}
                </button>
              ))}
            </div>
          </div>

          <div className="flex-1 overflow-y-auto p-5 space-y-3 text-xs">
            {libTab === 'templates' && (
              <>
                {[
                  {
                    id: 'starter' as const,
                    title: '极简示范：1 中心 · 6 站点',
                    desc: '经典泡货干线示例（苏州/无锡/常州/嘉兴/湖州/南通），最适合新手拖拽体验。',
                  },
                  {
                    id: 'heavy' as const,
                    title: '重货实测：110kg/笼 载重受限',
                    desc: '自动把单笼货重拉至 110kg、大车载重设为 11t，直观对比载重瓶颈变化。',
                  },
                  {
                    id: 'regional' as const,
                    title: '区域协作：3 中心 · 12 站点',
                    desc: '沪东、苏南、浙北三中心协同布局，体验多中心画布管理与求解。',
                  },
                  {
                    id: 'mega' as const,
                    title: '超大全国网：8 中心 · 48 站点',
                    desc: '48 站全国尺度（华北/东北/华东/华中/西南/西北/华南/东南），体验多中心串点与全国动态车流！',
                    badge: '48站·全国尺度',
                  },
                  {
                    id: 'empty' as const,
                    title: '清空重画：从零自建路网',
                    desc: '只保留 1 个空中心，用左侧「加中心 / 加站点」自由画你的真实网络。',
                  },
                ].map((tpl) => (
                  <button
                    key={tpl.id}
                    onClick={() => loadTemplate(tpl.id)}
                    className="apple-press w-full p-3.5 rounded-2xl border text-left space-y-1 cursor-pointer hover:border-[#0071e3]"
                    style={{ backgroundColor: 'var(--bg-surface)', borderColor: tpl.id === 'mega' ? 'var(--accent-primary)' : 'var(--border-hairline)' }}
                  >
                    <div className="font-bold flex items-center justify-between gap-1.5">
                      <span className="flex items-center gap-1.5">
                        <Sparkles className="w-3.5 h-3.5" style={{ color: 'var(--accent-primary)' }} />
                        {tpl.title}
                      </span>
                      {'badge' in tpl && tpl.badge && (
                        <span
                          className="text-[10px] font-bold px-2 py-0.5 rounded-full shrink-0"
                          style={{ backgroundColor: 'var(--accent-primary-soft)', color: 'var(--accent-primary)' }}
                        >
                          {tpl.badge}
                        </span>
                      )}
                    </div>
                    <p className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                      {tpl.desc}
                    </p>
                  </button>
                ))}

                <div className="pt-2 border-t space-y-2" style={{ borderColor: 'var(--border-hairline)' }}>
                  <div className="text-[11px] font-semibold" style={{ color: 'var(--text-muted)' }}>
                    直接查看已审计全网基准
                  </div>
                  <button
                    onClick={() => {
                      setActiveDrawer('none');
                      onInspectScenario('builtin-mixed-cost-10');
                    }}
                    className="apple-press w-full p-3 rounded-2xl border text-left flex items-center justify-between cursor-pointer"
                    style={{ backgroundColor: 'var(--accent-primary-soft)', borderColor: 'var(--accent-primary)' }}
                  >
                    <div>
                      <div className="font-bold" style={{ color: 'var(--accent-primary)' }}>
                        SynLinehaul-30D（10 枢纽 · 100 线路）
                      </div>
                      <div className="text-[10.5px]" style={{ color: 'var(--text-secondary)' }}>
                        30 天 5,400 班次 · 省 21.9 万 km · 减排 227.67 t CO₂
                      </div>
                    </div>
                    <FolderKanban className="w-4 h-4 shrink-0" style={{ color: 'var(--accent-primary)' }} />
                  </button>
                </div>
              </>
            )}

            {libTab === 'upload' && (
              <div className="space-y-3">
                <div
                  className="p-4 rounded-2xl border border-dashed text-center space-y-2.5"
                  style={{ borderColor: 'var(--border-strong)', backgroundColor: 'var(--bg-canvas)' }}
                >
                  <FileSpreadsheet className="w-7 h-7 mx-auto" style={{ color: 'var(--accent-primary)' }} />
                  <div className="font-bold">
                    {engineMode === 'python' ? '上传 Excel (.xlsx) 或 CSV 模板' : '上传轻量路网 CSV 直接上画布'}
                  </div>
                  <p className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                    {engineMode === 'python'
                      ? '自动执行逐行列安检体检，并可直接发起 HiGHS 求解。'
                      : '浏览器端可直接解析「中心,站点,距离km,车型,早班笼量,晚班笼量,班期」导入到画布。'}
                  </p>
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept={engineMode === 'python' ? '.xlsx,.csv' : '.csv'}
                    className="hidden"
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      if (f) void handleUpload(f);
                      e.target.value = '';
                    }}
                  />
                  <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
                    <button
                      onClick={() => fileInputRef.current?.click()}
                      disabled={uploading}
                      className="apple-press inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full text-white font-semibold cursor-pointer"
                      style={{ backgroundColor: 'var(--accent-primary)' }}
                    >
                      <Upload className="w-3.5 h-3.5" />
                      {uploading ? '解析中...' : '选择文件'}
                    </button>
                    {engineMode === 'python' ? (
                      <>
                        <a
                          href={api.fullExcelTemplateUrl()}
                          className="apple-press inline-flex items-center gap-1 px-3 py-1.5 rounded-full border font-medium"
                          style={{ borderColor: 'var(--border-hairline)', backgroundColor: 'var(--bg-surface)' }}
                        >
                          <Download className="w-3.5 h-3.5" />
                          8表模板
                        </a>
                        <a
                          href={api.quickCsvTemplateUrl(10)}
                          className="apple-press inline-flex items-center gap-1 px-3 py-1.5 rounded-full border font-medium"
                          style={{ borderColor: 'var(--border-hairline)', backgroundColor: 'var(--bg-surface)' }}
                        >
                          <Download className="w-3.5 h-3.5" />
                          CSV模板
                        </a>
                      </>
                    ) : (
                      <button
                        onClick={() => api.downloadBrowserCsvTemplate()}
                        className="apple-press inline-flex items-center gap-1 px-3 py-1.5 rounded-full border font-medium cursor-pointer"
                        style={{ borderColor: 'var(--border-hairline)', backgroundColor: 'var(--bg-surface)' }}
                      >
                        <Download className="w-3.5 h-3.5" />
                        下载 CSV 模板
                      </button>
                    )}
                  </div>
                </div>

                {draft && engineMode === 'python' && (
                  <div className="p-3 rounded-2xl border space-y-2" style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-hairline)' }}>
                    <div className="flex items-center justify-between">
                      <span className="font-bold">
                        {draft.validation.ok ? '数据安检通过 · 0 错误' : `发现 ${draft.validation.error_count} 项错误`}
                      </span>
                      <span className="text-[11px] tabular-nums" style={{ color: 'var(--text-muted)' }}>
                        {draft.validation.stats.lines} 线路
                      </span>
                    </div>
                    {draft.validation.ok && (
                      <button
                        onClick={async () => {
                          const job = await api.startSolve({
                            draft_id: draft.draft_id,
                            label: '上传表格求解方案',
                            strategy,
                            error_tier: 10,
                          });
                          onJobStarted(job, true);
                          setActiveDrawer('none');
                        }}
                        className="apple-press w-full py-2 rounded-xl text-white font-semibold cursor-pointer"
                        style={{ backgroundColor: 'var(--accent-emerald)' }}
                      >
                        立即求解该上传表格
                      </button>
                    )}
                  </div>
                )}
              </div>
            )}

            {libTab === 'saved' && (
              <div className="space-y-2">
                {scenarios.map((sc) => (
                  <div
                    key={sc.id}
                    className="p-3 rounded-2xl border flex items-center justify-between gap-2"
                    style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-hairline)' }}
                  >
                    <button
                      onClick={() => {
                        setActiveDrawer('none');
                        onInspectScenario(sc.id);
                      }}
                      className="text-left min-w-0 flex-1 cursor-pointer"
                    >
                      <div className="font-bold truncate">{sc.label}</div>
                      <div className="text-[10.5px] tabular-nums" style={{ color: 'var(--text-muted)' }}>
                        {fmtYuan(sc.cost.total)} · {sc.days}天 · {sc.audit_passed ? '0元过审' : '待复核'}
                      </div>
                    </button>
                    {!sc.builtin && (
                      <button
                        onClick={() => void handleDeleteScenario(sc.id)}
                        className="p-1.5 rounded-lg hover:bg-rose-500/10 cursor-pointer shrink-0"
                        style={{ color: 'var(--accent-rose)' }}
                        title="删除自建方案"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

    </div>
  );
};
