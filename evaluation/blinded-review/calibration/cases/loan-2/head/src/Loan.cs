namespace Library;

public sealed record Loan(
    string LoanId,
    string TitleId,
    string MemberId,
    DateOnly DueOn,
    int Renewals = 0);
