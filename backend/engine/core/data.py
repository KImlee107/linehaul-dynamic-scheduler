"""Read the official case, keeping planning inputs separate from actual demand."""

from collections.abc import Iterable
from csv import DictReader
from dataclasses import dataclass, field, replace
from datetime import date
from decimal import Decimal
from pathlib import Path


Key = tuple[str, int]
TransferKey = tuple[str, str]
DayKey = tuple[int, str, int]
START_DATE = date(2026, 11, 2)
DAYS = 30
DECISION_MINUTE = 1080


def require(condition, message):
    if not condition:
        raise ValueError(message)


def read_rows(path: Path):
    with path.open(encoding="utf-8-sig", newline="") as handle:
        return list(DictReader(handle))


@dataclass(frozen=True)
class Slot:
    line: str
    slot: int
    center: str
    destination: str
    kind: str
    calendar: str
    ready: int
    departure: int
    deadline: int
    kilometers: int
    drive: int
    unload: int
    reference: int
    scheduled: int
    outside_limit: int

    @property
    def key(self) -> Key:
        return self.line, self.slot

    def runs_on(self, day: int) -> bool:
        return self.calendar in ("每日", "单日序" if day % 2 else "双日序")


@dataclass(frozen=True)
class Route:
    name: str
    slot: int
    center: str
    kind: str
    stops: tuple[Key, ...]
    kilometers: int
    leg_km: tuple[int, ...]
    departure: int
    finish: tuple[int, ...]
    return_at: int
    extra_delay: int

    @property
    def key(self) -> Key:
        return self.name, self.slot

    @property
    def serial(self) -> bool:
        return len(self.stops) > 1


@dataclass(frozen=True)
class Transfer:
    origin: str
    destination: str
    kilometers: int
    departure: int
    arrival: int
    deadline: int

    @property
    def key(self) -> TransferKey:
        return self.origin, self.destination


@dataclass(frozen=True)
class Vehicle:
    number: str
    kind: str
    center: str
    streak: int


@dataclass(frozen=True)
class Prices:
    capacity: dict[str, int]
    rate: dict[str, Decimal]
    minimum: dict[str, Decimal]
    outside_multiple: Decimal
    load_threshold: Decimal
    underload_per_cage: Decimal
    overflow_per_cage: Decimal
    transfer_per_km: Decimal

    def trip(self, route: Route) -> Decimal:
        return max(self.minimum[route.kind], self.rate[route.kind] * route.kilometers)

    def threshold(self, kind: str) -> Decimal:
        return self.load_threshold * self.capacity[kind]


@dataclass(eq=False)
class Case:
    directory: Path
    slots: dict[Key, Slot]
    routes: dict[Key, Route]
    transfers: dict[TransferKey, Transfer]
    vehicles: dict[str, Vehicle]
    prices: Prices
    initial_locks: dict[DayKey, int]
    days: int = DAYS
    start_date: date = START_DATE

    # Only daily, odd and even calendars exist. Keep these lookups with the
    # instance so completed replays can release their routes and fleet.
    _active: dict[int, tuple[Key, ...]] = field(default_factory=dict, init=False, repr=False)
    _eligible: dict[tuple[int, bool, int | None], tuple[Route, ...]] = field(
        default_factory=dict, init=False, repr=False
    )

    def active(self, day: int) -> tuple[Key, ...]:
        parity = day % 2
        if parity not in self._active:
            self._active[parity] = tuple(key for key, slot in sorted(self.slots.items()) if slot.runs_on(day))
        return self._active[parity]

    def eligible(self, day: int, serial: bool, delay_limit: int | None = None) -> tuple[Route, ...]:
        key = day % 2, serial, delay_limit
        if key not in self._eligible:
            active = set(self.active(day))
            self._eligible[key] = tuple(
                route
                for _, route in sorted(self.routes.items())
                if (serial or not route.serial)
                and (delay_limit is None or route.extra_delay <= delay_limit)
                and active.issuperset(route.stops)
            )
        return self._eligible[key]

    def restrict_routes(self, *, direct_only=False, max_extra=None):
        """Return a new topology before any D-2 decision. Direct runs stay available."""
        require(type(direct_only) is bool and (max_extra is None or
                (not direct_only and type(max_extra) is int and max_extra >= 0)),
                "choose either direct only or a nonnegative whole-minute cap")
        if not direct_only and max_extra is None:
            return self
        return replace(self, routes={
            key: r for key, r in self.routes.items()
            if not r.serial or (not direct_only and r.extra_delay <= max_extra)
        })


def locate_case(root: Path) -> Path:
    if (root / "01_线路班次.csv").is_file():
        return root
    rolling = Path("30天滚动算例")
    package = Path("standard_cases") / rolling
    candidates = (root / rolling, root / package, *root.glob(f"*/{package.as_posix()}"))
    matches = sorted(path for path in candidates if (path / "01_线路班次.csv").is_file())
    require(len(matches) == 1, f"无法唯一定位 30 天算例，请指定 --case：{root}")
    return matches[0]


