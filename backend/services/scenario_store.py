"""Scenario repository, topology/fleet serializer, inline dataset editor, and async solver queue."""

from __future__ import annotations

from collections import Counter, defaultdict
import csv
from datetime import datetime, timezone
import json
import math
from pathlib import Path
import shutil
import threading
from time import perf_counter
from typing import Any
from uuid import uuid4

from engine.solver import JobCancelledError, STRATEGY_LABELS, run_scheduling_job
from services.scenario_generator import (
    DIESEL_CO2_KG_PER_LITER,
    TARIFF_ZH_LABELS,
    generate_custom_case,
)
from services.validator import validate_case_directory


DEFAULT_PHYSICS_META: dict[str, Any] = {
    "vehicle_names": {"30T": "30T 干线重卡", "14T": "14T 灵活中卡"},
    "cage_weight_kg": 48.6,
    "avg_speed_kmh": 66.0,
    "unload_min": 18,
    "fuel_l100km": {"30T": 32.0, "14T": 19.0},
    "large_physics": {
        "vol_cap": 120,
        "payload_tons": 18.0,
        "weight_cap": 370,
        "effective_cap": 120,
        "limiting": "volume",
        "loaded_tons": 5.83,
        "vol_util_pct": 100.0,
        "weight_util_pct": 32.4,
    },
    "small_physics": {
        "vol_cap": 60,
        "payload_tons": 8.0,
        "weight_cap": 164,
        "effective_cap": 60,
        "limiting": "volume",
        "loaded_tons": 2.92,
        "vol_util_pct": 100.0,
        "weight_util_pct": 36.5,
    },
    "distance_profile": "standard",
    "regime": "promo",
}


BUILTIN_SCENARIO_META: list[dict[str, Any]] = [
    {
        "id": "builtin-fixed-10",
        "dir_name": "Fixed_10",
        "label": "固定班次基准（10%档）",
        "short_label": "固定班次",
        "strategy": "fixed",
        "strategy_label": "固定班次基准",
        "error_tier": 10,
        "builtin": True,
        "description": "按线路预排固定直达车，不串点不换型，作为全网降本参照起点。",
    },
    {
        "id": "builtin-direct-dyn-10",
        "dir_name": "Direct_Dyn_10",
        "label": "直达动态排班（10%档）",
        "short_label": "直达动态",
        "strategy": "direct_dyn",
        "strategy_label": "直达动态排班",
        "error_tier": 10,
        "builtin": True,
        "description": "允许按 D-1 预测动态增减直达车辆，但禁用多站串点与跨车型替换。",
    },
    {
        "id": "builtin-native-consol-10",
        "dir_name": "Native_Consol_10",
        "label": "同车型多站串点（10%档）",
        "short_label": "同车型串点",
        "strategy": "native_consol",
        "strategy_label": "同车型多站串点",
        "error_tier": 10,
        "builtin": True,
        "description": "开启 D-2 延迟承诺与 2–4 站顺路串点合载，保留名义车型限制。",
    },
    {
        "id": "builtin-myopic-d1-10",
        "dir_name": "Myopic_D1_10",
        "label": "近视 D-1 混合排班（10%档）",
        "short_label": "近视 D-1",
        "strategy": "mixed_cost",
        "strategy_label": "近视 D-1 对照",
        "error_tier": 10,
        "builtin": True,
        "description": "共享时钟、70% 硬底线与最大流追索，但移除尾部溢出风险定价与预锁复核。",
    },
    {
        "id": "builtin-mixed-cost-05",
        "dir_name": "Mixed_Cost_5",
        "label": "双向混合·成本优先（5%档）",
        "short_label": "混合成本 5%",
        "strategy": "mixed_cost",
        "strategy_label": "双向混合车型（成本优先）",
        "error_tier": 5,
        "builtin": True,
        "description": "5% 预测误差档下的双向混合车型在线调度方案。",
    },
    {
        "id": "builtin-mixed-cost-10",
        "dir_name": "Mixed_Cost_10",
        "label": "双向混合·成本优先（10%档）",
        "short_label": "双向混合(成本)",
        "strategy": "mixed_cost",
        "strategy_label": "双向混合车型（成本优先）",
        "error_tier": 10,
        "builtin": True,
        "description": "推荐主力方案：30T/14T 双向换型 + 尾部风险定价 + 最大流追索，省 37.77%。",
    },
    {
        "id": "builtin-mixed-cost-20",
        "dir_name": "Mixed_Cost_20",
        "label": "双向混合·成本优先（20%档）",
        "short_label": "混合成本 20%",
        "strategy": "mixed_cost",
        "strategy_label": "双向混合车型（成本优先）",
        "error_tier": 20,
        "builtin": True,
        "description": "20% 高噪声误差档下的双向混合车型在线调度方案，波动 ≤0.27%。",
    },
    {
        "id": "builtin-mixed-prot-05",
        "dir_name": "Mixed_Prot_5",
        "label": "双向混合·风控护栏（5%档）",
        "short_label": "混合风控 5%",
        "strategy": "mixed_prot",
        "strategy_label": "双向混合车型（风控护栏）",
        "error_tier": 5,
        "builtin": True,
        "description": "5% 误差档风控版，启用大促峰后骤降 70% 满载安全垫。",
    },
    {
        "id": "builtin-mixed-prot-10",
        "dir_name": "Mixed_Prot_10",
        "label": "双向混合·风控护栏（10%档）",
        "short_label": "双向混合(风控)",
        "strategy": "mixed_prot",
        "strategy_label": "双向混合车型（风控护栏）",
        "error_tier": 10,
        "builtin": True,
        "description": "风控推荐方案：保持 37.74% 降本率，并在 90 个压力月实现 90/90 全通关。",
    },
    {
        "id": "builtin-mixed-prot-20",
        "dir_name": "Mixed_Prot_20",
        "label": "双向混合·风控护栏（20%档）",
        "short_label": "混合风控 20%",
        "strategy": "mixed_prot",
        "strategy_label": "双向混合车型（风控护栏）",
        "error_tier": 20,
        "builtin": True,
        "description": "20% 高噪声误差档下的峰后骤降风控护栏方案。",
    },
]


def _utc_now() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def _read_csv_dicts(path: Path) -> list[dict[str, str]]:
    if not path.is_file():
        return []
    with path.open(encoding="utf-8-sig", newline="") as fh:
        return list(csv.DictReader(fh))


def _load_rate_pct(raw: Any) -> float:
    val = float(raw or 0)
    return round(val * 100.0 if val <= 1.0 else val, 2)


