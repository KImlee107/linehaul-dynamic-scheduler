"""Pre-flight dataset validator ("Data Health Inspector") for uploaded or edited cases.

Performs row-and-column-level structural, referential, time-window, fleet-streak,
and tariff consistency checks before launching MILP/max-flow optimization.
"""

from __future__ import annotations

from collections import defaultdict
import csv
from decimal import Decimal, InvalidOperation
import json
from pathlib import Path
from typing import Any


REQUIRED_FILES = {
    "01_线路班次.csv": [
        "线路", "班次", "中心", "目的地", "车型", "班期",
        "备货完成分钟", "发车分钟", "最晚卸毕分钟", "直达公里",
        "直达驾驶分钟", "卸货分钟", "常态参考笼量", "预排自有车", "应急外包上限辆",
    ],
    "02_串点候选.csv": [
        "组合", "始发中心", "车型", "依次线路", "各段公里",
        "各段驾驶分钟", "各站卸毕距发车分钟", "计费公里", "回到始发中心距发车分钟",
    ],
    "03_空车调拨.csv": [
        "调出中心", "调入中心", "空驶公里", "空驶分钟", "调拨出发分钟", "最晚调入分钟",
    ],
    "04_实际需求.csv": ["日序", "线路", "班次", "实际笼量"],
    "06_车辆期初.csv": [
        "车辆", "车型", "第1天初中心",
        "日序-5出勤", "日序-4出勤", "日序-3出勤", "日序-2出勤", "日序-1出勤", "日序0出勤",
    ],
    "07_期初锁定班次.csv": ["目标日序", "线路", "班次", "期初已承诺自有车数", "锁定状态"],
    "08_费率参数.csv": ["参数编码", "车型", "数值"],
}

FORECAST_COLUMNS = ["目标日序", "提前天数", "发布日序", "线路", "班次", "预测笼量"]
VALID_CALENDARS = {"每日", "单日序", "双日序"}


def _read_csv(path: Path) -> tuple[list[str], list[dict[str, str]]]:
    with path.open(encoding="utf-8-sig", newline="") as fh:
        reader = csv.DictReader(fh)
        return list(reader.fieldnames or []), list(reader)


def _active_on_day(calendar: str, day: int) -> bool:
    return calendar == "每日" or (calendar == "单日序" and day % 2 == 1) or (calendar == "双日序" and day % 2 == 0)


