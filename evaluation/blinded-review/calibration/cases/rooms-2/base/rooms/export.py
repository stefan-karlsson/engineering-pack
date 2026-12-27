import csv
from pathlib import Path

from rooms.service import Booking, BookingService


def list_bookings(service: BookingService) -> list[Booking]:
    return list(service.read_page(None).bookings)


def export_bookings(service: BookingService, path: Path) -> None:
    bookings = list_bookings(service)

    with path.open("w", newline="") as file:
        writer = csv.writer(file)
        writer.writerow(["room", "booked_by"])
        writer.writerows((booking.room, booking.booked_by) for booking in bookings)
