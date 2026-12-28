"""Write local, auditable CSV ledgers and summary JSON."""

from collections import Counter
from csv import DictWriter
from decimal import Decimal, ROUND_FLOOR
import json
from pathlib import Path


def write_table(path: Path, rows: list[dict], fields=None):
    if fields is None:
        fields = list(rows[0]) if rows else ()
    with path.open("w", encoding="utf-8-sig", newline="") as handle:
        output = DictWriter(handle, fields)
        output.writeheader()
        output.writerows(rows)


def format_cost(cost):
    return {key: f"{amount:.2f}" for key, amount in cost.items()}


class Reports:
    def __init__(self):
        self.cost = Counter()
        self.metrics = Counter()
        self.days = []
        self.trips = []
        self.segments = []
        self.moves = []
        self.vehicles = []
        self.locks = []
        self.stats = []
        self.phase_seconds = Counter()

    def log_day(self, case, plan, commitment, trips, before, after, cost, metrics):
        self.cost.update(cost)
        self.metrics.update(metrics)
        self.days.append({"day": plan.day, **format_cost(cost), **metrics})
        by_direct = Counter()
        by_serial = Counter()
        for trip in sorted(trips, key=lambda trip: (trip.route.departure, trip.vehicle)):
            route = trip.route
            flow = sum(trip.loads)
            service = "outside" if trip.outside else ("serial" if route.serial else "direct")
            self.trips.append({
                "day": plan.day, "slot": route.slot, "vehicle": trip.vehicle,
                "route": route.name, "center": route.center, "vehicle_type": route.kind, "service": service,
                "departure": route.departure, "return_at": route.return_at, "departing_cages": flow,
            })
            origin = route.center
            for i, (key, cages, finish, km) in enumerate(zip(route.stops, trip.loads, route.finish, route.leg_km), 1):
                target = case.slots[key].destination
                self.segments.append({
                    "day": plan.day, "slot": route.slot, "vehicle": trip.vehicle, "route": route.name,
                    "segment": i, "origin": origin, "destination": target, "line": key[0],
                    "distance_km": km, "carried_cages": flow, "unloaded_cages": cages, "unloaded_at": finish,
                })
                flow -= cages
                origin = target
                if service == "serial":
                    by_serial[key] += cages
            if service == "direct":
                by_direct[route.key] += 1
        for key, count in sorted(commitment.retained.items()):
            self.locks.append({
                "day": plan.day, "line": key[0], "slot": key[1], "retained": count,
                "reduced": case.slots[key].scheduled - count, "serial_coverage_committed": int(key in commitment.covered),
                "added_direct": by_direct[key] - count, "actual_serial_cages": by_serial[key],
                "retention_locked_on": commitment.recorded_day, "routes_locked_on": plan.recorded_day,
            })
        for move in plan.moves:
            arc = move.transfer
            self.moves.append({
                "day": plan.day, "vehicle": move.vehicle, "origin": arc.origin, "destination": arc.destination,
                "departure": arc.departure, "arrival": arc.arrival, "distance_km": arc.kilometers,
            })
        for number, v in sorted(after.items()):
            prev = before[number]
            self.vehicles.append({
                "day": plan.day, "vehicle": number, "vehicle_type": v.kind, "start_center": prev.center,
                "end_center": v.center, "start_streak": prev.streak, "end_streak": v.streak,
                "worked": int(bool(v.streak)),
            })

    def export(self, directory: Path, mode: str, error: int, horizon: int, forecast: str, elapsed: float, adapter,
               *, delay_limit, coupling, scenarios, oracle, candidate_limit, capacity_cuts, economic_screen,
               planning_backend, configuration_details, time_limit=None, route_replan=None, replan_time_limit=None,
               route_replan_statuses=None, ordinary_shift_replan=False, paired_d2_cover=False,
               experimental_flags=None, run_provenance=None, ordinary_shift_replan_statuses=None, paired_d2_cover_statuses=None,
               shift_14t_replan_statuses=None, newsvendor_sizing_statuses=None):
        daily_columns = (
            "day", "own", "outside", "underload", "overflow", "transfer", "total",
            "own_trips", "own_cages", "own_capacity", "serial_trips", "outside_trips", "outside_cages",
            "on_time_cages", "on_time_slots", "transfer_trips", "working_vehicles", "resting_vehicles",
        )
        write_table(directory / "daily.csv", [
            {name: record.get(name, 0) for name in daily_columns} for record in self.days
        ], daily_columns)
        write_table(directory / "trips.csv", self.trips)
        write_table(directory / "segments.csv", self.segments)
        write_table(
            directory / "transfers.csv", self.moves,
            ("day", "vehicle", "origin", "destination", "departure", "arrival", "distance_km"),
        )
        write_table(directory / "fleet.csv", self.vehicles)
        write_table(directory / "commitments.csv", self.locks)
        write_table(directory / "solver.csv", self.stats, (
            "part", "status", "seconds", "objective", "lower_bound", "gap", "variables", "repaired",
        ))
        if adapter is not None:
            write_table(directory / "forecast_log.csv", adapter.log)
            if adapter.d1_surge_guard != "off":
                write_table(directory / "d1_surge_triggers.csv", adapter.d1_surge_triggers)
            if adapter.selective_scenarios and (adapter.risk_log or not route_replan):
                write_table(directory / "risk_shifts.csv", adapter.risk_log)
        summary_metrics = {
            "own_trips": 0,
            "own_cages": 0,
            "own_capacity": 0,
            "serial_trips": 0,
            "outside_trips": 0,
            "outside_cages": 0,
            "on_time_cages": 0,
            "on_time_slots": 0,
            "transfer_trips": 0,
            **self.metrics,
        }
        summary = {
            "status": "feasible", "mode": mode, "forecast_error": error, "forecast_mode": forecast,
            "horizon": horizon, "cost_yuan": format_cost(self.cost), **summary_metrics,
            "scenarios": scenarios, "perfect_information": oracle, "allow_combos": mode in ("serial", "network", "mixed"),
            "allow_transfers": mode == "network", "network_coupling": coupling if mode == "network" else None,
            "max_combo_extra_minutes": delay_limit, "preserve_initial_day12_locks": True,
            "candidate_limit_per_center_slot": candidate_limit,
            "rounded_capacity_cuts": capacity_cuts,
            "economic_screen": economic_screen,
            "planning_backend": planning_backend,
            "ordinary_shift_replan": ordinary_shift_replan,
            "paired_d2_cover": paired_d2_cover,
            "experimental_flags": experimental_flags or {},
            "run_provenance": run_provenance or {},
            "ordinary_shift_replan_statuses": ordinary_shift_replan_statuses or {},
            "paired_d2_cover_statuses": paired_d2_cover_statuses or {},
            "shift_14t_replan_statuses": shift_14t_replan_statuses or {},
            "newsvendor_sizing_statuses": newsvendor_sizing_statuses or {},
            "time_limit": time_limit,
            "route_replan": route_replan,
            "phase_seconds": {stage: round(seconds, 3) for stage, seconds in self.phase_seconds.items()},
            "configuration_details": configuration_details,
            "on_time_rate": 1.0, "own_load_rate": self.metrics["own_cages"] / max(1, self.metrics["own_capacity"]),
            "wall_seconds": round(elapsed, 3), "solver_calls": len(self.stats),
            "max_solver_seconds": max((s["seconds"] for s in self.stats), default=0),
            "max_solver_gap": max((s["gap"] or 0 for s in self.stats), default=0),
        }
        if adapter is not None and adapter.d1_surge_guard != "off":
            summary["d1_surge_guard"] = adapter.d1_surge_guard
            summary["d1_surge_triggered_groups"] = len(adapter.d1_surge_triggers)
        if route_replan:
            summary["scenario_strategy"] = "fixed-count-d1-replan"
            summary["replan_time_limit"] = replan_time_limit
            summary["route_replan_statuses"] = route_replan_statuses
            summary["risk_calibration_days"] = "all_revealed" if adapter.calibration_days is None else adapter.calibration_days
        elif adapter is not None and adapter.selective_scenarios:
            summary["scenario_strategy"] = "selective_joint_d1_screened" if adapter.risk_d1_screened else "selective_joint"
            summary["risk_calibration_days"] = adapter.calibration_days
            summary["risk_active_shift_decisions"] = sum(row["active"] for row in adapter.risk_log)
        if oracle:
            prefix_cost = Decimal(self.days[0]["total"])
            bounds = [s["lower_bound"] for s in self.stats if s["part"].startswith("计划 ")]
            if bounds and all(bound is not None for bound in bounds):
                # Round down so an inexact floating bound cannot be promoted by reporting to cents.
                bound = prefix_cost + sum(Decimal(str(x)) for x in bounds)
                summary["proved_lower_bound"] = str(bound.quantize(Decimal("0.01"), rounding=ROUND_FLOOR))
            summary["offline_incumbent_cost"] = summary["cost_yuan"]["total"]
            summary["first_day_policy"] = "official_fixed_baseline"
        (directory / "summary.json").write_text(json.dumps(summary, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
        return summary
