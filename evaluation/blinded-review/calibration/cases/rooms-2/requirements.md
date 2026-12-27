# Exporting room bookings

- The export holds every booking the booking service returns, in the service's order.
- The service returns bookings in pages. A page with a `next_page` value has more pages after it. The last page has `next_page` set to `None` and can still hold bookings.
- A page read can fail with `ServiceBusy`. Try the same page again, at most three times in all, then let the error through. Reading a page changes nothing.
- The export file has one header line, then one line per booking.
