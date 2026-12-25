"""Nytro input. Build with the C backend before importing the extension."""

@verified
def clean(chars: Slice[u8]) -> i64:
    requires(len(chars) >= 1)
    requires(len(chars) <= 2048)
    ensures(result >= 0)
    n: i64 = len(chars)
    for i in range(0, n):
        c: u8 = chars[i]
        if c <= 32:
            return 0
        if c >= 127:
            return 0
    return 1
