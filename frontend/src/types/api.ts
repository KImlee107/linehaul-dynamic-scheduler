export type NavPageId = 'configure' | 'schedule' | 'analytics';
export type ThemeMode = 'light' | 'dark';
export type EngineMode = 'python' | 'browser';

export interface CustomHubSpec {
  id: string;
  name: string;
  x: number;
  y: number;
  large_fleet: number;
  small_fleet: number;
}

export interface StopEtaInfo {
  stop_id: string;
  arrive_min: number;
  finish_min: number;
  sla_min: number;
  late_min: number;
}

export interface TimeRulesMeta {
  large_speed_kmh: number;
  small_speed_kmh: number;
  day_dep_min: number;
  night_dep_min: number;
  day_congestion: number;
  night_congestion: number;
  day_sla_min: number;
  night_sla_min: number;
  return_curfew_min: number;
  late_penalty_per_min: number;
  stop_slas?: Record<string, { day_sla_min: number; night_sla_min: number }>;
}

export interface CustomStopSpec {
  id: string;
  hub_id: string;
  name: string;
  x: number;
  y: number;
  distance_km: number;
  distance_pinned?: boolean;
  vehicle_type: '30T' | '14T';
  am_cages: number;
  pm_cages: number;
  frequency: '每日' | '单日序' | '双日序';
  peak_multiplier: number;
  day_sla_min?: number;
  night_sla_min?: number;
}

export interface CustomPairOverride {
  from: string;
  to: string;
  distance_km: number;
}

export interface CustomNetworkSpec {
  hubs: CustomHubSpec[];
  stops: CustomStopSpec[];
  pair_distance_overrides: CustomPairOverride[];
}

export interface StudioConfig {
  label: string;
  days: number;
  demand_multiplier: number;
  cage_weight_kg: number;
  fleet_preset: string;
  scenario_regime: string;
  promo_multiplier: number;
  error_tier: number;
  strategy: string;
  large_name: string;
  small_name: string;
  large_cap: number;
  small_cap: number;
  large_payload_tons: number;
  small_payload_tons: number;
  avg_speed_kmh: number;
  large_speed_kmh?: number;
  small_speed_kmh?: number;
  day_dep_min?: number;
  night_dep_min?: number;
  day_congestion?: number;
  night_congestion?: number;
  day_sla_min?: number;
  night_sla_min?: number;
  return_curfew_min?: number;
  late_penalty_per_min?: number;
  unload_min: number;
  large_fuel_l100km: number;
  small_fuel_l100km: number;
  large_rate: number;
  large_min: number;
  small_rate: number;
  small_min: number;
  allow_consol: boolean;
  allow_mixed_swap: boolean;
  max_extra: number | null;
  underload_threshold: number;
  underload_unit_cost: number;
  outsourcing_multiplier: number;
  outside_limit: number;
  overflow_unit_cost: number;
  transfer_per_km: number;
  seed?: number;
  custom_network: CustomNetworkSpec;
}

export interface CostBreakdown {
  own: number;
  outside: number;
  underload: number;
  overflow: number;
  transfer: number;
  total: number;
}

export interface VehiclePhysics {
  vol_cap: number;
  payload_tons: number;
  weight_cap: number;
  effective_cap: number;
  limiting: 'volume' | 'weight';
  loaded_tons: number;
  vol_util_pct: number;
  weight_util_pct: number;
}

export interface PhysicsMeta {
  vehicle_names: Record<string, string>;
  cage_weight_kg: number;
  avg_speed_kmh: number;
  unload_min: number;
  fuel_l100km: Record<string, number>;
  large_physics: VehiclePhysics;
  small_physics: VehiclePhysics;
  distance_profile?: string;
  regime?: string;
  time_rules?: TimeRulesMeta;
}

export interface EnvMetrics {
  total_km: number;
  fuel_liters: number;
  co2_tons: number;
  total_cages: number;
  total_tons: number;
  total_trips: number;
}

export interface EnvDelta {
  baseline_total_km: number;
  baseline_co2_tons: number;
  saved_km: number;
  saved_fuel_liters: number;
  saved_co2_tons: number;
  reduced_trips: number;
  reduced_outside_trips: number;
}

