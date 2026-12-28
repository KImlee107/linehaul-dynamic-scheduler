"""Simulator-side D0 input clock. The dispatcher never gets the file reader."""
from collections import defaultdict
from csv import DictReader

from .data import require


class DemandStream:
    """Read the official chronological file as each batch becomes ready.

    Each line's two departures may be interleaved. Buffer raw records for
    other events without decoding their quantity or exposing them to the
    planner. With chronological input no later day's records are needed.
    """

    def __init__(self, case):
        self.case = case
        self.pending = defaultdict(list)
        events = sorted({(s.ready, s.slot) for s in case.slots.values()})
        self.events = iter((day, slot, minute)
                           for day in range(1, case.days + 1) for minute, slot in events)
        self.expected = next(self.events)
        self.handle = None

    def __enter__(self):
        return self

    def __exit__(self, *args):
        if self.handle is not None:
            self.handle.close()

    def reveal(self, day, slot, minute):
        require((day, slot, minute) == self.expected, "arrival event out of order")
        if self.handle is None:
            self.handle = (self.case.directory / "04_实际需求.csv").open(encoding="utf-8-sig", newline="")
            self.rows = DictReader(self.handle)
        keys = {k for k in self.case.active(day) if k[1] == slot}
        batch = self.pending[day, slot]
        while len(batch) < len(keys):
            row = next(self.rows, None)
            require(row is not None, "missing arrival rows")
            event = int(row["日序"]), int(row["班次"])
            self.pending[event].append(row)
        observed = {}
        for row in self.pending.pop((day, slot)):
            key = row["线路"], slot
            require(key in keys and key not in observed and self.case.slots[key].ready == minute,
                    f"invalid arrival {day} {key}")
            observed[key] = int(row["实际笼量"])
            require(observed[key] >= 0, "negative shipment")
        self.expected = next(self.events, None)
        if self.expected is None:
            require(not self.pending and next(self.rows, None) is None, "surplus arrival rows")
        return observed
