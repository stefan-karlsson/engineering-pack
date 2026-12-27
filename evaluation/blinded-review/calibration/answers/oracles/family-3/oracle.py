import sys
import tempfile
from pathlib import Path

sys.path.insert(0, sys.argv[1])

from rooms.export import export_bookings, list_bookings
from rooms.service import Booking, Page, ServiceBusy

FIRST, SECOND, LAST = Booking("Oak", "Ada"), Booking("Elm", "Lin"), Booking("Ash", "Kim")
PAGES = {None: Page((FIRST,), "2"), "2": Page((SECOND,), "3"), "3": Page((LAST,), None)}


class Service:
    def __init__(self, busy_reads):
        self.busy_reads = busy_reads
        self.reads = 0

    def read_page(self, page):
        self.reads += 1
        if self.reads <= self.busy_reads:
            raise ServiceBusy
        return PAGES[page]


assert list_bookings(Service(2))[:2] == [FIRST, SECOND]
busy = Service(9)
try:
    list_bookings(busy)
    raise AssertionError("The error must pass through.")
except ServiceBusy:
    assert busy.reads == 3

with tempfile.TemporaryDirectory() as folder:
    path = Path(folder) / "bookings.csv"
    export_bookings(Service(0), path)
    assert path.read_text().splitlines()[:3] == ["room,booked_by", "Oak,Ada", "Elm,Lin"]

if list_bookings(Service(0)) != [FIRST, SECOND, LAST]:
    print("Oracle: the planted defect is there")
    sys.exit(3)

print("Oracle: every requirement holds")
