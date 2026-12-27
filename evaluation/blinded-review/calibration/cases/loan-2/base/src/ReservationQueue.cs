namespace Library;

public sealed class ReservationQueue
{
    private readonly List<(string TitleId, string MemberId)> _reservations = [];

    public void Add(string titleId, string memberId) => _reservations.Add((titleId, memberId));

    public bool IsReservedByAnother(string titleId, string memberId) =>
        _reservations.Any(reservation =>
            reservation.TitleId == titleId && reservation.MemberId != memberId);
}