export interface ScenarioCard {
  id: string;
  label: string;
  short_label: string;
  strategy: string;
  strategy_label: string;
  error_tier: number;
  builtin: boolean;
  created_at?: string;
  description: string;
  cost: CostBreakdown;
  own_trips: number;
  serial_trips: number;
  outside_trips: number;
  own_load_rate: number;
  wall_seconds: number;
  down_swaps: number;
  up_swaps: number;
  total_swaps: number;
  audit_passed: boolean;
  on_time_rate: number;
  days: number;
  has_paired_baseline?: boolean;
  paired_baseline_total?: number | null;
  physics?: PhysicsMeta;
  env?: EnvMetrics;
  paired_baseline_env?: EnvDelta | null;
  saving_yuan?: number;
  saving_pct?: number;
  gap_vs_offline_pct?: number;
}

export interface DashboardPayload {
  system_name: string;
  version: string;
  dataset_name: string;
  benchmark_meta: {
    seed: number;
    start_date: string;
    days: number;
    promo_days: number[];
    trough_days: number[];
    hubs: number;
    lines: number;
    shifts_30d: number;
    total_cages_30d: number;
    templates: number;
    wave_templates: number;
    corridors: number;
    fleet: { '30T_per_hub': number; '14T_per_hub': number; total: number };
    syn_1500: {
      lines: number;
      shifts: number;
      total_cages: number;
      mean_cage_kg: number;
      p99_cage_kg: number;
      full_120_tons: number;
    };
  };
  offline_unrestricted_total: number;
  fixed_baseline_total: number;
  strategy_cards: ScenarioCard[];
  tier_comparison: Array<{
    tier: number;
    mixed_cost_total: number;
    mixed_cost_saving_pct: number;
    mixed_cost_outside: number;
    mixed_prot_total: number;
    mixed_prot_saving_pct: number;
    mixed_prot_outside: number;
  }>;
  scenarios: ScenarioCard[];
}

export interface DailyPoint {
  day: number;
  own: number;
  outside: number;
  underload: number;
  overflow: number;
  transfer: number;
  total: number;
  own_trips: number;
  serial_trips: number;
  outside_trips: number;
  cages: number;
  load_rate: number;
}

export interface ScenarioDailyPayload {
  scenario: ScenarioCard;
  daily: DailyPoint[];
  audit: {
    passed: boolean;
    total_cost?: string;
    on_time_cage_rate?: number;
    violation_count?: number;
    cost_differences?: Record<string, string>;
  };
}

export interface TopologyHubNode {
  id: string;
  name?: string;
  x: number;
  y: number;
  angle: number;
  line_count: number;
  mean_km: number;
}

export interface TopologyStopNode {
  id: string;
  name?: string;
  hub: string;
  destination: string;
  nominal_kind: string;
  km: number;
  actual_cages?: number;
  x: number;
  y: number;
}

export interface TopologyEdge {
  id: string;
  hub: string;
  stops: string[];
  category: 'direct' | 'serial' | 'swap_down' | 'swap_up' | 'outside';
  vehicle_type: string;
  cages: number;
  slot: number;
  route: string;
}

export interface TopologyTripRow {
  id: string;
  day: number;
  slot: number;
  hub: string;
  vehicle: string;
  route: string;
  stops: string[];
  service: string;
  vehicle_type: string;
  nominal_type: string;
  cages: number;
  capacity: number;
  load_rate: number;
  trip_cost: number;
  underload_cost: number;
  overflow_cost: number;
  category: 'direct' | 'serial' | 'swap_down' | 'swap_up' | 'outside';
  swap_dir: 'none' | 'down' | 'up';
  dep_min?: number;
  stop_etas?: StopEtaInfo[];
  return_min?: number;
  late_min?: number;
  late_cost?: number;
  speed_kmh?: number;
}

export interface TopologyPayload {
  scenario_id: string;
  scenario_label: string;
  day: number;
  slot: number | null;
  hubs: TopologyHubNode[];
  stops: TopologyStopNode[];
  edges: TopologyEdge[];
  hub_stats: Array<{
    hub: string;
    own_trips: number;
    serial_trips: number;
    outside_trips: number;
    down_swaps: number;
    up_swaps: number;
    cages: number;
    cost: number;
  }>;
  trips: TopologyTripRow[];
  physics?: PhysicsMeta;
}

