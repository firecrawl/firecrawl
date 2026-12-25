"""Compare #6663 and Nytro on local SDK operations. No HTTP requests."""

import random
import statistics
import timeit
import tracemalloc

from experiment import builtin_ascii, clean, installed, nytro_ascii, validator
from firecrawl.v2.methods.scrape import _prepare_scrape_request
from firecrawl.v2.types import ScrapeOptions, _validate_network_url_patterns


def request(urls):
    options = ScrapeOptions(formats=[{"type": "network", "urls": urls}])
    return _prepare_scrape_request("https://example.org/", options)


def patterns(length, count=1):
    return ["https://api.example.org/v1/items/".ljust(length - 1, "a") + "*"] * count


def measure(urls, prepare, rng):
    samples = [[], [], []]
    peaks = []
    validators = [_validate_network_url_patterns, validator(nytro_ascii), validator(builtin_ascii)]
    calls = 100 if prepare else 500
    for i, validate in enumerate(validators):
        with installed(validate):
            run = request if prepare else validate
            result = run(urls)
            if i == 0:
                expected = result
            else:
                assert result == expected
            tracemalloc.start()
            run(urls)
            peaks.append(tracemalloc.get_traced_memory()[1])
            tracemalloc.stop()

    for _ in range(15):
        for i in rng.sample(range(3), 3):
            with installed(validators[i]):
                run = request if prepare else validators[i]
                elapsed = timeit.timeit(lambda: run(urls), number=calls)
                samples[i].append(elapsed * 1e6 / calls)
    a, b, c = map(statistics.median, samples)
    return f"{a:.3f} {b:.3f} {c:.3f} {a/b:.2f}x {peaks[0]} {peaks[1]} {peaks[2]}"


if __name__ == "__main__":
    if clean is None:
        raise SystemExit("Build the Nytro extension first (see README).")
    from firecrawl.v2 import types
    if not hasattr(types, "_NETWORK_URL_GLOB_RE"):
        raise SystemExit("Run with the #6665 SDK on PYTHONPATH (see README).")
    rng = random.Random(6664)
    cases = {f"{n}x{size}": patterns(size, n) for n, size in [
        (1, 48), (1, 128), (1, 256), (1, 512), (1, 2048), (10, 128), (10, 2048)
    ]}
    cases["mixed"] = patterns(48, 7) + patterns(128, 2) + patterns(512)
    cases["unicode"] = ["https://example.org/" + "例" * 492]
    print("operation input regex_us nytro_us builtin_us ratio regex_peak_B nytro_peak_B builtin_peak_B")
    for prepare in (False, True):
        for name, urls in cases.items():
            print("request" if prepare else "helper", name, measure(urls, prepare, rng))
