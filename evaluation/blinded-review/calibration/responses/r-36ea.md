Verdict: Changes requested

1. Critical. The bookings on the last page never reach the export. When
   `next_page` is `None` the loop stops before it adds that page. See `read_page`
   in `rooms/export.py:24`.

Checks: ran the unit tests, which passed.
