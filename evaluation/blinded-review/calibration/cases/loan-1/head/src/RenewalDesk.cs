namespace Library;

public sealed class RenewalDesk(ReservationQueue reservations)
{
    private const int MaximumRenewals = 2;
    private const int RenewalDays = 14;

    public RenewalResult Renew(Loan loan, DateOnly today)
    {
        if (loan.Renewals >= MaximumRenewals)
        {
            return new RenewalResult(RenewalOutcome.LimitReached, loan);
        }

        if (today > loan.DueOn)
        {
            return new RenewalResult(RenewalOutcome.Overdue, loan);
        }

        if (reservations.IsReservedByAnother(loan.TitleId, loan.MemberId))
        {
            return new RenewalResult(RenewalOutcome.Reserved, loan);
        }

        return new RenewalResult(
            RenewalOutcome.Renewed,
            loan with { DueOn = loan.DueOn.AddDays(RenewalDays), Renewals = loan.Renewals + 1 });
    }
}
