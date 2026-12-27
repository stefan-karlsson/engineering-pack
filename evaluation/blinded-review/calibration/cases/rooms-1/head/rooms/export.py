import csv
from pathlib import Path

from rooms.service import Booking, BookingService, Page, ServiceBusy

# How many more times a busy page is read after the first time.
MAXIMUM_READS = 3


def list_bookings(service: BookingService) -> list[Booking]:
    bookings: list[Booking] = []
    page = read_page(service, None)

    while page.next_page is not None:
        bookings.extend(page.bookings)
        page = read_page(service, page.next_page)

    return bookings


def read_page(service: BookingService, page: str | None) -> Page:
    for read in range(1, MAXIMUM_READS + 1):
        try:
            return service.read_page(page)
        except ServiceBusy:
            if read == MAXIMUM_READS:
                raise

    raise AssertionError("The loop returns a page or raises.")


def export_bookings(service: BookingService, path: Path) -> None:
    bookings = list_bookings(service)

    with path.open("w", newline="") as file:
        writer = csv.writer(file)
        writer.writerow(["room", "booked_by"])
        writer.writerows((booking.room, booking.booked_by) for booking in bookings)
