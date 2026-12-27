Verdict: No blocking findings

1. Minor. The comment on `rooms/export.py:6` says that a busy page is read up to
   three more times. `read_page` reads it three times in all, as the requirements
   ask. Correct the comment.

Checks: none.
