"""Export compact, fully desensitized static demo JSON for GitHub Pages deployment.

Reads exclusively from backend/storage/builtin_syn30d and writes static payloads
into frontend/public/demo-data/ so the frontend works seamlessly without a backend.
"""

from __future__ import annotations

import json
from pathlib import Path
import shutil
import sys

APP_ROOT = Path(__file__).resolve().parents[1]
BACKEND_DIR = APP_ROOT / "backend"
OUT_DIR = APP_ROOT / "frontend" / "public" / "demo-data"

if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from services.scenario_store import ScenarioStore


FULL_TOPO_SCENARIOS = [
    "builtin-mixed-cost-10",
    "builtin-mixed-prot-10",
    "builtin-fixed-10",
]
PARTIAL_TOPO_SCENARIOS = [
    "builtin-native-consol-10",
    "builtin-direct-dyn-10",
]
PARTIAL_DAYS = [1, 4, 9, 10, 14, 18, 24, 30]
FLEET_SCENARIOS = FULL_TOPO_SCENARIOS + PARTIAL_TOPO_SCENARIOS


def write_json(path: Path, data: object) -> int:
    path.parent.mkdir(parents=True, exist_ok=True)
    text = json.dumps(data, ensure_ascii=False, separators=(",", ":"))
    path.write_text(text, encoding="utf-8")
    return len(text.encode("utf-8"))


def compact_trip(t: dict) -> list:
    return [
        t["id"],
        t["day"],
        t["slot"],
        t["hub"],
        t["vehicle"],
        t["route"],
        t["stops"],
        t["service"],
        t["vehicle_type"],
        t["nominal_type"],
        t["cages"],
        t["capacity"],
        t["load_rate"],
        t["trip_cost"],
        t["underload_cost"],
        t["overflow_cost"],
        t["category"],
        t["swap_dir"],
    ]


def export_topo_bundle(store: ScenarioStore, scenario_id: str, days: list[int]) -> int:
    base_topo = store.get_scenario_day_topology(scenario_id, day=9, slot=None)
    # Strip actual_cages from static stop template; stored compactly per day/slot
    static_stops = [
        {k: v for k, v in s.items() if k != "actual_cages"}
        for s in base_topo["stops"]
    ]
    bundle = {
        "scenario_id": scenario_id,
        "scenario_label": base_topo["scenario_label"],
        "hubs": base_topo["hubs"],
        "stops": static_stops,
        "physics": base_topo.get("physics"),
        "available_days": days,
        "days": {},
    }
    for day in days:
        day_all = store.get_scenario_day_topology(scenario_id, day=day, slot=None)
        day_am = store.get_scenario_day_topology(scenario_id, day=day, slot=1)
        day_pm = store.get_scenario_day_topology(scenario_id, day=day, slot=2)
        bundle["days"][str(day)] = {
            "cages_am": {s["id"]: s.get("actual_cages", 0) for s in day_am["stops"]},
            "cages_pm": {s["id"]: s.get("actual_cages", 0) for s in day_pm["stops"]},
            "trips": [compact_trip(t) for t in day_all["trips"]],
        }
    return write_json(OUT_DIR / "topo_bundle" / f"{scenario_id}.json", bundle)


def main() -> None:
    if OUT_DIR.exists():
        shutil.rmtree(OUT_DIR)
    OUT_DIR.mkdir(parents=True, exist_ok=True)

    store = ScenarioStore(BACKEND_DIR / "storage")
    total_bytes = 0

    dash = store.get_dashboard_payload()
    total_bytes += write_json(OUT_DIR / "dashboard.json", dash)

    ana = store.get_analytics_payload()
    total_bytes += write_json(OUT_DIR / "analytics.json", ana)

    for sc in dash["scenarios"]:
        if not sc.get("builtin"):
            continue
        sid = sc["id"]
        daily = store.get_scenario_daily(sid)
        total_bytes += write_json(OUT_DIR / "daily" / f"{sid}.json", daily)

    for sid in FLEET_SCENARIOS:
        fleet = store.get_scenario_fleet(sid)
        total_bytes += write_json(OUT_DIR / "fleet" / f"{sid}.json", fleet)

    all_30 = list(range(1, 31))
    for sid in FULL_TOPO_SCENARIOS:
        sz = export_topo_bundle(store, sid, all_30)
        total_bytes += sz
        print(f"  topo_bundle/{sid}.json: {sz / 1024:.1f} KB (30 days)")

    for sid in PARTIAL_TOPO_SCENARIOS:
        sz = export_topo_bundle(store, sid, PARTIAL_DAYS)
        total_bytes += sz
        print(f"  topo_bundle/{sid}.json: {sz / 1024:.1f} KB ({len(PARTIAL_DAYS)} key days)")

    print(f"EXPORTED STATIC DEMO DATA -> {OUT_DIR.relative_to(APP_ROOT).as_posix()}")
    print(f"TOTAL SIZE: {total_bytes / (1024 * 1024):.2f} MB")


if __name__ == "__main__":
    main()
