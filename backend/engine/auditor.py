"""Independent settlement and constraint auditor for dynamic linehaul schedules."""

from __future__ import annotations

from dataclasses import asdict
from decimal import Decimal
import json
from pathlib import Path
from typing import Any

from engine.core.data import load_case
from engine.core.ledger_validation import (
    reconcile_daily_ledger,
    reconcile_operational_metrics,
    validate_exported_ledgers,
)
from engine.core.verifier import audit_schedule, load_official_instance


def audit_run(results_dir: Path, case_dir: Path, *, mixed: bool = True) -> dict[str, Any]:
    """Run independent 8-rule verification and 0.00-CNY ledger reconciliation."""
    case = load_case(case_dir)
    audit_days = tuple(range(1, case.days + 1))
    ledgers = validate_exported_ledgers(results_dir, case, days=audit_days, mixed=mixed)
    instance = load_official_instance(case_dir)

    report = audit_schedule(
        instance,
        ledgers["transfers"],
        ledgers["owned"],
        ledgers["outsourced"],
        days=audit_days,
        commitments=ledgers["commitments"],
        mixed=mixed,
    )

    claimed = json.loads((results_dir / "summary.json").read_text(encoding="utf-8"))["cost_yuan"]
    differences: dict[str, str] = {}
    aliases = {"own": "自有", "outside": "外包", "underload": "空载", "overflow": "爆仓", "transfer": "调拨"}
    for ours, theirs in aliases.items():
        diff = report.costs.get(theirs, Decimal(0)) - Decimal(claimed[ours])
        if diff != 0:
            differences[ours] = f"{diff:.2f}"
    if report.total_cost != Decimal(claimed["total"]):
        differences["total"] = f"{report.total_cost - Decimal(claimed['total']):.2f}"

    daily_differences, daily_violations = reconcile_daily_ledger(
        results_dir, report.daily_costs, days=audit_days, required=True
    )
    metric_differences, metric_violations = reconcile_operational_metrics(
        results_dir, case, days=audit_days, initial_vehicles=None, required=True
    )
    all_violations = (
        [asdict(v) for v in report.violations]
        + list(daily_violations)
        + list(metric_violations)
    )

    passed = (
        report.feasible
        and not differences
        and not daily_differences
        and not daily_violations
        and not metric_differences
        and not metric_violations
    )

    result = {
        "passed": passed,
        "total_cost": f"{report.total_cost:.2f}",
        "on_time_cage_rate": round(float(report.on_time_cage_rate), 6),
        "on_time_slot_rate": round(float(report.on_time_slot_rate), 6),
        "owned_load_rate": round(float(report.owned_load_rate), 6),
        "events": report.events,
        "cost_differences": differences,
        "daily_cost_differences": daily_differences,
        "metric_differences": metric_differences,
        "violation_count": len(all_violations),
        "violations": all_violations[:30],
    }
    (results_dir / "independent_audit.json").write_text(
        json.dumps(result, ensure_ascii=False, indent=2), encoding="utf-8"
    )
    return result