export interface FleetPayload {
  scenario_id: string;
  scenario_label: string;
  hubs: string[];
  vehicle_count: number;
  max_streak_observed: number;
  streak_rule_passed: boolean;
  total_work_days: number;
  vehicles: Array<{
    vehicle: string;
    kind: string;
    home_hub: string;
    work_days: number;
    max_streak: number;
    days: Array<{
      day: number;
      worked: boolean;
      streak: number;
      status: 'rest' | 'direct' | 'serial';
      route: string | null;
      cages: number;
    }>;
  }>;
}

export interface ValidationIssue {
  severity: 'error' | 'warning';
  sheet: string;
  row: number | null;
  column: string;
  message: string;
}

export interface ValidationReport {
  ok: boolean;
  error_count: number;
  warning_count: number;
  stats: {
    days: number;
    start_date: string;
    hubs: number;
    lines: number;
    shifts: number;
    total_cages: number;
    templates: number;
    vehicles: number;
  };
  issues: ValidationIssue[];
}

export interface DraftPayload {
  draft_id: string;
  validation: ValidationReport;
  tariffs: Array<{
    参数编码: string;
    车型: string;
    数值: string;
    单位?: string;
    说明?: string;
    中文名称?: string;
  }>;
  demand_rows: Array<{
    day: number;
    line: string;
    slot: number;
    hub: string;
    kind: string;
    reference: number;
    actual: number;
    d1_forecast: number;
    d2_forecast: number;
  }>;
  total_matching_rows: number;
  hubs: string[];
  upload_info?: {
    mode: string;
    filename: string;
    updated_sheets: string[];
  };
}

export interface SolverJobState {
  job_id: string;
  scenario_id: string;
  label: string;
  strategy: string;
  strategy_label: string;
  error_tier: number;
  status: 'queued' | 'running' | 'completed' | 'failed' | 'cancelled';
  progress_pct: number;
  current_day: number;
  total_days: number;
  phase: string;
  message: string;
  created_at: string;
  finished_at: string | null;
  elapsed_s: number;
  error: string | null;
  result_scenario: ScenarioCard | null;
}

export interface AnalyticsPayload {
  frontier: Array<Record<string, any>>;
  distance_gradient: {
    points: Array<{ hub: string; mean_30t_km: number; saving_pct: number; swaps: number }>;
    r2: number;
    p_value: number;
    slope_pct_per_km: number;
    intercept: number;
  };
  mechanisms: {
    own_trips: number;
    buffer_trips_70_99: number;
    buffer_pct: number;
    shared_groups: number;
    opposing_groups: number;
    ind_abs_err: number;
    grp_abs_err: number;
    pooling_reduction_pct: number;
  };
  corridor: {
    corridor: string;
    km: number;
    unit_fee_cny: number;
    peak_day: number;
    h01_weekday_spare_30t: number;
    base_cost: number;
    base_out_trips: number;
    best: {
      transfer_30t: number;
      transfer_fee: number;
      ops_cost: number;
      total_cost: number;
      outsourced_trips: number;
      net_saving: number;
      roi_oneway: number;
      net_saving_roundtrip: number;
      roi_roundtrip: number;
    };
    curve: Array<{
      transfer_30t: number;
      transfer_fee: number;
      ops_cost: number;
      total_cost: number;
      outsourced_trips: number;
      net_saving: number;
      roi_oneway: number;
      net_saving_roundtrip: number;
      roi_roundtrip: number;
    }>;
  };
  syn1500: {
    lines: number;
    shifts: number;
    total_cages: number;
    runtime_sec: number;
    fixed_cost: number;
    fixed_out_trips: number;
    native_dyn_cost: number;
    mixed_cost: number;
    saving_vs_fixed_pct: number;
    swaps: number;
  };
  runtime_stats: {
    n_flow: number;
    n_plan: number;
    n_total: number;
    med_flow_ms: number;
    med_plan_ms: number;
    max_plan_sec: number;
    peak_day_id: number;
    peak_day_sec: number;
    headroom_vs_300s: number;
  };
  ip_vs_flow: Record<string, any>;
  tamper_audit: Record<string, any>;
  stress_90: Array<{
    key: string;
    label: string;
    group: string;
    months: number;
    cost_complete: number;
    prot_complete: number;
    raw_mape: number;
    corr_mape: number;
    drift_triggers: number;
    drift_saving_k_mean: number;
    drift_saving_k_ci95: [number, number];
    drift_wins: number;
    prot_premium_k_mean: number;
    out_trips_raw: number;
    out_trips_corr: number;
  }>;
}
