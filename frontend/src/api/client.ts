import { browserScenarioStore } from '../engine/browserSolver';
import type {
  AnalyticsPayload,
  DashboardPayload,
  DraftPayload,
  EngineMode,
  FleetPayload,
  PhysicsMeta,
  ScenarioDailyPayload,
  SolverJobState,
  StudioConfig,
  TopologyEdge,
  TopologyHubNode,
  TopologyPayload,
  TopologyStopNode,
  TopologyTripRow,
} from '../types/api';

let detectedMode: EngineMode = 'python';
let initPromise: Promise<EngineMode> | null = null;
let cachedDashboard: DashboardPayload | null = null;
let cachedAnalytics: AnalyticsPayload | null = null;
const cachedTopoBundles = new Map<string, TopoBundle>();

interface TopoBundle {
  scenario_id: string;
  scenario_label: string;
  hubs: TopologyHubNode[];
  stops: TopologyStopNode[];
  physics?: PhysicsMeta;
  available_days: number[];
  days: Record<
    string,
    {
      cages_am: Record<string, number>;
      cages_pm: Record<string, number>;
      trips: Array<[string, number, number, string, string, string, string[], string, string, string, number, number, number, number, number, number, TopologyTripRow['category'], TopologyTripRow['swap_dir']]>;
    }
  >;
}

const DEMO_BASE = `${import.meta.env.BASE_URL}demo-data`;

async function requestJson<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, init);
  if (!res.ok) {
    let detail = `HTTP ${res.status}`;
    try {
      const body = await res.json();
      detail = body.detail || detail;
    } catch {
      // ignore non-json error body
    }
    throw new Error(detail);
  }
  return res.json() as Promise<T>;
}

async function initEngineMode(): Promise<EngineMode> {
  if (initPromise) return initPromise;
  initPromise = (async () => {
    // Skip unnecessary localhost probe on github.io hosts for instant first paint
    if (typeof window !== 'undefined' && window.location.hostname.endsWith('github.io')) {
      detectedMode = 'browser';
      return detectedMode;
    }
    const ctrl = new AbortController();
    const timer = window.setTimeout(() => ctrl.abort(), 1100);
    try {
      const res = await fetch('/api/health', { signal: ctrl.signal });
      if (res.ok) {
        const j = await res.json().catch(() => null);
        if (j && j.status === 'ok') {
          detectedMode = 'python';
          return detectedMode;
        }
      }
      detectedMode = 'browser';
    } catch {
      detectedMode = 'browser';
    } finally {
      window.clearTimeout(timer);
    }
    return detectedMode;
  })();
  return initPromise;
}

async function loadTopoBundle(bundleId: string): Promise<TopoBundle> {
  const hit = cachedTopoBundles.get(bundleId);
  if (hit) return hit;
  const fallbackOrder = [bundleId, 'builtin-mixed-cost-10'];
  for (const id of fallbackOrder) {
    try {
      const b = await requestJson<TopoBundle>(`${DEMO_BASE}/topo_bundle/${encodeURIComponent(id)}.json`);
      cachedTopoBundles.set(bundleId, b);
      cachedTopoBundles.set(id, b);
      return b;
    } catch {
      continue;
    }
  }
  throw new Error('静态拓扑演示包加载失败');
}

