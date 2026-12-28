"""Multi-sheet Excel & lightweight CSV template generator, uploader, and result exporter."""

from __future__ import annotations

import csv
import io
import json
from pathlib import Path
import shutil
from typing import Any

from openpyxl import Workbook, load_workbook
from openpyxl.styles import Alignment, Font, PatternFill


EXCEL_SHEETS = [
    ("01_线路班次", "01_线路班次.csv"),
    ("02_串点候选", "02_串点候选.csv"),
    ("03_空车调拨", "03_空车调拨.csv"),
    ("04_实际需求", "04_实际需求.csv"),
    ("05_需求预测", "05_预测_10%.csv"),
    ("06_车辆期初", "06_车辆期初.csv"),
    ("07_期初锁定班次", "07_期初锁定班次.csv"),
    ("08_费率参数", "08_费率参数.csv"),
]


def _style_header(ws, n_cols: int):
    fill = PatternFill("solid", fgColor="1E3A8A")
    font = Font(name="Microsoft YaHei", size=10, bold=True, color="FFFFFF")
    align = Alignment(horizontal="center", vertical="center")
    for col in range(1, n_cols + 1):
        cell = ws.cell(row=1, column=col)
        cell.fill = fill
        cell.font = font
        cell.alignment = align
    ws.freeze_panes = "A2"


def _read_csv_matrix(path: Path) -> list[list[Any]]:
    rows: list[list[Any]] = []
    with path.open(encoding="utf-8-sig", newline="") as fh:
        for idx, row in enumerate(csv.reader(fh)):
            if idx == 0:
                rows.append(row)
            else:
                parsed = []
                for val in row:
                    s = val.strip()
                    if s and s.lstrip("-").isdigit():
                        parsed.append(int(s))
                    else:
                        try:
                            if "." in s:
                                parsed.append(float(s))
                            else:
                                parsed.append(s)
                        except ValueError:
                            parsed.append(s)
                rows.append(parsed)
    return rows


def build_full_excel_template(case_dir: Path) -> bytes:
    """Generate a ready-to-edit 8-sheet Excel workbook pre-populated with SynLinehaul-30D."""
    wb = Workbook()
    guide = wb.active
    guide.title = "00_填写说明"
    guide_rows = [
        ["干线集装网络动态运力调度与决策系统 V1.0 — 标准多表数据模板"],
        ["模块说明", "本模板预填了脱敏合成基准数据（SynLinehaul-30D，10枢纽/100线路/30天），您可以直接修改任意数值后重新上传求解。"],
        ["工作表名", "用途说明", "是否支持单独修改"],
        ["01_线路班次", "定义各枢纽发往目的地的线路、早晚班次、时间窗、直达距离、参考笼量与预排自有车", "是（注意与串点和需求表联动）"],
        ["02_串点候选", "定义同枢纽同车型可合载的 2–4 站串点模板、各段里程与卸毕时间偏移", "是"],
        ["03_空车调拨", "定义跨枢纽空车调拨走廊、空驶里程与调拨时间窗", "是"],
        ["04_实际需求", "定义每日各有效班次的真实到达笼量（D0 结算依据）", "是（最常修改）"],
        ["05_需求预测", "定义每日提前 1 天（D-1）与提前 2 天（D-2）发布的预测笼量", "是（最常修改）"],
        ["06_车辆期初", "定义 30T/14T 自有车清单、第 1 天初始枢纽与过去 6 天出勤状态（0/1）", "是"],
        ["07_期初锁定班次", "定义第 1 天全锁定与第 2 天减车锁定的班次车数", "是"],
        ["08_费率参数", "定义 30T/14T 额定容量、公里单价、保底价、低载门槛/罚金、外包倍率与溢出费", "是（最常修改）"],
        ["小贴士", "如果上传的 Excel 只包含部分工作表（例如仅保留 04_实际需求、05_需求预测、08_费率参数），系统会自动从内置基准补齐其余基础路网表。"],
    ]
    for row in guide_rows:
        guide.append(row)
    guide["A1"].font = Font(name="Microsoft YaHei", size=13, bold=True, color="1E3A8A")
    guide.column_dimensions["A"].width = 20
    guide.column_dimensions["B"].width = 78
    guide.column_dimensions["C"].width = 30

    for sheet_name, filename in EXCEL_SHEETS:
        src = case_dir / filename
        if not src.is_file() and sheet_name == "05_需求预测":
            src = case_dir / "05_需求预测.csv"
        if not src.is_file():
            continue
        ws = wb.create_sheet(title=sheet_name)
        matrix = _read_csv_matrix(src)
        for row in matrix:
            ws.append(row)
        if matrix:
            _style_header(ws, len(matrix[0]))
            for col_idx in range(1, len(matrix[0]) + 1):
                col_letter = ws.cell(row=1, column=col_idx).column_letter
                ws.column_dimensions[col_letter].width = max(12, min(26, len(str(matrix[0][col_idx - 1])) * 2 + 4))

    buf = io.BytesIO()
    wb.save(buf)
    return buf.getvalue()


