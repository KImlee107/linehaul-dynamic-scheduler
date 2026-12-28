import type {
  AnalyticsPayload,
  DashboardPayload,
  DraftPayload,
  FleetPayload,
  ScenarioDailyPayload,
  SolverJobState,
  TopologyPayload,
} from '../types/api';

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

export const api = {
  getDashboard: () => requestJson<DashboardPayload>('/api/dashboard'),
  getAnalytics: () => requestJson<AnalyticsPayload>('/api/analytics'),
  getScenarioDaily: (id: string) =>
    requestJson<ScenarioDailyPayload>(`/api/scenarios/${encodeURIComponent(id)}/daily`),
  getTopology: (id: string, day: number, slot?: number | null, pairedBaseline = false) => {
    const q = new URLSearchParams({ day: String(day) });
    if (slot) q.set('slot', String(slot));
    if (pairedBaseline) q.set('paired_baseline', 'true');
    return requestJson<TopologyPayload>(`/api/scenarios/${encodeURIComponent(id)}/topology?${q.toString()}`);
  },
  getFleet: (id: string, hub?: string) => {
    const q = new URLSearchParams();
    if (hub && hub !== 'ALL') q.set('hub', hub);
    const suffix = q.toString() ? `?${q.toString()}` : '';
    return requestJson<FleetPayload>(`/api/scenarios/${encodeURIComponent(id)}/fleet${suffix}`);
  },
  deleteScenario: (id: string) =>
    requestJson<{ deleted: string }>(`/api/scenarios/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  exportScenarioUrl: (id: string) => `/api/scenarios/${encodeURIComponent(id)}/export`,
  fullExcelTemplateUrl: () => '/api/templates/full-excel',
  quickCsvTemplateUrl: (tier = 10) => `/api/templates/quick-csv?error_tier=${tier}`,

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

  generateAndSolve: (config: Record<string, unknown>) =>
    requestJson<SolverJobState>('/api/jobs/generate-and-solve', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(config),
    }),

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

  getJob: (jobId: string) => requestJson<SolverJobState>(`/api/jobs/${encodeURIComponent(jobId)}`),
  cancelJob: (jobId: string) =>
    requestJson<SolverJobState>(`/api/jobs/${encodeURIComponent(jobId)}/cancel`, { method: 'POST' }),

  subscribeJob: (jobId: string, onUpdate: (state: SolverJobState) => void, onError?: () => void) => {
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