def parse_prices(path: Path) -> Prices:
    values = {(r["参数编码"], r["车型"]): Decimal(r["数值"]) for r in read_rows(path)}
    kinds = sorted(kind for code, kind in values if code == "capacity")

    def general(code):
        return values[code, "通用"]

    return Prices(
        {k: int(values["capacity", k]) for k in kinds},
        {k: values["rate_per_km", k] for k in kinds},
        {k: values["min_trip_cost", k] for k in kinds},
        general("outsourcing_multiplier"), general("underload_threshold"),
        general("underload_unit_cost"), general("overflow_unit_cost"), general("transfer_per_km"),
    )


def parse_slots(directory: Path) -> dict[Key, Slot]:
    slots = {}
    for row in read_rows(directory / "01_线路班次.csv"):
        slot = Slot(
            row["线路"], int(row["班次"]), row["中心"], row["目的地"], row["车型"], row["班期"],
            int(row["备货完成分钟"]), int(row["发车分钟"]), int(row["最晚卸毕分钟"]),
            int(row["直达公里"]), int(row["直达驾驶分钟"]), int(row["卸货分钟"]),
            int(row["常态参考笼量"]), int(row["预排自有车"]), int(row["应急外包上限辆"]),
        )
        require(slot.key not in slots, f"班次重复：{slot.key}")
        require(slot.calendar in {"每日", "单日序", "双日序"}, f"班期无效：{slot.key}")
        require(
            0 <= slot.ready <= slot.departure
            and slot.departure + slot.drive + slot.unload <= slot.deadline
            and slot.departure + 2 * slot.drive + slot.unload <= 1440,
            f"直达时窗不可行：{slot.key}",
        )
        slots[slot.key] = slot
    for number in {slot.slot for slot in slots.values()}:
        ready = {slot.ready for slot in slots.values() if slot.slot == number}
        require(len(ready) == 1, f"同一时窗需要统一的实绩揭示时刻：{number}")
    return slots


def parse_routes(directory: Path, slots: dict[Key, Slot]) -> dict[Key, Route]:
    routes = {}
    for key, slot in slots.items():
        finish = slot.departure + slot.drive + slot.unload
        routes[key] = Route(
            slot.line, slot.slot, slot.center, slot.kind, (key,), slot.kilometers,
            (slot.kilometers,), slot.departure, (finish,), finish + slot.drive, 0,
        )
    for row in read_rows(directory / "02_串点候选.csv"):
        lines = row["依次线路"].split("|")
        leg_km = tuple(map(int, row["各段公里"].split("|")))
        drive = tuple(map(int, row["各段驾驶分钟"].split("|")))
        offsets = tuple(map(int, row["各站卸毕距发车分钟"].split("|")))
        distance = int(row["计费公里"])
        back_offset = int(row["回到始发中心距发车分钟"])
        require(
            2 <= len(lines) <= 4 and len(set(lines)) == len(lines) == len(leg_km) == len(drive) == len(offsets)
            and sum(leg_km) == distance and min(leg_km + drive) > 0,
            f"串点数据不一致：{row['组合']}",
        )
        for number in sorted({slot.slot for slot in slots.values()}):
            keys = tuple((line, number) for line in lines)
            members = [slots[key] for key in keys]
            departure = members[0].departure
            elapsed = 0
            for member, segment, offset in zip(members, drive, offsets):
                elapsed += segment + member.unload
                require(
                    elapsed == offset and member.center == row["始发中心"] and member.kind == row["车型"]
                    and member.ready <= departure == member.departure
                    and departure + offset <= member.deadline,
                    f"串点时窗不一致：{row['组合']} / {member.key}",
                )
            require(
                back_offset == elapsed + members[-1].drive and departure + back_offset <= 1440,
                f"串点返场不一致：{row['组合']}",
            )
            route = Route(
                row["组合"], number, members[0].center, members[0].kind, keys, distance, leg_km,
                departure, tuple(departure + offset for offset in offsets), departure + back_offset,
                max(offset - member.drive - member.unload for offset, member in zip(offsets, members)),
            )
            require(route.key not in routes, f"路线重复：{route.key}")
            routes[route.key] = route
    return routes


