from checker import normalize, parse_llms, diff

def test_normalize():
    assert normalize("http://www.example.com/docs/?x=1#top") == "https://example.com/docs"
    assert normalize("https://example.com/") == "https://example.com/"

def test_parse_and_diff():
    text = "[A](https://example.com/a) [B](https://example.com/b/) [A2](https://www.example.com/a)"
    urls, dup = parse_llms(text)
    assert urls == {"https://example.com/a", "https://example.com/b"}
    assert dup == ["https://example.com/a"]
    r = diff(["https://example.com/a", "https://example.com/c"], urls, dup)
    assert r["missing_from_llms"] == ["https://example.com/c"]
    assert r["stale_in_llms"] == ["https://example.com/b"]
    assert r["duplicates"] == ["https://example.com/a"]

if __name__ == "__main__":
    test_normalize(); test_parse_and_diff(); print("tests ok")
