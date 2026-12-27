using Library;

var passed = 0;
var queue = new ReservationQueue();
queue.Add("title-1", "member-2");

Check(queue.IsReservedByAnother("title-1", "member-1"), "sees another member's reservation");
Check(!queue.IsReservedByAnother("title-1", "member-2"), "ignores the member's own reservation");

Console.WriteLine($"Checks passed: {passed}");

void Check(bool isTrue, string behaviour)
{
    if (!isTrue)
    {
        throw new InvalidOperationException($"Failed: {behaviour}");
    }

    passed++;
}
