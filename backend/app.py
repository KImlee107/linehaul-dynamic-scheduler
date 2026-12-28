"""FastAPI backend server for 干线集装网络动态运力调度与决策系统 V1.0."""

from __future__ import annotations

import json
from pathlib import Path
import sys
from typing import Any
from urllib.parse import quote

from fastapi import FastAPI, File, HTTPException, Query, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, Response, StreamingResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

BACKEND_DIR = Path(__file__).resolve().parent
APP_ROOT = BACKEND_DIR.parent
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from services.scenario_store import ScenarioStore
from services.template_io import (
    build_full_excel_template,
    build_quick_csv_template,
    build_scenario_export_excel,
    ingest_uploaded_dataset,
)
from services.validator import validate_case_directory


store = ScenarioStore(BACKEND_DIR / "storage")

app = FastAPI(
    title="干线集装网络动态运力调度与决策系统 V1.0",
    version="1.0.0",
    description="基于延迟承诺、双向混合车型替换与精确网络流追索的干线运力智能调度后端服务",
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


class DraftEditPayload(BaseModel):
    tariff_updates: list[dict[str, Any]] | None = None
    demand_updates: list[dict[str, Any]] | None = None
    quick_shock: dict[str, Any] | None = None
    error_tier: int = Field(default=10, ge=5, le=20)


class GenerateDraftRequest(BaseModel):
    hubs: int = Field(default=3, ge=1, le=10)
    lines_per_hub: int = Field(default=8, ge=4, le=12)
    days: int = Field(default=7, ge=5, le=30)
    distance_profile: str = Field(default="standard")
    alt_day_ratio: float = Field(default=0.2, ge=0.0, le=0.4)
    large_line_ratio: float = Field(default=0.7, ge=0.35, le=0.85)
    fleet_preset: str = Field(default="standard_30_14")
    large_name: str = Field(default="30T 干线重卡", max_length=20)
    small_name: str = Field(default="14T 灵活中卡", max_length=20)
    large_cap: int = Field(default=120, ge=60, le=240)
    small_cap: int = Field(default=60, ge=30, le=180)
    large_payload_tons: float = Field(default=18.0, ge=4.0, le=45.0)
    small_payload_tons: float = Field(default=8.0, ge=2.0, le=25.0)
    cage_weight_kg: float = Field(default=48.6, ge=15.0, le=200.0)
    avg_speed_kmh: float = Field(default=66.0, ge=40.0, le=100.0)
    large_speed_kmh: float = Field(default=65.0, ge=35.0, le=110.0)
    small_speed_kmh: float = Field(default=80.0, ge=40.0, le=120.0)
    day_dep_min: int = Field(default=360, ge=0, le=720)
    night_dep_min: int = Field(default=1080, ge=720, le=1320)
    day_congestion: float = Field(default=1.0, ge=0.45, le=1.15)
    night_congestion: float = Field(default=0.85, ge=0.45, le=1.15)
    day_sla_min: int = Field(default=570, ge=60, le=1440)
    night_sla_min: int = Field(default=1290, ge=780, le=1680)
    return_curfew_min: int = Field(default=1440, ge=1200, le=1680)
    late_penalty_per_min: float = Field(default=15.0, ge=0.0, le=200.0)
    unload_min: int = Field(default=18, ge=8, le=45)
    large_fuel_l100km: float = Field(default=32.0, ge=15.0, le=55.0)
    small_fuel_l100km: float = Field(default=19.0, ge=10.0, le=35.0)
    large_rate: float = Field(default=6.0, ge=1.0, le=30.0)
    large_min: float = Field(default=1200.0, ge=100.0, le=5000.0)
    small_rate: float = Field(default=5.0, ge=1.0, le=30.0)
    small_min: float = Field(default=480.0, ge=80.0, le=3000.0)
    large_fleet_per_hub: int = Field(default=18, ge=4, le=40)
    small_fleet_per_hub: int = Field(default=10, ge=4, le=30)
    demand_multiplier: float = Field(default=1.0, ge=0.5, le=2.0)
    scenario_regime: str = Field(default="promo")
    promo_multiplier: float = Field(default=2.2, ge=1.3, le=3.0)
    error_tier: int = Field(default=10)
    underload_threshold: float = Field(default=0.7, ge=0.5, le=0.85)
    underload_unit_cost: float = Field(default=9.0, ge=0.0, le=50.0)
    outsourcing_multiplier: float = Field(default=1.5, ge=1.1, le=3.0)
    outside_limit: int = Field(default=4, ge=2, le=6)
    overflow_unit_cost: float = Field(default=12.0, ge=0.0, le=50.0)
    transfer_per_km: float = Field(default=3.2, ge=0.5, le=20.0)
    seed: int = Field(default=20260701)
    custom_network: dict[str, Any] | None = None


class GenerateAndSolveRequest(GenerateDraftRequest):
    label: str = Field(default="", max_length=60)
    strategy: str = Field(default="mixed_cost")
    allow_consol: bool = Field(default=True)
    allow_mixed_swap: bool = Field(default=True)
    max_extra: int | None = Field(default=None, ge=0, le=120)


class SolveRequest(BaseModel):
    draft_id: str | None = None
    label: str = Field(default="", max_length=60)
    strategy: str = Field(default="mixed_cost")
    error_tier: int = Field(default=10)
    max_extra: int | None = Field(default=None, ge=0, le=120)


@app.get("/api/health")
def health():
    return {
        "status": "ok",
        "system": "干线集装网络动态运力调度与决策系统",
        "version": "V1.0",
        "scenarios_count": len(store.list_scenarios()),
    }


@app.get("/api/dashboard")
def get_dashboard():
    return store.get_dashboard_payload()


@app.get("/api/analytics")
def get_analytics():
    return store.get_analytics_payload()


@app.get("/api/scenarios")
def list_scenarios():
    return {"scenarios": store.list_scenarios()}


@app.get("/api/scenarios/{scenario_id}/daily")
def get_scenario_daily(scenario_id: str):
    try:
        return store.get_scenario_daily(scenario_id)
    except KeyError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc


@app.get("/api/scenarios/{scenario_id}/topology")
def get_scenario_topology(
    scenario_id: str,
    day: int = Query(default=9, ge=1, le=90),
    slot: int | None = Query(default=None, ge=1, le=2),
    paired_baseline: bool = Query(default=False),
):
    try:
        return store.get_scenario_day_topology(
            scenario_id, day=day, slot=slot, use_paired_baseline=paired_baseline
        )
    except KeyError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc


@app.get("/api/scenarios/{scenario_id}/fleet")
def get_scenario_fleet(
    scenario_id: str,
    hub: str | None = Query(default=None),
):
    try:
        return store.get_scenario_fleet(scenario_id, hub_filter=hub)
    except KeyError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc


@app.delete("/api/scenarios/{scenario_id}")
def delete_scenario(scenario_id: str):
    try:
        store.delete_scenario(scenario_id)
        return {"deleted": scenario_id}
    except KeyError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.get("/api/scenarios/{scenario_id}/export")
def export_scenario_excel(scenario_id: str):
    try:
        meta, run_dir, _ = store.resolve_scenario_paths(scenario_id)
        data = build_scenario_export_excel(run_dir, meta)
        fname = quote(f"调度方案报表_{meta.get('label', scenario_id)}.xlsx")
        return Response(
            content=data,
            media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
            headers={"Content-Disposition": f"attachment; filename*=UTF-8''{fname}"},
        )
    except KeyError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc


# ------------------------------------------------------------------
# Data Studio: Templates, Upload + Validator, Inline Editing
# ------------------------------------------------------------------
@app.get("/api/templates/full-excel")
def download_full_excel_template():
    data = build_full_excel_template(store.builtin_case_dir)
    fname = quote("干线调度标准数据模板_全量8表_SynLinehaul30D.xlsx")
    return Response(
        content=data,
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        headers={"Content-Disposition": f"attachment; filename*=UTF-8''{fname}"},
    )


@app.get("/api/templates/quick-csv")
def download_quick_csv_template(error_tier: int = Query(default=10)):
    data = build_quick_csv_template(store.builtin_case_dir, error_tier=error_tier)
    fname = quote(f"干线调度轻量需求预测模板_{error_tier}pct.csv")
    return Response(
        content=data,
        media_type="text/csv; charset=utf-8",
        headers={"Content-Disposition": f"attachment; filename*=UTF-8''{fname}"},
    )


@app.get("/api/drafts/current")
def get_or_create_draft(
    draft_id: str | None = Query(default=None),
    day: int | None = Query(default=9),
    hub: str | None = Query(default=None),
    error_tier: int = Query(default=10),
):
    return store.get_draft_tables(draft_id, day_filter=day, hub_filter=hub, error_tier=error_tier)


@app.post("/api/drafts/upload")
async def upload_dataset(
    file: UploadFile = File(...),
    error_tier: int = Query(default=10),
):
    content = await file.read()
    if len(content) > 25 * 1024 * 1024:
        raise HTTPException(status_code=400, detail="上传文件过大（上限 25 MB）")
    draft_id, draft_dir = store.ensure_draft(None)
    try:
        ingest_info = ingest_uploaded_dataset(
            file.filename or "upload.xlsx",
            content,
            store.builtin_case_dir,
            draft_dir,
            error_tier=error_tier,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"文件解析失败：{exc}") from exc

    payload = store.get_draft_tables(draft_id, day_filter=9, error_tier=error_tier)
    payload["upload_info"] = ingest_info
    return payload


@app.post("/api/drafts/{draft_id}/edit")
def edit_draft_tables(draft_id: str, body: DraftEditPayload):
    return store.apply_draft_edits(
        draft_id,
        tariff_updates=body.tariff_updates,
        demand_updates=body.demand_updates,
        quick_shock=body.quick_shock,
        error_tier=body.error_tier,
    )


@app.post("/api/drafts/{draft_id}/validate")
def revalidate_draft(draft_id: str, error_tier: int = Query(default=10)):
    _, ddir = store.ensure_draft(draft_id)
    return validate_case_directory(ddir, error_tier=error_tier)


# ------------------------------------------------------------------
# Async Solver Jobs + Live SSE Stream
# ------------------------------------------------------------------
@app.get("/api/jobs")
def list_jobs():
    return {"jobs": store.list_jobs()}


@app.post("/api/drafts/generate")
def generate_parametric_draft(req: GenerateDraftRequest):
    try:
        return store.generate_draft_from_config(req.model_dump())
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"生成自定义场景失败：{exc}") from exc


