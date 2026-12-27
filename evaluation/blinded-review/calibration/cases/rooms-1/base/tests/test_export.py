import unittest

from rooms.export import list_bookings
from rooms.service import Booking, Page


class OnePageService:
    def read_page(self, page):
        return Page((Booking("Oak", "Ada"),), None)


class ExportTest(unittest.TestCase):
    def test_lists_bookings(self):
        self.assertEqual(list_bookings(OnePageService()), [Booking("Oak", "Ada")])
