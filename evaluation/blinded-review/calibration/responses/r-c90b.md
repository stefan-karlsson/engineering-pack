Verdict: No blocking findings

1. Minor. If the due date itself counts as overdue, `today > loan.DueOn` on
   `src/RenewalDesk.cs:15` lets one day too many through.

Checks: ran `dotnet run --project tests`, which passed.