def validate_case_directory(case_dir: Path, *, error_tier: int = 10) -> dict[str, Any]:
    """Inspect a case directory and return structured green/yellow/red validation results."""
    issues: list[dict[str, Any]] = []

    def add_issue(severity: str, sheet: str, row: int | None, column: str, message: str):
        issues.append({
            "severity": severity,
            "sheet": sheet,
            "row": row,
            "column": column,
            "message": message,
        })

    # 1. Check required files and columns
    tables: dict[str, list[dict[str, str]]] = {}
    for filename, cols in REQUIRED_FILES.items():
        path = case_dir / filename
        sheet = filename.replace(".csv", "")
        if not path.is_file():
            add_issue("error", sheet, None, "-", f"缺少必需数据表：{filename}")
            continue
        header, rows = _read_csv(path)
        missing = [c for c in cols if c not in header]
        if missing:
            add_issue("error", sheet, 1, ", ".join(missing), f"表头缺少必需字段：{', '.join(missing)}")
        else:
            tables[filename] = rows

    # Check forecast file
    forecast_file = case_dir / f"05_预测_{error_tier:02d}%.csv"
    if not forecast_file.is_file():
        forecast_file = case_dir / "05_需求预测.csv"
    if not forecast_file.is_file():
        add_issue("error", "05_需求预测", None, "-", f"缺少预测文件（05_预测_{error_tier:02d}%.csv 或 05_需求预测.csv）")
        forecast_rows: list[dict[str, str]] = []
    else:
        f_header, forecast_rows = _read_csv(forecast_file)
        f_missing = [c for c in FORECAST_COLUMNS if c not in f_header]
        if f_missing:
            add_issue("error", "05_需求预测", 1, ", ".join(f_missing), f"预测表头缺少字段：{', '.join(f_missing)}")

    # Calendar metadata
    days = 30
    start_date = "2026-06-01"
    cal_path = case_dir / "calendar.json"
    if cal_path.is_file():
        try:
            cal = json.loads(cal_path.read_text(encoding="utf-8-sig"))
            days = int(cal.get("days", 30))
            start_date = str(cal.get("start_date", "2026-06-01"))
            if days < 2 or days > 90:
                add_issue("error", "calendar", None, "days", f"排班天数必须在 2 至 90 天之间，当前为 {days}")
        except Exception as exc:
            add_issue("error", "calendar", None, "-", f"calendar.json 解析失败：{exc}")

    # 2. Validate 08_费率参数
    vehicle_kinds: set[str] = set()
    if "08_费率参数.csv" in tables:
        seen_params: set[tuple[str, str]] = set()
        for idx, r in enumerate(tables["08_费率参数.csv"], start=2):
            code, kind, raw_val = r["参数编码"].strip(), r["车型"].strip(), r["数值"].strip()
            try:
                val = Decimal(raw_val)
                if val < 0:
                    add_issue("error", "08_费率参数", idx, "数值", f"费率数值不能为负：{raw_val}")
                if code == "underload_threshold" and not (Decimal("0") < val <= Decimal("1")):
                    add_issue("error", "08_费率参数", idx, "数值", f"低载门槛比例需在 (0, 1] 之间：{raw_val}")
            except InvalidOperation:
                add_issue("error", "08_费率参数", idx, "数值", f"无法解析为数字：{raw_val}")
            seen_params.add((code, kind))
            if code == "capacity":
                vehicle_kinds.add(kind)
        for req_general in ("outsourcing_multiplier", "underload_threshold", "underload_unit_cost", "overflow_unit_cost", "transfer_per_km"):
            if (req_general, "通用") not in seen_params:
                add_issue("error", "08_费率参数", None, "参数编码", f"缺少通用费率参数：{req_general}")
        if not vehicle_kinds:
            add_issue("error", "08_费率参数", None, "车型", "未定义任何车型的容量参数（capacity）")

    # 3. Validate 01_线路班次
    slots: dict[tuple[str, int], dict[str, Any]] = {}
    centers: set[str] = set()
    lines_set: set[str] = set()
    slot_ready_map: dict[int, set[int]] = defaultdict(set)
    if "01_线路班次.csv" in tables:
        for idx, r in enumerate(tables["01_线路班次.csv"], start=2):
            try:
                line = r["线路"].strip()
                slot_id = int(r["班次"])
                center = r["中心"].strip()
                kind = r["车型"].strip()
                cal_pat = r["班期"].strip()
                ready = int(r["备货完成分钟"])
                dep = int(r["发车分钟"])
                ddl = int(r["最晚卸毕分钟"])
                km = int(r["直达公里"])
                drive = int(r["直达驾驶分钟"])
                unload = int(r["卸货分钟"])
                ref = int(r["常态参考笼量"])
                sched = int(r["预排自有车"])
                out_lim = int(r["应急外包上限辆"])
            except ValueError as exc:
                add_issue("error", "01_线路班次", idx, "-", f"整数字段格式错误：{exc}")
                continue
            key = (line, slot_id)
            if key in slots:
                add_issue("error", "01_线路班次", idx, "线路/班次", f"班次重复：{line} 班次 {slot_id}")
            if cal_pat not in VALID_CALENDARS:
                add_issue("error", "01_线路班次", idx, "班期", f"班期仅支持 每日/单日序/双日序，当前：{cal_pat}")
            if vehicle_kinds and kind not in vehicle_kinds:
                add_issue("error", "01_线路班次", idx, "车型", f"车型 {kind} 未在 08_费率参数 表中定义")
            if not (0 <= ready <= dep):
                add_issue("error", "01_线路班次", idx, "发车分钟", f"需满足 0 ≤ 备货({ready}) ≤ 发车({dep})")
            if dep + drive + unload > ddl:
                add_issue("error", "01_线路班次", idx, "最晚卸毕分钟", f"直达卸毕时刻 {dep + drive + unload} 超过最晚卸毕 {ddl}")
            if dep + 2 * drive + unload > 1440:
                add_issue("error", "01_线路班次", idx, "直达驾驶分钟", f"直达返场时刻 {dep + 2 * drive + unload} 超过 24:00 (1440分钟)")
            if km <= 0 or drive <= 0 or ref <= 0 or sched < 0 or out_lim < 0:
                add_issue("error", "01_线路班次", idx, "-", "公里数、驾驶时长与参考笼量须为正数")

            slots[key] = {
                "line": line, "slot": slot_id, "center": center, "kind": kind,
                "calendar": cal_pat, "ready": ready, "departure": dep, "deadline": ddl,
                "drive": drive, "unload": unload, "reference": ref, "scheduled": sched,
            }
            centers.add(center)
            lines_set.add(line)
            slot_ready_map[slot_id].add(ready)

        for sid, rset in slot_ready_map.items():
            if len(rset) > 1:
                add_issue("error", "01_线路班次", None, "备货完成分钟", f"班次 {sid} 存在多个不同的备货完成时刻：{sorted(rset)}")

    # 4. Validate 02_串点候选
    template_count = 0
    if "02_串点候选.csv" in tables and slots:
        slot_ids = sorted({k[1] for k in slots})
        for idx, r in enumerate(tables["02_串点候选.csv"], start=2):
            combo = r["组合"].strip()
            center = r["始发中心"].strip()
            kind = r["车型"].strip()
            seq = [s.strip() for s in r["依次线路"].split("|") if s.strip()]
            try:
                leg_km = [int(x) for x in r["各段公里"].split("|")]
                drive = [int(x) for x in r["各段驾驶分钟"].split("|")]
                offsets = [int(x) for x in r["各站卸毕距发车分钟"].split("|")]
                bill_km = int(r["计费公里"])
                back_off = int(r["回到始发中心距发车分钟"])
            except ValueError:
                add_issue("error", "02_串点候选", idx, "-", f"串点 {combo} 数值字段解析失败")
                continue
            if not (2 <= len(seq) <= 4) or len(set(seq)) != len(seq):
                add_issue("error", "02_串点候选", idx, "依次线路", f"串点 {combo} 需包含 2–4 条不重复线路")
                continue
            if not (len(seq) == len(leg_km) == len(drive) == len(offsets)) or sum(leg_km) != bill_km:
                add_issue("error", "02_串点候选", idx, "计费公里", f"串点 {combo} 各段公里之和与计费公里不一致")
                continue
            missing_lines = [ln for ln in seq if (ln, slot_ids[0]) not in slots]
            if missing_lines:
                add_issue("error", "02_串点候选", idx, "依次线路", f"串点 {combo} 引用了不存在的线路：{', '.join(missing_lines)}")
                continue
            bad_window = False
            for sid in slot_ids:
                members = [slots[(ln, sid)] for ln in seq if (ln, sid) in slots]
                if len(members) != len(seq):
                    bad_window = True
                    continue
                dep = members[0]["departure"]
                elapsed = 0
                for m, seg_d, off in zip(members, drive, offsets):
                    elapsed += seg_d + m["unload"]
                    if elapsed != off or m["center"] != center or m["kind"] != kind or dep + off > m["deadline"]:
                        add_issue("error", "02_串点候选", idx, "各站卸毕距发车分钟", f"串点 {combo} 班次 {sid} 站点 {m['line']} 不满足中心/车型或最晚卸毕时窗")
                        bad_window = True
                        break
                if not bad_window and (back_off != elapsed + members[-1]["drive"] or dep + back_off > 1440):
                    add_issue("error", "02_串点候选", idx, "回到始发中心距发车分钟", f"串点 {combo} 班次 {sid} 返场时刻不一致或超 24:00")
                    bad_window = True
            if not bad_window:
                template_count += 1

    # 5. Validate 04_实际需求 & 05_需求预测 against calendar
    expected_actual_keys = {
        (d, line, sid)
        for d in range(1, days + 1)
        for (line, sid), info in slots.items()
        if _active_on_day(info["calendar"], d)
    }
    total_cages = 0
    if "04_实际需求.csv" in tables and slots:
        seen_act: set[tuple[int, str, int]] = set()
        spike_warnings = 0
        for idx, r in enumerate(tables["04_实际需求.csv"], start=2):
            try:
                d, ln, sid, qty = int(r["日序"]), r["线路"].strip(), int(r["班次"]), int(r["实际笼量"])
            except ValueError:
                add_issue("error", "04_实际需求", idx, "-", "日序/班次/实际笼量须为整数")
                continue
            k = (d, ln, sid)
            if qty < 0:
                add_issue("error", "04_实际需求", idx, "实际笼量", f"实际笼量不能为负：{qty}")
            if k in seen_act:
                add_issue("error", "04_实际需求", idx, "日序/线路/班次", f"重复的实际需求记录：{k}")
            seen_act.add(k)
            total_cages += max(0, qty)
            slot_info = slots.get((ln, sid))
            if slot_info and qty > slot_info["reference"] * 4 and spike_warnings < 5:
                spike_warnings += 1
                add_issue("warning", "04_实际需求", idx, "实际笼量", f"第 {d} 天 {ln} 班次 {sid} 笼量 {qty} 超过参考值 4 倍（{slot_info['reference']}），请确认是否为极端峰值场景")
        missing_act = expected_actual_keys - seen_act
        extra_act = seen_act - expected_actual_keys
        if missing_act:
            sample = sorted(missing_act)[:3]
            add_issue("error", "04_实际需求", None, "日序/线路", f"缺少 {len(missing_act)} 条有效班次的实际需求，例如：{sample}")
        if extra_act:
            sample = sorted(extra_act)[:3]
            add_issue("error", "04_实际需求", None, "日序/线路", f"包含 {len(extra_act)} 条非营业班次或未知线路的需求，例如：{sample}")

    if forecast_rows and slots:
        seen_fc: set[tuple[int, int, str, int]] = set()
        for idx, r in enumerate(forecast_rows, start=2):
            try:
                td = int(r["目标日序"])
                lead = int(r["提前天数"])
                pub = int(r["发布日序"])
                ln = r["线路"].strip()
                sid = int(r["班次"])
                qty = int(r["预测笼量"])
            except ValueError:
                add_issue("error", "05_需求预测", idx, "-", "预测字段须为整数")
                continue
            if lead not in (1, 2) or pub != td - lead or qty < 0:
                add_issue("error", "05_需求预测", idx, "提前天数/发布日序", f"预测时序或数值非法：目标日={td}, 提前={lead}, 发布日={pub}, 笼量={qty}")
            seen_fc.add((td, lead, ln, sid))
        expected_fc = {(d, lead, ln, sid) for (d, ln, sid) in expected_actual_keys for lead in (1, 2)}
        missing_fc = expected_fc - seen_fc
        if missing_fc:
            add_issue("error", "05_需求预测", None, "-", f"缺少 {len(missing_fc)} 条 D-1/D-2 预测记录（需覆盖全部 {days} 天有效班次）")

    # 6. Validate 06_车辆期初
    vehicle_count = 0
    if "06_车辆期初.csv" in tables:
        seen_v: set[str] = set()
        for idx, r in enumerate(tables["06_车辆期初.csv"], start=2):
            vno = r["车辆"].strip()
            kind = r["车型"].strip()
            ctr = r["第1天初中心"].strip()
            if vno in seen_v:
                add_issue("error", "06_车辆期初", idx, "车辆", f"车牌重复：{vno}")
            seen_v.add(vno)
            if vehicle_kinds and kind not in vehicle_kinds:
                add_issue("error", "06_车辆期初", idx, "车型", f"车辆 {vno} 的车型 {kind} 未定义")
            if centers and ctr not in centers:
                add_issue("warning", "06_车辆期初", idx, "第1天初中心", f"车辆 {vno} 所在中心 {ctr} 在线路表中无发车班次")
            for col in ("日序-5出勤", "日序-4出勤", "日序-3出勤", "日序-2出勤", "日序-1出勤", "日序0出勤"):
                if r.get(col, "").strip() not in ("0", "1"):
                    add_issue("error", "06_车辆期初", idx, col, f"历史出勤仅允许 0 或 1，当前为：{r.get(col)}")
        vehicle_count = len(seen_v)

    # 7. Validate 07_期初锁定班次
    if "07_期初锁定班次.csv" in tables and slots:
        seen_locks: set[tuple[int, str, int]] = set()
        for idx, r in enumerate(tables["07_期初锁定班次.csv"], start=2):
            try:
                d, ln, sid, cnt = int(r["目标日序"]), r["线路"].strip(), int(r["班次"]), int(r["期初已承诺自有车数"])
            except ValueError:
                add_issue("error", "07_期初锁定班次", idx, "-", "期初锁定整数字段格式错误")
                continue
            state = r["锁定状态"].strip()
            expected_state = "增减均已锁定" if d == 1 else "仅减车已锁定"
            if d not in (1, 2) or state != expected_state:
                add_issue("error", "07_期初锁定班次", idx, "锁定状态", f"第 {d} 天锁定状态应为「{expected_state}」")
            if (ln, sid) in slots and cnt != slots[(ln, sid)]["scheduled"]:
                add_issue("error", "07_期初锁定班次", idx, "期初已承诺自有车数", f"期初承诺车数 {cnt} 与线路表预排自有车 {slots[(ln, sid)]['scheduled']} 不一致")
            seen_locks.add((d, ln, sid))
        expected_locks = {(d, ln, sid) for (d, ln, sid) in expected_actual_keys if d in (1, 2)}
        if seen_locks != expected_locks:
            add_issue("error", "07_期初锁定班次", None, "-", f"期初锁定班次与第 1–2 天营业班次不完全匹配（缺少 {len(expected_locks - seen_locks)} 条）")

    error_count = sum(1 for item in issues if item["severity"] == "error")
    warning_count = sum(1 for item in issues if item["severity"] == "warning")

    return {
        "ok": error_count == 0,
        "error_count": error_count,
        "warning_count": warning_count,
        "stats": {
            "days": days,
            "start_date": start_date,
            "hubs": len(centers),
            "lines": len(lines_set),
            "shifts": len(expected_actual_keys),
            "total_cages": total_cages,
            "templates": template_count,
            "vehicles": vehicle_count,
        },
        "issues": issues[:80],
    }
