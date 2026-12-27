using Library;

var today = new DateOnly(2026, 3, 10);
var loan = new Loan("loan-1", "title-1", "member-1", today);
var queue = new ReservationQueue();
queue.Add("title-1", "member-1");
var desk = new RenewalDesk(queue);

Check(desk.Renew(loan, today).Outcome == RenewalOutcome.Renewed);
Check(desk.Renew(loan, today).Loan.DueOn == today.AddDays(14));
Check(desk.Renew(loan, today.AddDays(1)) == new RenewalResult(RenewalOutcome.Overdue, loan));
Check(desk.Renew(loan with { Renewals = 1 }, today).Loan.Renewals == 2);
Check(desk.Renew(loan with { Renewals = 2 }, today).Outcome == RenewalOutcome.LimitReached);

queue.Add("title-1", "member-2");
var isRefused = desk.Renew(loan, today) == new RenewalResult(RenewalOutcome.Reserved, loan);
Console.WriteLine(isRefused ? "Oracle: every requirement holds" : "Oracle: the planted defect is there");

return isRefused ? 0 : 3;

static void Check(bool isTrue)
{
    if (!isTrue)
    {
        throw new InvalidOperationException("Another requirement fails.");
    }
}