def load_case(directory: Path, *, prices_path: Path | None = None) -> Case:
    """Validate one case, optionally with the resolved price table of an older bundle."""
    slots = parse_slots(directory)
    routes = parse_routes(directory, slots)
    resolved_prices = prices_path
    if resolved_prices is None:
        local_prices = directory / "08_费率参数.csv"
        resolved_prices = local_prices if local_prices.is_file() else (directory.parent / "08_费率参数.csv")
    prices = parse_prices(resolved_prices)
    transfers = {}
    for row in read_rows(directory / "03_空车调拨.csv"):
        departure = int(row["调拨出发分钟"])
        transfer = Transfer(
            row["调出中心"], row["调入中心"], int(row["空驶公里"]), departure,
            departure + int(row["空驶分钟"]), int(row["最晚调入分钟"]),
        )
        require(
            transfer.key not in transfers and transfer.origin != transfer.destination
            and transfer.kilometers > 0 and 0 <= transfer.departure < transfer.arrival <= transfer.deadline <= 1440,
            f"调拨记录无效：{transfer.key}",
        )
        transfers[transfer.key] = transfer
    vehicles = {}
    for row in read_rows(directory / "06_车辆期初.csv"):
        history = [int(row[f"日序{day}出勤"]) for day in range(-5, 1)]
        require(set(history) <= {0, 1}, f"历史出勤记录无效：{row['车辆']}")
        streak = 0
        for flag in history:
            streak = streak + 1 if flag else 0
        vehicle = Vehicle(row["车辆"], row["车型"], row["第1天初中心"], streak)
        require(vehicle.number not in vehicles and vehicle.kind in prices.capacity, f"车辆无效：{vehicle}")
        vehicles[vehicle.number] = vehicle
    initial_locks = {}
    for row in read_rows(directory / "07_期初锁定班次.csv"):
        day = int(row["目标日序"])
        key = day, row["线路"], int(row["班次"])
        count = int(row["期初已承诺自有车数"])
        require(
            key not in initial_locks and day in (1, 2) and count == slots[key[1:]].scheduled
            and row["锁定状态"] == ("增减均已锁定" if day == 1 else "仅减车已锁定"),
            f"期初承诺无效：{key}",
        )
        initial_locks[key] = count
    # Planning metadata must not be inferred by opening the outcomes table.
    # Custom horizons can be declared up front without disclosing shipments.
    inferred_days, inferred_start_date = DAYS, START_DATE
    metadata = directory / "calendar.json"
    if metadata.is_file():
        import json
        calendar = json.loads(metadata.read_text(encoding="utf-8-sig"))
        inferred_days = int(calendar["days"])
        inferred_start_date = date.fromisoformat(calendar["start_date"])
        require(inferred_days >= 2, "calendar needs two initial days")
    case = Case(
        directory, slots, routes, transfers, vehicles, prices, initial_locks,
        days=inferred_days, start_date=inferred_start_date,
    )
    require(set(initial_locks) == {(d, *k) for d in (1, 2) for k in case.active(d)}, "期初承诺有遗漏")
    return case


class ActualDemand:
    """Owned by replay. A batch is served only at its published ready event."""

    def __init__(self, case: Case):
        self._values = {}
        for row in read_rows(case.directory / "04_实际需求.csv"):
            key = int(row["日序"]), row["线路"], int(row["班次"])
            cages = int(row["实际笼量"])
            require(key not in self._values and cages >= 0, f"实绩记录无效：{key}")
            self._values[key] = cages
        require(
            set(self._values) == {(day, *key) for day in range(1, case.days + 1) for key in case.active(day)},
            "实绩键与营业日历不匹配",
        )
        self.case = case

    def reveal(self, day: int, slot: int, minute: int) -> dict[Key, int]:
        keys = [key for key in self.case.active(day) if key[1] == slot]
        require(all(self.case.slots[key].ready == minute for key in keys), f"实绩揭示时刻无效：{day}, {slot}")
        return {key: self._values[day, *key] for key in keys}


class ForecastBook:
    def __init__(self, case: Case, error: int):
        self._records = {}
        forecast_path = case.directory / f"05_预测_{error:02d}%.csv"
        if not forecast_path.is_file():
            fallback_path = case.directory / "05_需求预测.csv"
            if fallback_path.is_file():
                forecast_path = fallback_path
        for row in read_rows(forecast_path):
            day = int(row["目标日序"])
            lead = int(row["提前天数"])
            publication = int(row["发布日序"])
            key = row["线路"], int(row["班次"])
            cages = int(row["预测笼量"])
            records = self._records.setdefault((day, lead), {})
            require(
                lead in (1, 2) and publication == day - lead and key not in records and cages >= 0,
                f"预测记录无效：{day}, {lead}, {key}",
            )
            records[key] = cages
        require(
            set(self._records) == {(day, lead) for day in range(1, case.days + 1) for lead in (1, 2)}
            and all(set(records) == set(case.active(day)) for (day, _), records in self._records.items()),
            "预测键与营业日历不匹配",
        )

    def published(self, day: int, as_of: tuple[int, int]) -> Iterable[dict]:
        for lead in (1, 2):
            if (day - lead, DECISION_MINUTE) <= as_of:
                for (line, slot), cages in self._records[day, lead].items():
                    yield {
                        "target_day": day, "lead": lead, "route": line, "slot": slot,
                        "published_day": day - lead, "published_minute": DECISION_MINUTE, "cages": cages,
                    }
