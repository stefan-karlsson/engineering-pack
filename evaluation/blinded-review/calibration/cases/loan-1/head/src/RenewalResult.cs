namespace Library;

public enum RenewalOutcome
{
    Renewed,
    LimitReached,
    Overdue,
    Reserved,
}

public sealed record RenewalResult(RenewalOutcome Outcome, Loan Loan);