@app.post("/api/jobs/generate-and-solve")
def generate_and_solve(req: GenerateAndSolveRequest):
    try:
        draft_payload = store.generate_draft_from_config(req.model_dump())
        eff_strategy = req.strategy
        if not req.allow_consol:
            eff_strategy = "direct_dyn"
        elif not req.allow_mixed_swap and eff_strategy in ("mixed_cost", "mixed_prot"):
            eff_strategy = "native_consol"
        if req.label.strip():
            label = req.label.strip()
        elif req.custom_network and isinstance(req.custom_network, dict):
            cn_hubs = req.custom_network.get("hubs") or []
            cn_stops = req.custom_network.get("stops") or []
            label = f"{len(cn_hubs)}中心·{len(cn_stops)}站·{req.days}天自建路网"
        else:
            label = f"{req.hubs}枢纽·{req.lines_per_hub}站·{req.days}天自定义"
        return store.submit_solve_job(
            draft_id=draft_payload["draft_id"],
            label=label,
            strategy=eff_strategy,
            error_tier=req.error_tier,
            max_extra=req.max_extra,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.post("/api/jobs/solve")
def start_solve_job(req: SolveRequest):
    try:
        return store.submit_solve_job(
            draft_id=req.draft_id,
            label=req.label,
            strategy=req.strategy,
            error_tier=req.error_tier,
            max_extra=req.max_extra,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.get("/api/jobs/{job_id}")
def get_job_status(job_id: str):
    try:
        return store.get_job(job_id)
    except KeyError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc


@app.post("/api/jobs/{job_id}/cancel")
def cancel_job(job_id: str):
    try:
        return store.cancel_job(job_id)
    except KeyError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc


@app.get("/api/jobs/{job_id}/stream")
def stream_job_progress(job_id: str):
    try:
        initial = store.get_job(job_id)
    except KeyError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc

    def event_gen():
        cond = store.subscribe_job(job_id)
        try:
            yield f"data: {json.dumps(initial, ensure_ascii=False)}\n\n"
            last_state = initial
            while last_state["status"] in ("queued", "running"):
                with cond:
                    cond.wait(timeout=1.0)
                cur = store.get_job(job_id)
                yield f"data: {json.dumps(cur, ensure_ascii=False)}\n\n"
                last_state = cur
        finally:
            store.unsubscribe_job(job_id, cond)

    return StreamingResponse(event_gen(), media_type="text/event-stream")


# ------------------------------------------------------------------
# Serve compiled frontend SPA when built into frontend/dist
# ------------------------------------------------------------------
FRONTEND_DIST = APP_ROOT / "frontend" / "dist"
if (FRONTEND_DIST / "assets").is_dir():
    app.mount("/assets", StaticFiles(directory=str(FRONTEND_DIST / "assets")), name="assets")


@app.get("/{full_path:path}")
def serve_spa(full_path: str):
    if full_path.startswith("api/"):
        raise HTTPException(status_code=404, detail="API endpoint not found")
    index_file = FRONTEND_DIST / "index.html"
    if index_file.is_file():
        return FileResponse(index_file)
    return {
        "message": "干线集装网络动态运力调度与决策系统 V1.0 后端已就绪（前端开发模式下请访问 Vite 端口）",
        "docs": "/docs",
    }


if __name__ == "__main__":
    import uvicorn
    uvicorn.run("app:app", host="127.0.0.1", port=8080, reload=False)