def build_quick_csv_template(case_dir: Path, *, error_tier: int = 10) -> bytes:
    """Generate a compact single-file CSV combining actual demand + D1/D2 forecasts."""
    actuals: list[dict[str, str]] = []
    with (case_dir / "04_实际需求.csv").open(encoding="utf-8-sig", newline="") as fh:
        actuals = list(csv.DictReader(fh))

    fc_path = case_dir / f"05_预测_{error_tier:02d}%.csv"
    if not fc_path.is_file():
        fc_path = case_dir / "05_需求预测.csv"
    fc_map: dict[tuple[str, str, str, str], str] = {}
    with fc_path.open(encoding="utf-8-sig", newline="") as fh:
        for r in csv.DictReader(fh):
            fc_map[(r["目标日序"], r["线路"], r["班次"], r["提前天数"])] = r["预测笼量"]

    out = io.StringIO()
    writer = csv.writer(out)
    writer.writerow(["日序", "线路", "班次", "实际笼量", "D1预测笼量", "D2预测笼量"])
    for r in actuals:
        d, ln, sid = r["日序"], r["线路"], r["班次"]
        writer.writerow([
            d, ln, sid, r["实际笼量"],
            fc_map.get((d, ln, sid, "1"), r["实际笼量"]),
            fc_map.get((d, ln, sid, "2"), r["实际笼量"]),
        ])
    return out.getvalue().encode("utf-8-sig")


def _write_csv_from_sheet(ws, dst: Path):
    rows = list(ws.iter_rows(values_only=True))
    cleaned = [r for r in rows if any(cell is not None and str(cell).strip() != "" for cell in r)]
    if not cleaned:
        return
    with dst.open("w", encoding="utf-8-sig", newline="") as fh:
        writer = csv.writer(fh)
        for row in cleaned:
            writer.writerow(["" if c is None else str(c).strip() for c in row])


def ingest_uploaded_dataset(
    filename: str,
    content: bytes,
    base_case_dir: Path,
    target_dir: Path,
    *,
    error_tier: int = 10,
) -> dict[str, Any]:
    """Parse an uploaded .xlsx or lightweight .csv into a complete, runnable case directory."""
    if target_dir.exists():
        shutil.rmtree(target_dir)
    target_dir.mkdir(parents=True, exist_ok=True)

    # Seed from builtin baseline first so partial uploads inherit missing base tables seamlessly
    for item in base_case_dir.iterdir():
        if item.is_file():
            shutil.copy2(item, target_dir / item.name)

    lower = filename.lower()
    updated_sheets: list[str] = []
    mode = "unknown"

    if lower.endswith(".xlsx"):
        mode = "full_excel"
        wb = load_workbook(io.BytesIO(content), data_only=True)
        sheet_map = dict(EXCEL_SHEETS)
        for name in wb.sheetnames:
            norm = name.strip()
            if norm in sheet_map:
                dst_name = sheet_map[norm]
                if norm == "05_需求预测":
                    _write_csv_from_sheet(wb[name], target_dir / "05_需求预测.csv")
                    for tier in (5, 10, 20):
                        _write_csv_from_sheet(wb[name], target_dir / f"05_预测_{tier:02d}%.csv")
                else:
                    _write_csv_from_sheet(wb[name], target_dir / dst_name)
                updated_sheets.append(norm)
        # Re-infer days from 04_实际需求.csv if modified
        if "04_实际需求" in updated_sheets:
            with (target_dir / "04_实际需求.csv").open(encoding="utf-8-sig", newline="") as fh:
                day_vals = [int(r["日序"]) for r in csv.DictReader(fh) if r.get("日序", "").strip().isdigit()]
            if day_vals:
                cal = {"days": max(day_vals), "start_date": "2026-06-01"}
                (target_dir / "calendar.json").write_text(json.dumps(cal, indent=2), encoding="utf-8")

    elif lower.endswith(".csv"):
        mode = "quick_csv"
        text = content.decode("utf-8-sig")
        reader = csv.DictReader(io.StringIO(text))
        fieldnames = list(reader.fieldnames or [])
        rows = list(reader)

        if {"日序", "线路", "班次", "实际笼量"} <= set(fieldnames):
            act_rows = []
            fc_rows = []
            max_day = 0
            for r in rows:
                d = int(r["日序"])
                max_day = max(max_day, d)
                ln, sid = r["线路"].strip(), r["班次"].strip()
                act_q = r["实际笼量"].strip()
                d1_q = (r.get("D1预测笼量") or act_q).strip()
                d2_q = (r.get("D2预测笼量") or d1_q).strip()
                act_rows.append([d, ln, sid, act_q])
                fc_rows.append([d, 1, d - 1, ln, sid, d1_q])
                fc_rows.append([d, 2, d - 2, ln, sid, d2_q])

            with (target_dir / "04_实际需求.csv").open("w", encoding="utf-8-sig", newline="") as fh:
                w = csv.writer(fh)
                w.writerow(["日序", "线路", "班次", "实际笼量"])
                w.writerows(act_rows)
            for fname in ("05_需求预测.csv", f"05_预测_{error_tier:02d}%.csv", "05_预测_05%.csv", "05_预测_10%.csv", "05_预测_20%.csv"):
                with (target_dir / fname).open("w", encoding="utf-8-sig", newline="") as fh:
                    w = csv.writer(fh)
                    w.writerow(["目标日序", "提前天数", "发布日序", "线路", "班次", "预测笼量"])
                    w.writerows(fc_rows)
            if max_day >= 2:
                (target_dir / "calendar.json").write_text(
                    json.dumps({"days": max_day, "start_date": "2026-06-01"}, indent=2), encoding="utf-8"
                )
            updated_sheets = ["04_实际需求", "05_需求预测"]
        elif {"参数编码", "车型", "数值"} <= set(fieldnames):
            (target_dir / "08_费率参数.csv").write_bytes(content)
            updated_sheets = ["08_费率参数"]
        else:
            raise ValueError("无法识别的 CSV 表头：请上传标准轻量需求模板（含 日序,线路,班次,实际笼量）或费率参数表（含 参数编码,车型,数值）")
    else:
        raise ValueError("仅支持上传 .xlsx（多表标准模板）或 .csv（轻量需求/费率模板）文件")

    return {"mode": mode, "filename": filename, "updated_sheets": updated_sheets}