class ScenarioStore:
    """Manages built-in benchmark scenarios, user drafts/scenarios, and async solver jobs."""

    def __init__(self, storage_root: Path):
        self.storage_root = storage_root
        self.builtin_root = storage_root / "builtin_syn30d"
        self.builtin_case_dir = self.builtin_root / "case"
        self.builtin_runs_dir = self.builtin_root / "runs"
        self.scenarios_dir = storage_root / "scenarios"
        self.drafts_dir = storage_root / "drafts"
        self.scenarios_dir.mkdir(parents=True, exist_ok=True)
        self.drafts_dir.mkdir(parents=True, exist_ok=True)

        self._lock = threading.RLock()
        self._jobs: dict[str, dict[str, Any]] = {}
        self._cancel_events: dict[str, threading.Event] = {}
        self._subscribers: dict[str, list[threading.Condition]] = defaultdict(list)

    # ------------------------------------------------------------------
    # Scenario discovery & summary helpers
    # ------------------------------------------------------------------
    def _load_physics_meta(self, case_dir: Path | None) -> dict[str, Any]:
        if case_dir is not None:
            pfile = case_dir / "physics_meta.json"
            if pfile.is_file():
                try:
                    data = json.loads(pfile.read_text(encoding="utf-8"))
                    merged = dict(DEFAULT_PHYSICS_META)
                    merged.update(data)
                    return merged
                except Exception:
                    pass
        return DEFAULT_PHYSICS_META

    def _compute_run_env_metrics(
        self,
        run_dir: Path,
        case_dir: Path,
        physics: dict[str, Any],
    ) -> dict[str, Any]:
        """Compute round-trip mileage, diesel fuel liters, CO2 tons, and cargo tonnage."""
        slot_rows = _read_csv_dicts(case_dir / "01_线路班次.csv")
        combo_rows = _read_csv_dicts(case_dir / "02_串点候选.csv")
        direct_km = {r["线路"]: int(r["直达公里"]) for r in slot_rows}
        combo_km = {r["组合"]: int(r["计费公里"]) for r in combo_rows}
        fuel_rates = physics.get("fuel_l100km", {"30T": 32.0, "14T": 19.0})
        cage_kg = float(physics.get("cage_weight_kg", 48.6))

        trips = _read_csv_dicts(run_dir / "trips.csv")
        total_km = 0.0
        fuel_liters = 0.0
        total_cages = 0
        for r in trips:
            route = r.get("route", "")
            vtype = r.get("vehicle_type", "30T")
            cages = int(float(r.get("departing_cages", r.get("cages", r.get("loaded_cages", 0)))))
            total_cages += cages
            oneway_km = combo_km.get(route, direct_km.get(route, 110))
            roundtrip_km = oneway_km * 2.0
            total_km += roundtrip_km
            rate_l = float(fuel_rates.get(vtype, 32.0 if vtype == "30T" else 19.0))
            fuel_liters += roundtrip_km * rate_l / 100.0

        co2_tons = round(fuel_liters * DIESEL_CO2_KG_PER_LITER / 1000.0, 2)
        total_tons = round(total_cages * cage_kg / 1000.0, 1)
        return {
            "total_km": round(total_km, 0),
            "fuel_liters": round(fuel_liters, 0),
            "co2_tons": co2_tons,
            "total_cages": total_cages,
            "total_tons": total_tons,
            "total_trips": len(trips),
        }

    def _summarize_run_dir(
        self,
        run_dir: Path,
        meta: dict[str, Any],
        case_dir: Path | None = None,
    ) -> dict[str, Any]:
        summary = json.loads((run_dir / "summary.json").read_text(encoding="utf-8"))
        audit_path = run_dir / "independent_audit.json"
        audit = json.loads(audit_path.read_text(encoding="utf-8")) if audit_path.is_file() else {}
        costs = summary.get("cost_yuan", {})
        changes = _read_csv_dicts(run_dir / "changes.csv")
        daily_rows = _read_csv_dicts(run_dir / "daily.csv")
        actual_days = len(daily_rows) if daily_rows else int(summary.get("days", 30))
        down_swaps = sum(1 for r in changes if r.get("selected") == "14T")
        up_swaps = sum(1 for r in changes if r.get("selected") == "30T")

        resolved_case = case_dir
        if resolved_case is None:
            if meta.get("builtin"):
                resolved_case = self.builtin_case_dir
            else:
                cand = run_dir.parent / "case"
                resolved_case = cand if (cand / "01_线路班次.csv").is_file() else self.builtin_case_dir

        physics = self._load_physics_meta(resolved_case)
        env = self._compute_run_env_metrics(run_dir, resolved_case, physics)

        own_trips = int(summary.get("own_trips", 0))
        outside_trips = int(summary.get("outside_trips", 0))

        # Paired baseline delta for plain-language savings & CO2 attribution
        paired_env_delta: dict[str, Any] | None = None
        baseline_dir: Path | None = None
        if meta.get("builtin"):
            cand_base = self.builtin_runs_dir / "Fixed_10"
            if (cand_base / "summary.json").is_file():
                baseline_dir = cand_base
        else:
            cand_base = run_dir.parent / "baseline_run"
            if (cand_base / "summary.json").is_file():
                baseline_dir = cand_base

        if baseline_dir is not None:
            base_sum = json.loads((baseline_dir / "summary.json").read_text(encoding="utf-8"))
            base_env = self._compute_run_env_metrics(baseline_dir, resolved_case, physics)
            base_total_trips = int(base_sum.get("own_trips", 0)) + int(base_sum.get("outside_trips", 0))
            base_out_trips = int(base_sum.get("outside_trips", 0))
            paired_env_delta = {
                "baseline_total_km": base_env["total_km"],
                "baseline_co2_tons": base_env["co2_tons"],
                "saved_km": round(base_env["total_km"] - env["total_km"], 0),
                "saved_fuel_liters": round(base_env["fuel_liters"] - env["fuel_liters"], 0),
                "saved_co2_tons": round(base_env["co2_tons"] - env["co2_tons"], 2),
                "reduced_trips": base_total_trips - (own_trips + outside_trips),
                "reduced_outside_trips": base_out_trips - outside_trips,
            }

        return {
            **meta,
            "cost": {
                "own": round(float(costs.get("own", 0)), 2),
                "outside": round(float(costs.get("outside", 0)), 2),
                "underload": round(float(costs.get("underload", 0)), 2),
                "overflow": round(float(costs.get("overflow", 0)), 2),
                "transfer": round(float(costs.get("transfer", 0)), 2),
                "total": round(float(costs.get("total", 0)), 2),
            },
            "own_trips": own_trips,
            "serial_trips": int(summary.get("serial_trips", 0)),
            "outside_trips": outside_trips,
            "own_load_rate": _load_rate_pct(summary.get("own_load_rate", 0)),
            "wall_seconds": round(float(summary.get("wall_seconds", 0)), 2),
            "down_swaps": down_swaps,
            "up_swaps": up_swaps,
            "total_swaps": len(changes),
            "audit_passed": bool(audit.get("passed", summary.get("audit_passed", True))),
            "on_time_rate": round(float(audit.get("on_time_cage_rate", 1.0)) * 100.0, 2),
            "days": actual_days,
            "has_paired_baseline": bool(meta.get("has_paired_baseline", False)),
            "paired_baseline_total": meta.get("paired_baseline_total"),
            "physics": physics,
            "env": env,
            "paired_baseline_env": paired_env_delta,
        }

    def list_scenarios(self) -> list[dict[str, Any]]:
        items: list[dict[str, Any]] = []
        # Built-in scenarios
        for m in BUILTIN_SCENARIO_META:
            rdir = self.builtin_runs_dir / m["dir_name"]
            if (rdir / "summary.json").is_file():
                items.append(self._summarize_run_dir(rdir, m))

        # User custom scenarios (newest first)
        custom_items: list[dict[str, Any]] = []
        for sdir in sorted(self.scenarios_dir.iterdir(), reverse=True):
            meta_file = sdir / "meta.json"
            run_dir = sdir / "run"
            if meta_file.is_file() and (run_dir / "summary.json").is_file():
                meta = json.loads(meta_file.read_text(encoding="utf-8"))
                custom_items.append(self._summarize_run_dir(run_dir, meta))
        custom_items.sort(key=lambda x: x.get("created_at", ""), reverse=True)
        return custom_items + items

    def resolve_scenario_paths(self, scenario_id: str) -> tuple[dict[str, Any], Path, Path]:
        """Return (meta, run_dir, case_dir) for a built-in or user scenario."""
        for m in BUILTIN_SCENARIO_META:
            if m["id"] == scenario_id:
                rdir = self.builtin_runs_dir / m["dir_name"]
                if not (rdir / "summary.json").is_file():
                    raise KeyError(f"预置方案不存在：{scenario_id}")
                return m, rdir, self.builtin_case_dir

        sdir = self.scenarios_dir / scenario_id
        meta_file = sdir / "meta.json"
        if meta_file.is_file() and (sdir / "run" / "summary.json").is_file():
            meta = json.loads(meta_file.read_text(encoding="utf-8"))
            case_dir = sdir / "case" if (sdir / "case" / "01_线路班次.csv").is_file() else self.builtin_case_dir
            return meta, sdir / "run", case_dir
        raise KeyError(f"未找到方案：{scenario_id}")

    def delete_scenario(self, scenario_id: str):
        sdir = self.scenarios_dir / scenario_id
        if not sdir.is_dir():
            raise KeyError("仅支持删除用户自建方案，内置基准方案不可删除")
        shutil.rmtree(sdir)

    # ------------------------------------------------------------------
    # Dashboard & Analytics payloads
    # ------------------------------------------------------------------
    def get_dashboard_payload(self) -> dict[str, Any]:
        meta = json.loads((self.builtin_root / "benchmark_meta.json").read_text(encoding="utf-8"))
        main_study = json.loads((self.builtin_root / "main_study_results.json").read_text(encoding="utf-8"))
        scenarios = self.list_scenarios()
        fixed_total = float(main_study["fixed"]["total"])

        offline_unrestricted = float(main_study.get("offline", {}).get("unrestricted", {}).get("total", 4296101.0))
        strategy_cards = []
        card_ids = [
            "builtin-fixed-10",
            "builtin-direct-dyn-10",
            "builtin-native-consol-10",
            "builtin-myopic-d1-10",
            "builtin-mixed-cost-10",
            "builtin-mixed-prot-10",
        ]
        by_id = {s["id"]: s for s in scenarios}
        for cid in card_ids:
            if cid in by_id:
                row = dict(by_id[cid])
                tot = row["cost"]["total"]
                row["saving_yuan"] = round(fixed_total - tot, 2)
                row["saving_pct"] = round((fixed_total - tot) / fixed_total * 100.0, 2)
                row["gap_vs_offline_pct"] = round((tot - offline_unrestricted) / offline_unrestricted * 100.0, 2)
                strategy_cards.append(row)

        tier_rows = []
        for tier in (5, 10, 20):
            mc = by_id.get(f"builtin-mixed-cost-{tier:02d}")
            mp = by_id.get(f"builtin-mixed-prot-{tier:02d}")
            if mc and mp:
                tier_rows.append({
                    "tier": tier,
                    "mixed_cost_total": mc["cost"]["total"],
                    "mixed_cost_saving_pct": round((fixed_total - mc["cost"]["total"]) / fixed_total * 100.0, 2),
                    "mixed_cost_outside": mc["outside_trips"],
                    "mixed_prot_total": mp["cost"]["total"],
                    "mixed_prot_saving_pct": round((fixed_total - mp["cost"]["total"]) / fixed_total * 100.0, 2),
                    "mixed_prot_outside": mp["outside_trips"],
                })

        return {
            "system_name": "干线集装网络动态运力调度与决策系统",
            "version": "V1.0",
            "dataset_name": "SynLinehaul-30D",
            "benchmark_meta": meta,
            "offline_unrestricted_total": offline_unrestricted,
            "fixed_baseline_total": fixed_total,
            "strategy_cards": strategy_cards,
            "tier_comparison": tier_rows,
            "scenarios": scenarios,
        }

    def get_analytics_payload(self) -> dict[str, Any]:
        main_study = json.loads((self.builtin_root / "main_study_results.json").read_text(encoding="utf-8"))
        stress_study = json.loads((self.builtin_root / "stress_study_results.json").read_text(encoding="utf-8"))

        # Normalize frontier points
        raw_frontier = main_study.get("frontier", [])
        frontier = []
        for row in raw_frontier:
            if isinstance(row, dict):
                frontier.append(row)

        # Normalize 90-month stress regimes into clean array
        regime_labels = {
            "stat_05": ("稳态噪声 5%", "stationary"),
            "stat_10": ("稳态噪声 10%", "stationary"),
            "stat_20": ("稳态噪声 20%", "stationary"),
            "wave_indep": ("早晚班独立误差", "stationary"),
            "over": ("持续高报 +10%", "drift"),
            "under": ("持续低报 -10%", "drift"),
            "flip": ("月中方向反转", "drift"),
            "peak_drop_multi": ("峰后多日骤降", "peak_drop"),
            "peak_drop_single": ("峰后单日骤降", "peak_drop"),
        }
        stress_rows = []
        for key, item in stress_study.get("summary_90", {}).items():
            label, group = regime_labels.get(key, (key, "other"))
            stress_rows.append({"key": key, "label": label, "group": group, **item})

        raw_grad = main_study.get("gradient", {})
        distance_gradient = {
            "points": raw_grad.get("hubs", []),
            "r2": float(raw_grad.get("r2", 0.0)),
            "p_value": float(raw_grad.get("p_value", 0.0)),
            "slope_pct_per_km": float(raw_grad.get("slope_pct_per_km", 0.0)),
            "intercept": float(raw_grad.get("intercept", 0.0)),
        }

        return {
            "frontier": frontier,
            "distance_gradient": distance_gradient,
            "mechanisms": main_study.get("mechanisms", {}),
            "corridor": main_study.get("corridor", {}),
            "syn1500": main_study.get("syn1500", {}),
            "runtime_stats": main_study.get("runtime_stats", {}),
            "ip_vs_flow": main_study.get("ip_vs_flow", {}),
            "tamper_audit": main_study.get("tamper_audit", {}),
            "stress_90": stress_rows,
        }

    # ------------------------------------------------------------------
    # Scenario detail, daily series, topology & fleet matrix
    # ------------------------------------------------------------------
    def get_scenario_daily(self, scenario_id: str) -> dict[str, Any]:
        meta, run_dir, _ = self.resolve_scenario_paths(scenario_id)
        summary_card = self._summarize_run_dir(run_dir, meta)
        daily_rows = []
        for r in _read_csv_dicts(run_dir / "daily.csv"):
            daily_rows.append({
                "day": int(r["day"]),
                "own": round(float(r.get("own_yuan", r.get("own", 0))), 2),
                "outside": round(float(r.get("outside_yuan", r.get("outside", 0))), 2),
                "underload": round(float(r.get("underload_yuan", r.get("underload", 0))), 2),
                "overflow": round(float(r.get("overflow_yuan", r.get("overflow", 0))), 2),
                "transfer": round(float(r.get("transfer_yuan", r.get("transfer", 0))), 2),
                "total": round(float(r.get("total_yuan", r.get("total", 0))), 2),
                "own_trips": int(r.get("own_trips", 0)),
                "serial_trips": int(r.get("serial_trips", 0)),
                "outside_trips": int(r.get("outside_trips", 0)),
                "cages": int(float(r.get("total_cages", r.get("cages", 0)))),
                "load_rate": _load_rate_pct(r.get("own_load_rate", 0)),
            })
        audit_path = run_dir / "independent_audit.json"
        audit = json.loads(audit_path.read_text(encoding="utf-8")) if audit_path.is_file() else {"passed": True}
        return {"scenario": summary_card, "daily": daily_rows, "audit": audit}

    def get_scenario_day_topology(
        self,
        scenario_id: str,
        day: int,
        slot: int | None = None,
        *,
        use_paired_baseline: bool = False,
    ) -> dict[str, Any]:
        """Build abstract geometric network topology & trip details for a specific day."""
        meta, run_dir, case_dir = self.resolve_scenario_paths(scenario_id)
        label_used = meta["label"]
        if use_paired_baseline:
            if meta.get("builtin"):
                _, run_dir, case_dir = self.resolve_scenario_paths("builtin-fixed-10")
                label_used = "同场景固定班次基准"
            else:
                paired_dir = run_dir.parent / "baseline_run"
                if (paired_dir / "trips.csv").is_file():
                    run_dir = paired_dir
                    label_used = f"{meta['label']} · 同场景固定班次基准"
        slot_rows = _read_csv_dicts(case_dir / "01_线路班次.csv")
        combo_rows = _read_csv_dicts(case_dir / "02_串点候选.csv")
        actual_rows = _read_csv_dicts(case_dir / "04_实际需求.csv")
        stop_actual_cages: Counter[str] = Counter()
        for r in actual_rows:
            if int(r["日序"]) != day:
                continue
            if slot is not None and int(r["班次"]) != slot:
                continue
            stop_actual_cages[r["线路"]] += int(r["实际笼量"])

        # Map line -> (center, destination, nominal_kind, km)
        line_info: dict[str, dict[str, Any]] = {}
        hub_lines: dict[str, list[str]] = defaultdict(list)
        for r in slot_rows:
            ln = r["线路"]
            if ln not in line_info:
                line_info[ln] = {
                    "line": ln,
                    "center": r["中心"],
                    "destination": r["目的地"],
                    "nominal_kind": r["车型"],
                    "km": int(r["直达公里"]),
                }
                hub_lines[r["中心"]].append(ln)

        combo_stops = {r["组合"]: r["依次线路"].split("|") for r in combo_rows}
        combo_km = {r["组合"]: int(r["计费公里"]) for r in combo_rows}
        tariff_rows = _read_csv_dicts(case_dir / "08_费率参数.csv")
        t_val = {(r["参数编码"], r["车型"]): float(r["数值"]) for r in tariff_rows}
        cap_map = {k: int(v) for (code, k), v in t_val.items() if code == "capacity"}
        rate_map = {k: v for (code, k), v in t_val.items() if code == "rate_per_km"}
        min_map = {k: v for (code, k), v in t_val.items() if code == "min_trip_cost"}
        out_mult = t_val.get(("outsourcing_multiplier", "通用"), 1.5)
        under_thr = t_val.get(("underload_threshold", "通用"), 0.7)
        under_unit = t_val.get(("underload_unit_cost", "通用"), 9.0)
        over_unit = t_val.get(("overflow_unit_cost", "通用"), 12.0)
        hubs = sorted(hub_lines.keys())
        physics = self._load_physics_meta(case_dir)
        hub_disp = physics.get("hub_display_names", {})
        stop_disp = physics.get("stop_display_names", {})

        # Deterministic clean geometric layout (zero real-world map boundaries)
        # Arrange hubs evenly on an inner ring; destinations radiate cleanly in each hub's sector
        hub_nodes = []
        stop_nodes = []
        cx, cy = 500.0, 320.0
        hub_rx, hub_ry = 250.0, 170.0
        n_hubs = max(1, len(hubs))

        hub_pos: dict[str, tuple[float, float, float]] = {}
        for idx, h in enumerate(hubs):
            angle = -math.pi / 2 + (2 * math.pi * idx) / n_hubs
            hx = round(cx + hub_rx * math.cos(angle), 1)
            hy = round(cy + hub_ry * math.sin(angle), 1)
            hub_pos[h] = (hx, hy, angle)
            mean_km = round(sum(line_info[ln]["km"] for ln in hub_lines[h]) / max(1, len(hub_lines[h])), 1)
            hub_nodes.append({
                "id": h,
                "name": hub_disp.get(h, h),
                "x": hx,
                "y": hy,
                "angle": round(angle, 4),
                "line_count": len(hub_lines[h]),
                "mean_km": mean_km,
            })

            lines_sorted = sorted(hub_lines[h])
            m_lines = len(lines_sorted)
            sector_span = min(0.55, (2 * math.pi / n_hubs) * 0.78)
            for j, ln in enumerate(lines_sorted):
                frac = (j / max(1, m_lines - 1)) - 0.5 if m_lines > 1 else 0.0
                ang = angle + frac * sector_span
                dist_norm = 58.0 + (line_info[ln]["km"] / 210.0) * 68.0
                sx = round(hx + dist_norm * math.cos(ang), 1)
                sy = round(hy + dist_norm * math.sin(ang), 1)
                stop_nodes.append({
                    "id": ln,
                    "name": stop_disp.get(ln, line_info[ln]["destination"]),
                    "hub": h,
                    "destination": line_info[ln]["destination"],
                    "nominal_kind": line_info[ln]["nominal_kind"],
                    "km": line_info[ln]["km"],
                    "actual_cages": int(stop_actual_cages.get(ln, 0)),
                    "x": sx,
                    "y": sy,
                })

        # Filter day trips & summarize per hub
        trips_all = _read_csv_dicts(run_dir / "trips.csv")
        day_trips = []
        hub_stats: dict[str, dict[str, Any]] = {
            h: {
                "hub": h, "own_trips": 0, "serial_trips": 0, "outside_trips": 0,
                "down_swaps": 0, "up_swaps": 0, "cages": 0, "cost": 0.0,
            }
            for h in hubs
        }
        edges = []
        for idx, r in enumerate(trips_all):
            if int(r["day"]) != day:
                continue
            s_id = int(r["slot"])
            if slot is not None and s_id != slot:
                continue
            route_name = r["route"]
            service = r.get("service", "own")
            vtype = r.get("vehicle_type", "")
            stops = combo_stops.get(route_name, [route_name])
            hub = line_info[stops[0]]["center"] if stops and stops[0] in line_info else r.get("center", hubs[0])
            nominal = line_info[stops[0]]["nominal_kind"] if stops and stops[0] in line_info else vtype
            cages = int(float(r.get("departing_cages", r.get("cages", r.get("loaded_cages", 0)))))
            cap = int(cap_map.get(vtype, 120 if vtype == "30T" else 60))
            dist_km = combo_km.get(route_name, line_info[stops[0]]["km"] if stops and stops[0] in line_info else 100)
            base_fee = max(min_map.get(vtype, 1200.0 if vtype == "30T" else 480.0), rate_map.get(vtype, 6.0 if vtype == "30T" else 5.0) * dist_km)
            is_outside = service == "outside"
            is_serial = len(stops) > 1
            if is_outside:
                trip_cost = round(base_fee * out_mult, 2)
                under_cost = 0.0
                over_cost = round(cages * over_unit, 2)
            else:
                trip_cost = round(base_fee, 2)
                shortfall = max(0, int(round(cap * under_thr)) - cages)
                under_cost = round(shortfall * under_unit, 2)
                over_cost = 0.0
            is_swap = (not is_outside) and nominal != vtype
            swap_dir = "down" if (is_swap and vtype == "14T") else ("up" if (is_swap and vtype == "30T") else "none")

            st = hub_stats[hub]
            st["cages"] += cages
            st["cost"] = round(st["cost"] + trip_cost + under_cost + over_cost, 2)
            if is_outside:
                st["outside_trips"] += 1
            else:
                st["own_trips"] += 1
                if is_serial:
                    st["serial_trips"] += 1
                if swap_dir == "down":
                    st["down_swaps"] += 1
                elif swap_dir == "up":
                    st["up_swaps"] += 1

            category = (
                "outside" if is_outside else
                "swap_down" if swap_dir == "down" else
                "swap_up" if swap_dir == "up" else
                "serial" if is_serial else
                "direct"
            )
            # Real-world 24h vehicle speed, congestion & SLA arrival computation
            tr = physics.get("time_rules") or {}
            spd_base = float(tr.get("small_speed_kmh", 80.0)) if vtype == "14T" else float(tr.get("large_speed_kmh", 65.0))
            cong = float(tr.get("day_congestion", 1.0)) if s_id == 1 else float(tr.get("night_congestion", 0.85))
            eff_spd = max(25.0, spd_base * cong)
            dep_min = int(tr.get("day_dep_min", 360)) if s_id == 1 else int(tr.get("night_dep_min", 1080))
            unload_m = int(physics.get("unload_min", 18))
            late_pen = float(tr.get("late_penalty_per_min", 15.0))
            stop_slas_map = tr.get("stop_slas") or {}
            def_sla = int(tr.get("day_sla_min", 570)) if s_id == 1 else int(tr.get("night_sla_min", 1290))

            stop_etas = []
            cur_t = dep_min
            max_late = 0
            for si, sid in enumerate(stops):
                leg_dist = line_info.get(sid, {}).get("km", 80) if si == 0 else max(20, int(round(combo_km.get(route_name, 100) / max(1, len(stops)))))
                drv_m = max(8, int(round(leg_dist * 60.0 / eff_spd)))
                arr_t = cur_t + drv_m
                fin_t = arr_t + unload_m
                s_sla_rec = stop_slas_map.get(sid) or {}
                sla_t = int(s_sla_rec.get("day_sla_min" if s_id == 1 else "night_sla_min", def_sla))
                l_m = max(0, fin_t - sla_t)
                if l_m > max_late:
                    max_late = l_m
                stop_etas.append({
                    "stop_id": sid,
                    "arrive_min": arr_t,
                    "finish_min": fin_t,
                    "sla_min": sla_t,
                    "late_min": l_m,
                })
                cur_t = fin_t
            last_back_km = line_info.get(stops[-1], {}).get("km", 80) if stops else 80
            return_min = cur_t + max(8, int(round(last_back_km * 60.0 / eff_spd)))

            trip_obj = {
                "id": f"d{day}-s{s_id}-{idx}",
                "day": day,
                "slot": s_id,
                "hub": hub,
                "vehicle": r.get("vehicle", "外包车"),
                "route": route_name,
                "stops": stops,
                "service": service,
                "vehicle_type": vtype,
                "nominal_type": nominal,
                "cages": cages,
                "capacity": cap,
                "load_rate": round(cages / max(1, cap) * 100.0, 1),
                "trip_cost": trip_cost,
                "underload_cost": under_cost,
                "overflow_cost": over_cost,
                "category": category,
                "swap_dir": swap_dir,
                "dep_min": dep_min,
                "stop_etas": stop_etas,
                "return_min": return_min,
                "late_min": max_late,
                "late_cost": round(max_late * late_pen, 2),
                "speed_kmh": round(eff_spd, 1),
            }
            day_trips.append(trip_obj)
            edges.append({
                "id": trip_obj["id"],
                "hub": hub,
                "stops": stops,
                "category": category,
                "vehicle_type": vtype,
                "cages": cages,
                "slot": s_id,
                "route": route_name,
            })

        physics = self._load_physics_meta(case_dir)
        return {
            "scenario_id": scenario_id,
            "scenario_label": label_used,
            "day": day,
            "slot": slot,
            "hubs": hub_nodes,
            "stops": stop_nodes,
            "edges": edges,
            "hub_stats": list(hub_stats.values()),
            "trips": day_trips,
            "physics": physics,
        }

    def get_scenario_fleet(self, scenario_id: str, hub_filter: str | None = None) -> dict[str, Any]:
        """Build 280-vehicle x 30-day duty matrix from fleet.csv and trips.csv."""
        meta, run_dir, case_dir = self.resolve_scenario_paths(scenario_id)
        fleet_rows = _read_csv_dicts(run_dir / "fleet.csv")
        trips_rows = _read_csv_dicts(run_dir / "trips.csv")
        v_init = _read_csv_dicts(case_dir / "06_车辆期初.csv")

        v_meta = {
            r["车辆"]: {"vehicle": r["车辆"], "kind": r["车型"], "home_hub": r["第1天初中心"]}
            for r in v_init
        }

        trip_lookup: dict[tuple[str, int], dict[str, Any]] = {}
        for r in trips_rows:
            if r.get("service") == "outside":
                continue
            vno = r.get("vehicle", "")
            d = int(r["day"])
            route = r["route"]
            vtype = r["vehicle_type"]
            trip_lookup[(vno, d)] = {
                "route": route,
                "slot": int(r["slot"]),
                "cages": int(float(r.get("departing_cages", r.get("cages", r.get("loaded_cages", 0))))),
                "is_serial": route.startswith("P"),
                "vehicle_type": vtype,
            }

        by_vehicle: dict[str, list[dict[str, Any]]] = defaultdict(list)
        max_streak = 0
        total_work_days = 0
        for r in fleet_rows:
            vno = r["vehicle"]
            if hub_filter and v_meta.get(vno, {}).get("home_hub") != hub_filter:
                continue
            d = int(r["day"])
            worked = str(r.get("worked", "0")) in ("1", "True", "true")
            streak = int(r.get("end_streak", r.get("streak_end", r.get("streak", 0))))
            max_streak = max(max_streak, streak)
            if worked:
                total_work_days += 1
            tinfo = trip_lookup.get((vno, d))
            status = "rest"
            if worked:
                status = "serial" if (tinfo and tinfo["is_serial"]) else "direct"
            by_vehicle[vno].append({
                "day": d,
                "worked": worked,
                "streak": streak,
                "status": status,
                "route": tinfo["route"] if tinfo else None,
                "cages": tinfo["cages"] if tinfo else 0,
            })

        vehicles_list = []
        for vno in sorted(by_vehicle.keys()):
            days_arr = sorted(by_vehicle[vno], key=lambda x: x["day"])
            info = v_meta.get(vno, {"vehicle": vno, "kind": "30T", "home_hub": vno.split("-")[0]})
            work_cnt = sum(1 for x in days_arr if x["worked"])
            vehicles_list.append({
                **info,
                "work_days": work_cnt,
                "max_streak": max((x["streak"] for x in days_arr), default=0),
                "days": days_arr,
            })

        all_hubs = sorted({r["第1天初中心"] for r in v_init})
        return {
            "scenario_id": scenario_id,
            "scenario_label": meta["label"],
            "hubs": all_hubs,
            "vehicle_count": len(vehicles_list),
            "max_streak_observed": max_streak,
            "streak_rule_passed": max_streak <= 6,
            "total_work_days": total_work_days,
            "vehicles": vehicles_list,
        }

    # ------------------------------------------------------------------
    # Draft dataset workspace (for upload & inline Excel-like editing)
    # ------------------------------------------------------------------
    def ensure_draft(self, draft_id: str | None = None) -> tuple[str, Path]:
        if draft_id:
            ddir = self.drafts_dir / draft_id
            if ddir.is_dir() and (ddir / "01_线路班次.csv").is_file():
                return draft_id, ddir
        new_id = f"draft_{uuid4().hex[:10]}"
        ddir = self.drafts_dir / new_id
        ddir.mkdir(parents=True, exist_ok=True)
        for f in self.builtin_case_dir.iterdir():
            if f.is_file():
                shutil.copy2(f, ddir / f.name)
        return new_id, ddir

    def get_draft_tables(
        self,
        draft_id: str | None,
        *,
        day_filter: int | None = None,
        hub_filter: str | None = None,
        error_tier: int = 10,
    ) -> dict[str, Any]:
        did, ddir = self.ensure_draft(draft_id)
        validation = validate_case_directory(ddir, error_tier=error_tier)

        tariffs = _read_csv_dicts(ddir / "08_费率参数.csv")
        for r in tariffs:
            zh = TARIFF_ZH_LABELS.get((r.get("参数编码", ""), r.get("车型", "")))
            if zh:
                r["中文名称"] = zh[0]
                if not r.get("说明") or any(ord(c) < 128 and c.isalpha() for c in r.get("说明", "")[:12]):
                    r["说明"] = zh[1]
            else:
                r["中文名称"] = r.get("参数编码", "")
        slots = _read_csv_dicts(ddir / "01_线路班次.csv")
        line_to_hub = {r["线路"]: r["中心"] for r in slots}
        line_to_kind = {r["线路"]: r["车型"] for r in slots}
        line_to_ref = {(r["线路"], int(r["班次"])): int(r["常态参考笼量"]) for r in slots}

        fc_path = ddir / f"05_预测_{error_tier:02d}%.csv"
        if not fc_path.is_file():
            fc_path = ddir / "05_需求预测.csv"
        fc_map: dict[tuple[int, str, int, int], int] = {}
        for r in _read_csv_dicts(fc_path):
            fc_map[(int(r["目标日序"]), r["线路"], int(r["班次"]), int(r["提前天数"]))] = int(r["预测笼量"])

        demand_rows = []
        for r in _read_csv_dicts(ddir / "04_实际需求.csv"):
            d, ln, sid = int(r["日序"]), r["线路"], int(r["班次"])
            hub = line_to_hub.get(ln, "")
            if day_filter is not None and d != day_filter:
                continue
            if hub_filter and hub != hub_filter:
                continue
            act_q = int(r["实际笼量"])
            demand_rows.append({
                "day": d,
                "line": ln,
                "slot": sid,
                "hub": hub,
                "kind": line_to_kind.get(ln, ""),
                "reference": line_to_ref.get((ln, sid), 0),
                "actual": act_q,
                "d1_forecast": fc_map.get((d, ln, sid, 1), act_q),
                "d2_forecast": fc_map.get((d, ln, sid, 2), act_q),
            })

        return {
            "draft_id": did,
            "validation": validation,
            "tariffs": tariffs,
            "demand_rows": demand_rows[:300],
            "total_matching_rows": len(demand_rows),
            "hubs": sorted(set(line_to_hub.values())),
        }

    def apply_draft_edits(
        self,
        draft_id: str,
        *,
        tariff_updates: list[dict[str, Any]] | None = None,
        demand_updates: list[dict[str, Any]] | None = None,
        quick_shock: dict[str, Any] | None = None,
        error_tier: int = 10,
    ) -> dict[str, Any]:
        """Apply inline Excel-like edits to tariff or demand/forecast tables and re-run validator."""
        did, ddir = self.ensure_draft(draft_id)

        if tariff_updates:
            tpath = ddir / "08_费率参数.csv"
            rows = _read_csv_dicts(tpath)
            upd_map = {(u["参数编码"], u["车型"]): str(u["数值"]) for u in tariff_updates}
            for r in rows:
                k = (r["参数编码"], r["车型"])
                if k in upd_map:
                    r["数值"] = upd_map[k]
            fieldnames = list(rows[0].keys()) if rows else ["参数编码", "车型", "数值", "单位", "说明"]
            with tpath.open("w", encoding="utf-8-sig", newline="") as fh:
                w = csv.DictWriter(fh, fieldnames=fieldnames)
                w.writeheader()
                w.writerows(rows)

        if demand_updates or quick_shock:
            act_path = ddir / "04_实际需求.csv"
            act_rows = _read_csv_dicts(act_path)
            fc_paths = [
                p for p in [
                    ddir / "05_需求预测.csv",
                    ddir / f"05_预测_{error_tier:02d}%.csv",
                    ddir / "05_预测_05%.csv",
                    ddir / "05_预测_10%.csv",
                    ddir / "05_预测_20%.csv",
                ]
                if p.is_file()
            ]
            # Load primary forecast
            primary_fc = ddir / f"05_预测_{error_tier:02d}%.csv"
            if not primary_fc.is_file():
                primary_fc = ddir / "05_需求预测.csv"
            fc_rows = _read_csv_dicts(primary_fc)

            # Index edits
            act_edits: dict[tuple[int, str, int], int] = {}
            d1_edits: dict[tuple[int, str, int], int] = {}
            d2_edits: dict[tuple[int, str, int], int] = {}
            for u in (demand_updates or []):
                key = (int(u["day"]), str(u["line"]), int(u["slot"]))
                if "actual" in u and u["actual"] is not None:
                    act_edits[key] = max(0, int(u["actual"]))
                if "d1_forecast" in u and u["d1_forecast"] is not None:
                    d1_edits[key] = max(0, int(u["d1_forecast"]))
                if "d2_forecast" in u and u["d2_forecast"] is not None:
                    d2_edits[key] = max(0, int(u["d2_forecast"]))

            # Optional quick scenario shock (e.g. multiply days 9-10 by 1.3)
            shock_days = set(quick_shock.get("days", [])) if quick_shock else set()
            shock_mult = float(quick_shock.get("multiplier", 1.0)) if quick_shock else 1.0
            shock_hub = quick_shock.get("hub") if quick_shock else None
            line_to_hub = {r["线路"]: r["中心"] for r in _read_csv_dicts(ddir / "01_线路班次.csv")}

            for r in act_rows:
                k = (int(r["日序"]), r["线路"], int(r["班次"]))
                if k in act_edits:
                    r["实际笼量"] = str(act_edits[k])
                elif shock_days and k[0] in shock_days and (not shock_hub or line_to_hub.get(k[1]) == shock_hub):
                    r["实际笼量"] = str(max(1, round(int(r["实际笼量"]) * shock_mult)))

            for r in fc_rows:
                td, lead, ln, sid = int(r["目标日序"]), int(r["提前天数"]), r["线路"], int(r["班次"])
                k = (td, ln, sid)
                if lead == 1 and k in d1_edits:
                    r["预测笼量"] = str(d1_edits[k])
                elif lead == 2 and k in d2_edits:
                    r["预测笼量"] = str(d2_edits[k])
                elif shock_days and td in shock_days and (not shock_hub or line_to_hub.get(ln) == shock_hub):
                    r["预测笼量"] = str(max(1, round(int(r["预测笼量"]) * shock_mult)))

            with act_path.open("w", encoding="utf-8-sig", newline="") as fh:
                w = csv.DictWriter(fh, fieldnames=["日序", "线路", "班次", "实际笼量"])
                w.writeheader()
                w.writerows(act_rows)

            for fp in set(fc_paths + [ddir / "05_需求预测.csv"]):
                with fp.open("w", encoding="utf-8-sig", newline="") as fh:
                    w = csv.DictWriter(fh, fieldnames=["目标日序", "提前天数", "发布日序", "线路", "班次", "预测笼量"])
                    w.writeheader()
                    w.writerows(fc_rows)

        return self.get_draft_tables(did, error_tier=error_tier)

    # ------------------------------------------------------------------
    # Async solver job queue with live SSE notifications
    # ------------------------------------------------------------------
    def _notify(self, job_id: str):
        with self._lock:
            for cond in list(self._subscribers.get(job_id, [])):
                with cond:
                    cond.notify_all()

    def generate_draft_from_config(self, config: dict[str, Any]) -> dict[str, Any]:
        """Generate a brand new parametric synthetic case into a fresh draft workspace."""
        new_id = f"draft_{uuid4().hex[:10]}"
        ddir = self.drafts_dir / new_id
        gen_meta = generate_custom_case(ddir, config)
        tier = int(gen_meta.get("error_tier", 10))
        payload = self.get_draft_tables(new_id, day_filter=min(gen_meta["days"], 3), error_tier=tier)
        payload["generated_meta"] = gen_meta
        return payload

    def submit_solve_job(
        self,
        *,
        draft_id: str | None,
        label: str,
        strategy: str,
        error_tier: int = 10,
        max_extra: int | None = None,
    ) -> dict[str, Any]:
        if strategy not in STRATEGY_LABELS:
            raise ValueError(f"不支持的策略：{strategy}")
        did, draft_dir = self.ensure_draft(draft_id)
        validation = validate_case_directory(draft_dir, error_tier=error_tier)
        if not validation["ok"]:
            raise ValueError(f"数据安检未通过（共 {validation['error_count']} 项红灯错误），请先修正后再启动求解。")

        job_id = f"job_{uuid4().hex[:12]}"
        scenario_id = f"custom-{datetime.now().strftime('%m%d-%H%M%S')}-{uuid4().hex[:4]}"
        clean_label = label.strip() or f"{STRATEGY_LABELS[strategy]} · 自定义方案"
        cancel_ev = threading.Event()

        job_state = {
            "job_id": job_id,
            "scenario_id": scenario_id,
            "label": clean_label,
            "strategy": strategy,
            "strategy_label": STRATEGY_LABELS[strategy],
            "error_tier": error_tier,
            "status": "queued",
            "progress_pct": 0,
            "current_day": 0,
            "total_days": validation["stats"]["days"],
            "phase": "queued",
            "message": "任务已进入后台求解队列...",
            "created_at": _utc_now(),
            "finished_at": None,
            "elapsed_s": 0.0,
            "error": None,
            "result_scenario": None,
        }
        with self._lock:
            self._jobs[job_id] = job_state
            self._cancel_events[job_id] = cancel_ev

        def _worker():
            t0 = perf_counter()
            scenario_dir = self.scenarios_dir / scenario_id
            case_copy = scenario_dir / "case"
            run_out = scenario_dir / "run"
            try:
                shutil.copytree(draft_dir, case_copy)

                def _cb(day: int, total_days: int, phase: str, msg: str):
                    pct = 94 if phase == "auditing" else min(90, round(day / max(1, total_days) * 90))
                    with self._lock:
                        self._jobs[job_id].update({
                            "status": "running",
                            "progress_pct": pct,
                            "current_day": day,
                            "total_days": total_days,
                            "phase": phase,
                            "message": msg,
                            "elapsed_s": round(perf_counter() - t0, 2),
                        })
                    self._notify(job_id)

                summary = run_scheduling_job(
                    case_copy,
                    run_out,
                    strategy=strategy,
                    error_tier=error_tier,
                    max_extra=max_extra,
                    progress_cb=_cb,
                    cancel_event=cancel_ev,
                )

                # Always pair a same-dataset fixed baseline so comparison is 100% apples-to-apples
                paired_baseline_total = None
                has_paired_baseline = False
                if strategy != "fixed":
                    base_out = scenario_dir / "baseline_run"
                    base_summary = run_scheduling_job(
                        case_copy,
                        base_out,
                        strategy="fixed",
                        error_tier=error_tier,
                        cancel_event=cancel_ev,
                    )
                    paired_baseline_total = round(float(base_summary["cost_yuan"]["total"]), 2)
                    has_paired_baseline = True

                meta = {
                    "id": scenario_id,
                    "label": clean_label,
                    "short_label": clean_label[:14],
                    "strategy": strategy,
                    "strategy_label": STRATEGY_LABELS[strategy],
                    "error_tier": error_tier,
                    "builtin": False,
                    "created_at": _utc_now(),
                    "has_paired_baseline": has_paired_baseline,
                    "paired_baseline_total": paired_baseline_total,
                    "description": f"基于自由配置或上传数据（{did}）实时求解并过审的自定义调度方案。",
                }
                (scenario_dir / "meta.json").write_text(
                    json.dumps(meta, ensure_ascii=False, indent=2), encoding="utf-8"
                )
                card = self._summarize_run_dir(run_out, meta)
                with self._lock:
                    self._jobs[job_id].update({
                        "status": "completed",
                        "progress_pct": 100,
                        "phase": "done",
                        "message": f"求解完成并已归档！总成本 ¥{card['cost']['total']:,.2f}，独立审计：{'通过' if card['audit_passed'] else '告警'}",
                        "finished_at": _utc_now(),
                        "elapsed_s": round(perf_counter() - t0, 2),
                        "result_scenario": card,
                    })
                self._notify(job_id)
            except JobCancelledError as exc:
                if scenario_dir.exists():
                    shutil.rmtree(scenario_dir, ignore_errors=True)
                with self._lock:
                    self._jobs[job_id].update({
                        "status": "cancelled",
                        "phase": "cancelled",
                        "message": str(exc),
                        "finished_at": _utc_now(),
                        "elapsed_s": round(perf_counter() - t0, 2),
                    })
                self._notify(job_id)
            except Exception as exc:
                if scenario_dir.exists():
                    shutil.rmtree(scenario_dir, ignore_errors=True)
                with self._lock:
                    self._jobs[job_id].update({
                        "status": "failed",
                        "phase": "failed",
                        "message": f"求解失败：{exc}",
                        "error": str(exc),
                        "finished_at": _utc_now(),
                        "elapsed_s": round(perf_counter() - t0, 2),
                    })
                self._notify(job_id)

        threading.Thread(target=_worker, daemon=True, name=f"solver-{job_id}").start()
        return dict(job_state)

    def get_job(self, job_id: str) -> dict[str, Any]:
        with self._lock:
            if job_id not in self._jobs:
                raise KeyError(f"任务不存在：{job_id}")
            return dict(self._jobs[job_id])

    def list_jobs(self) -> list[dict[str, Any]]:
        with self._lock:
            return sorted([dict(v) for v in self._jobs.values()], key=lambda x: x["created_at"], reverse=True)

    def cancel_job(self, job_id: str) -> dict[str, Any]:
        with self._lock:
            if job_id not in self._jobs:
                raise KeyError(f"任务不存在：{job_id}")
            ev = self._cancel_events.get(job_id)
            if ev:
                ev.set()
            return dict(self._jobs[job_id])

    def subscribe_job(self, job_id: str) -> threading.Condition:
        cond = threading.Condition()
        with self._lock:
            self._subscribers[job_id].append(cond)
        return cond

    def unsubscribe_job(self, job_id: str, cond: threading.Condition):
        with self._lock:
            subs = self._subscribers.get(job_id, [])
            if cond in subs:
                subs.remove(cond)
