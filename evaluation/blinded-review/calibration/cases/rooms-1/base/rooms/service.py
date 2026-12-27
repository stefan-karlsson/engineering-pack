from dataclasses import dataclass
from typing import Protocol


class ServiceBusy(Exception):
    """The booking service asked the caller to try again."""


@dataclass(frozen=True)
class Booking:
    room: str
    booked_by: str


@dataclass(frozen=True)
class Page:
    bookings: tuple[Booking, ...]
    next_page: str | None


class BookingService(Protocol):
    def read_page(self, page: str | None) -> Page: ...