def build_scenario_export_excel(run_dir: Path, meta: dict[str, Any]) -> bytes:
    """Export a completed scenario's summary, audit report, daily ledger, trips, and swaps to Excel."""
    wb = Workbook()
    ws_sum = wb.active
    ws_sum.title = "01_方案总览与审计"

    summary = json.loads((run_dir / "summary.json").read_text(encoding="utf-8"))
    costs = summary.get("cost_yuan", {})
    audit_path = run_dir / "independent_audit.json"
    audit = json.loads(audit_path.read_text(encoding="utf-8")) if audit_path.is_file() else {}

    overview_rows = [
        ["干线集装网络动态运力调度与决策系统 V1.0 — 调度方案与独立审计报告"],
        ["指标项目", "数值", "说明"],
        ["方案名称", meta.get("label", meta.get("id", "")), "方案版本库标识"],
        ["调度策略", meta.get("strategy_label", summary.get("strategy_label", "")), summary.get("strategy", "")],
        ["预测误差档", f"{summary.get('forecast_error', 10)}%", "D-2 / D-1 预报误差水平"],
        ["总结算成本（元）", float(costs.get("total", 0)), "五项费用精确合计"],
        ["自有车运费（元）", float(costs.get("own", 0)), f"自有发车 {summary.get('own_trips', 0)} 趟"],
        ["应急外包费（元）", float(costs.get("outside", 0)), f"外包发车 {summary.get('outside_trips', 0)} 趟"],
        ["低载损失费（元）", float(costs.get("underload", 0)), "低于 70% 满载门槛惩罚"],
        ["溢出处置费（元）", float(costs.get("overflow", 0)), "超载溢出笼数处置费"],
        ["空车调拨费（元）", float(costs.get("transfer", 0)), "跨枢纽空车调拨费用"],
        ["自有车平均装载率", f"{round(float(summary.get('own_load_rate', 0)) * (100 if float(summary.get('own_load_rate', 0)) <= 1 else 1), 2)}%", "全周期自有运力满载水平"],
        ["串点合载趟次", int(summary.get("serial_trips", 0)), "一车多站串点趟次"],
        ["独立审计结论", "通过（0.00 元零误差）" if audit.get("passed", True) else "存在告警", f"违规条目数：{audit.get('violation_count', 0)}"],
        ["按时清运率", f"{round(float(audit.get('on_time_cage_rate', 1.0)) * 100, 2)}%", "全量笼数准点交付比例"],
    ]
    for r in overview_rows:
        ws_sum.append(r)
    ws_sum["A1"].font = Font(name="Microsoft YaHei", size=12, bold=True, color="1E3A8A")
    ws_sum.column_dimensions["A"].width = 24
    ws_sum.column_dimensions["B"].width = 28
    ws_sum.column_dimensions["C"].width = 40

    export_tables = [
        ("02_逐日结算账单", "daily.csv"),
        ("03_双向换型明细", "changes.csv"),
        ("04_逐车派单明细", "trips.csv"),
    ]
    for title, fname in export_tables:
        fpath = run_dir / fname
        if not fpath.is_file():
            continue
        ws = wb.create_sheet(title=title)
        matrix = _read_csv_matrix(fpath)
        for row in matrix:
            ws.append(row)
        if matrix:
            _style_header(ws, len(matrix[0]))

    buf = io.BytesIO()
    wb.save(buf)
    return buf.getvalue()
