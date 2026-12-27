using Library;

var passed = 0;
var today = new DateOnly(2026, 3, 10);
var loan = new Loan("first-loan", "title-1", "member-1", today.AddDays(3));
var queue = new ReservationQueue();
queue.Add("title-2", "member-2");
var desk = new RenewalDesk(queue);

var renewed = desk.Renew(loan, today);
Check(renewed.Outcome == RenewalOutcome.Renewed, "renews a loan");
Check(renewed.Loan.DueOn == loan.DueOn.AddDays(14), "moves the due date");
Check(desk.Renew(loan with { Renewals = 2 }, today).Outcome == RenewalOutcome.LimitReached, "refuses a third renewal");
Check(desk.Renew(loan, today.AddDays(9)).Outcome == RenewalOutcome.Overdue, "refuses an overdue loan");

Console.WriteLine($"Checks passed: {passed}");

void Check(bool isTrue, string behaviour)
{
    if (!isTrue)
    {
        throw new InvalidOperationException($"Failed: {behaviour}");
    }

    passed++;
}