function inflateTopoFromBundle(bundle: TopoBundle, day: number, slot?: number | null, labelOverride?: string): TopologyPayload {
  const avail = bundle.available_days;
  let pickedDay = day;
  if (!bundle.days[String(pickedDay)]) {
    pickedDay = avail.reduce((best, cur) => (Math.abs(cur - day) < Math.abs(best - day) ? cur : best), avail[0] ?? 9);
  }
  const dayPack = bundle.days[String(pickedDay)];
  const rawTrips = dayPack?.trips ?? [];
  const filtered = slot ? rawTrips.filter((r) => r[2] === slot) : rawTrips;

  const trips: TopologyTripRow[] = filtered.map((r) => ({
    id: r[0],
    day: r[1],
    slot: r[2],
    hub: r[3],
    vehicle: r[4],
    route: r[5],
    stops: r[6],
    service: r[7],
    vehicle_type: r[8],
    nominal_type: r[9],
    cages: r[10],
    capacity: r[11],
    load_rate: r[12],
    trip_cost: r[13],
    underload_cost: r[14],
    overflow_cost: r[15],
    category: r[16],
    swap_dir: r[17],
  }));

  const cagesMap: Record<string, number> = {};
  if (!slot || slot === 1) {
    for (const [k, v] of Object.entries(dayPack?.cages_am ?? {})) cagesMap[k] = (cagesMap[k] ?? 0) + v;
  }
  if (!slot || slot === 2) {
    for (const [k, v] of Object.entries(dayPack?.cages_pm ?? {})) cagesMap[k] = (cagesMap[k] ?? 0) + v;
  }

  const stops: TopologyStopNode[] = bundle.stops.map((s) => ({
    ...s,
    actual_cages: cagesMap[s.id] ?? 0,
  }));

  const edges: TopologyEdge[] = trips.map((t) => ({
    id: t.id,
    hub: t.hub,
    stops: t.stops,
    category: t.category,
    vehicle_type: t.vehicle_type,
    cages: t.cages,
    slot: t.slot,
    route: t.route,
  }));

  const hubStatsMap = new Map<string, TopologyPayload['hub_stats'][number]>();
  for (const h of bundle.hubs) {
    hubStatsMap.set(h.id, {
      hub: h.id,
      own_trips: 0,
      serial_trips: 0,
      outside_trips: 0,
      down_swaps: 0,
      up_swaps: 0,
      cages: 0,
      cost: 0,
    });
  }
  for (const t of trips) {
    const st = hubStatsMap.get(t.hub);
    if (!st) continue;
    if (t.category === 'outside') st.outside_trips += 1;
    else st.own_trips += 1;
    if (t.category === 'serial') st.serial_trips += 1;
    if (t.category === 'swap_down') st.down_swaps += 1;
    if (t.category === 'swap_up') st.up_swaps += 1;
    st.cages += t.cages;
    st.cost = Math.round((st.cost + t.trip_cost + t.underload_cost + t.overflow_cost) * 100) / 100;
  }

  return {
    scenario_id: bundle.scenario_id,
    scenario_label: labelOverride ?? bundle.scenario_label,
    day: pickedDay,
    slot: slot ?? null,
    hubs: bundle.hubs,
    stops,
    edges,
    hub_stats: Array.from(hubStatsMap.values()),
    trips,
    physics: bundle.physics,
  };
}

// Keep track of browser-mode solved jobs for instant subscribeJob completion
const browserJobResults = new Map<string, SolverJobState>();

