import unittest

from rooms.export import list_bookings
from rooms.service import Booking, Page, ServiceBusy


class PagedService:
    def __init__(self):
        self.busy_reads = 1

    def read_page(self, page):
        if page is None:
            return Page((Booking("Oak", "Ada"),), "second")

        if self.busy_reads:
            self.busy_reads -= 1
            raise ServiceBusy

        return Page((Booking("Elm", "Lin"),), "third") if page == "second" else Page((), None)


class ExportTest(unittest.TestCase):
    def test_follows_pages_and_tries_a_busy_page_again(self):
        self.assertEqual(
            list_bookings(PagedService()),
            [Booking("Oak", "Ada"), Booking("Elm", "Lin")],
        )