function triggerBlobDownload(filename: string, content: string, mime = 'text/csv;charset=utf-8') {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export const api = {
  init: initEngineMode,
  getEngineMode: (): EngineMode => detectedMode,

  getDashboard: async (): Promise<DashboardPayload> => {
    await initEngineMode();
    if (detectedMode === 'python') {
      return requestJson<DashboardPayload>('/api/dashboard');
    }
    if (!cachedDashboard) {
      cachedDashboard = await requestJson<DashboardPayload>(`${DEMO_BASE}/dashboard.json`);
    }
    const customCards = browserScenarioStore.listCards().reverse();
    return {
      ...cachedDashboard,
      scenarios: [...customCards, ...cachedDashboard.scenarios],
    };
  },

  getAnalytics: async (): Promise<AnalyticsPayload> => {
    await initEngineMode();
    if (detectedMode === 'python') {
      return requestJson<AnalyticsPayload>('/api/analytics');
    }
    if (!cachedAnalytics) {
      cachedAnalytics = await requestJson<AnalyticsPayload>(`${DEMO_BASE}/analytics.json`);
    }
    return cachedAnalytics;
  },

  getScenarioDaily: async (id: string): Promise<ScenarioDailyPayload> => {
    await initEngineMode();
    if (detectedMode === 'python') {
      return requestJson<ScenarioDailyPayload>(`/api/scenarios/${encodeURIComponent(id)}/daily`);
    }
    const local = browserScenarioStore.getDaily(id);
    if (local) return local;
    try {
      return await requestJson<ScenarioDailyPayload>(`${DEMO_BASE}/daily/${encodeURIComponent(id)}.json`);
    } catch {
      return requestJson<ScenarioDailyPayload>(`${DEMO_BASE}/daily/builtin-mixed-cost-10.json`);
    }
  },

  getTopology: async (id: string, day: number, slot?: number | null, pairedBaseline = false): Promise<TopologyPayload> => {
    await initEngineMode();
    if (detectedMode === 'python') {
      const q = new URLSearchParams({ day: String(day) });
      if (slot) q.set('slot', String(slot));
      if (pairedBaseline) q.set('paired_baseline', 'true');
      return requestJson<TopologyPayload>(`/api/scenarios/${encodeURIComponent(id)}/topology?${q.toString()}`);
    }
    const local = browserScenarioStore.getTopology(id, day, slot, pairedBaseline);
    if (local) return local;
    const bundleId = pairedBaseline ? 'builtin-fixed-10' : id;
    const bundle = await loadTopoBundle(bundleId);
    return inflateTopoFromBundle(bundle, day, slot, pairedBaseline ? '同场景固定班次基准' : undefined);
  },

  getFleet: async (id: string, hub?: string): Promise<FleetPayload> => {
    await initEngineMode();
    if (detectedMode === 'python') {
      const q = new URLSearchParams();
      if (hub && hub !== 'ALL') q.set('hub', hub);
      const suffix = q.toString() ? `?${q.toString()}` : '';
      return requestJson<FleetPayload>(`/api/scenarios/${encodeURIComponent(id)}/fleet${suffix}`);
    }
    const local = browserScenarioStore.getFleet(id, hub);
    if (local) return local;
    let payload: FleetPayload;
    try {
      payload = await requestJson<FleetPayload>(`${DEMO_BASE}/fleet/${encodeURIComponent(id)}.json`);
    } catch {
      payload = await requestJson<FleetPayload>(`${DEMO_BASE}/fleet/builtin-mixed-cost-10.json`);
    }
    if (!hub || hub === 'ALL') return payload;
    const filtered = payload.vehicles.filter((v) => v.home_hub === hub);
    return {
      ...payload,
      vehicle_count: filtered.length,
      max_streak_observed: filtered.reduce((m, v) => Math.max(m, v.max_streak), 0),
      vehicles: filtered,
    };
  },

  deleteScenario: async (id: string) => {
    await initEngineMode();
    if (detectedMode === 'python') {
      return requestJson<{ deleted: string }>(`/api/scenarios/${encodeURIComponent(id)}`, { method: 'DELETE' });
    }
    browserScenarioStore.delete(id);
    return { deleted: id };
  },

  exportScenarioUrl: (id: string) => `/api/scenarios/${encodeURIComponent(id)}/export`,

  downloadExport: async (id: string, label: string) => {
    await initEngineMode();
    if (detectedMode === 'python') {
      const a = document.createElement('a');
      a.href = `/api/scenarios/${encodeURIComponent(id)}/export`;
      a.download = `调度方案报表_${label}.xlsx`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      return;
    }
    const csv = browserScenarioStore.exportCsv(id);
    if (csv) {
      triggerBlobDownload(csv.filename, csv.content);
      return;
    }
    const daily = await api.getScenarioDaily(id);
    const lines = [
      '日序,自有车运费,应急外包费,低载罚金,溢出处置费,调拨费,总成本,自有车趟数,串点趟数,外包趟数,笼量,装载率%',
      ...daily.daily.map((d) =>
        [d.day, d.own, d.outside, d.underload, d.overflow, d.transfer, d.total, d.own_trips, d.serial_trips, d.outside_trips, d.cages, d.load_rate].join(',')
      ),
    ];
    triggerBlobDownload(`调度日报_${label}.csv`, '\uFEFF' + lines.join('\n'));
  },

  fullExcelTemplateUrl: () => '/api/templates/full-excel',
  quickCsvTemplateUrl: (tier = 10) => `/api/templates/quick-csv?error_tier=${tier}`,

  downloadBrowserCsvTemplate: () => {
    const sample = [
      '中心,站点,距离km,车型,早班笼量,晚班笼量,班期',
      '华东中心,苏州东站,85,30T,78,86,每日',
      '华东中心,无锡新区,112,30T,68,74,每日',
      '华东中心,常州高新,148,30T,62,70,每日',
      '华东中心,嘉兴港站,76,14T,42,46,每日',
      '华东中心,湖州南站,104,14T,36,42,每日',
      '华东中心,南通北站,136,30T,58,64,每日',
    ].join('\n');
    triggerBlobDownload('自建路网轻量模板.csv', '\uFEFF' + sample);
  },

  getDraft: (draftId: string | null, day?: number | null, hub?: string | null, errorTier = 10) => {
    const q = new URLSearchParams({ error_tier: String(errorTier) });
    if (draftId) q.set('draft_id', draftId);
    if (day) q.set('day', String(day));
    if (hub && hub !== 'ALL') q.set('hub', hub);
    return requestJson<DraftPayload>(`/api/drafts/current?${q.toString()}`);
  },

  uploadDraftFile: async (file: File, errorTier = 10): Promise<DraftPayload> => {
    const fd = new FormData();
    fd.append('file', file);
    return requestJson<DraftPayload>(`/api/drafts/upload?error_tier=${errorTier}`, {
      method: 'POST',
      body: fd,
    });
  },

  editDraft: (
    draftId: string,
    payload: {
      tariff_updates?: Array<{ 参数编码: string; 车型: string; 数值: string }>;
      demand_updates?: Array<{ day: number; line: string; slot: number; actual?: number; d1_forecast?: number; d2_forecast?: number }>;
      quick_shock?: { days: number[]; multiplier: number; hub?: string | null };
      error_tier?: number;
    }
  ) =>
    requestJson<DraftPayload>(`/api/drafts/${encodeURIComponent(draftId)}/edit`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }),

  generateDraft: (config: Record<string, unknown>) =>
    requestJson<DraftPayload>('/api/drafts/generate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(config),
    }),

  generateAndSolve: async (config: StudioConfig | Record<string, unknown>): Promise<SolverJobState> => {
    await initEngineMode();
    if (detectedMode === 'python') {
      return requestJson<SolverJobState>('/api/jobs/generate-and-solve', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(config),
      });
    }
    const studioCfg = config as StudioConfig;
    const result = browserScenarioStore.solveAndSave(studioCfg);
    const jobId = `bjob-${Date.now().toString(36)}`;
    const nowIso = new Date().toISOString();
    const doneState: SolverJobState = {
      job_id: jobId,
      scenario_id: result.id,
      label: result.label,
      strategy: result.strategy,
      strategy_label: result.strategy_label,
      error_tier: result.error_tier,
      status: 'completed',
      progress_pct: 100,
      current_day: result.days,
      total_days: result.days,
      phase: 'done',
      message: '浏览器实时引擎求解与 8 项规则审计完成',
      created_at: nowIso,
      finished_at: nowIso,
      elapsed_s: result.wall_seconds,
      error: null,
      result_scenario: result,
    };
    browserJobResults.set(jobId, doneState);
    return {
      ...doneState,
      status: 'running',
      progress_pct: 68,
      message: '正在执行多站串点、双向换型与 6 日连勤核算...',
    };
  },

  startSolve: (payload: {
    draft_id: string | null;
    label: string;
    strategy: string;
    error_tier: number;
    max_extra?: number | null;
  }) =>
    requestJson<SolverJobState>('/api/jobs/solve', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }),

  getJob: async (jobId: string): Promise<SolverJobState> => {
    if (jobId.startsWith('bjob-')) {
      const st = browserJobResults.get(jobId);
      if (!st) throw new Error('浏览器求解任务不存在');
      return st;
    }
    return requestJson<SolverJobState>(`/api/jobs/${encodeURIComponent(jobId)}`);
  },

  cancelJob: (jobId: string) =>
    requestJson<SolverJobState>(`/api/jobs/${encodeURIComponent(jobId)}/cancel`, { method: 'POST' }),

  subscribeJob: (jobId: string, onUpdate: (state: SolverJobState) => void, onError?: () => void) => {
    if (jobId.startsWith('bjob-')) {
      const timer = window.setTimeout(() => {
        const done = browserJobResults.get(jobId);
        if (done) onUpdate(done);
      }, 220);
      return () => window.clearTimeout(timer);
    }
    const es = new EventSource(`/api/jobs/${encodeURIComponent(jobId)}/stream`);
    es.onmessage = (ev) => {
      try {
        const state = JSON.parse(ev.data) as SolverJobState;
        onUpdate(state);
        if (['completed', 'failed', 'cancelled'].includes(state.status)) {
          es.close();
        }
      } catch {
        // ignore parse glitch
      }
    };
    es.onerror = () => {
      es.close();
      onError?.();
    };
    return () => es.close();
  },
};

export function fmtYuan(val: number, digits = 0): string {
  return `¥${val.toLocaleString('zh-CN', {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  })}`;
}

export function fmtWan(val: number): string {
  return `${(val / 10000).toFixed(2)} 万`;
}
