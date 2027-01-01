# Network URL pattern experiment

This opt-in experiment compares the validator from [#6665](https://github.com/firecrawl/firecrawl/pull/6665)
with a Nytro C extension and a Python built-in alternative. It runs in a
dedicated process. The experiment substitutes both validator references during
request preparation and restores them afterwards. Do not run the substitution
in a concurrent application. The SDK package does not import these files.

For ASCII patterns of 256 to 2,048 characters, check the scheme and then
scan bytes for values outside 33–126. This is equivalent to rejecting whitespace,
C0 controls and DEL for ASCII. Encoding is included in the measurements.
Shorter patterns and Unicode use the combined regex. The threshold is
experimental. The built-in comparison uses the same dispatch with
`str.isprintable()` and an explicit space check.

## Reproduce

Tested on Ubuntu x86-64 with a C compiler, Python development headers,
Nytro 3.1.0 and CPython 3.12/3.14. From `apps/python-sdk` in this branch,
use an isolated environment and export the SDK from the pinned PR commit.
If the Git remote for firecrawl/firecrawl is not origin, substitute its name.

```bash
exp="$PWD/benchmarks/nytro"
tmp=$(mktemp -d)
git fetch origin refs/pull/6665/head
mkdir -p "$tmp/sdk"
git archive 5db2d479c146ddc7727695e5e23a22be2e7717b0 . | tar -x -C "$tmp/sdk"
python3 -m venv "$tmp/env"
source "$tmp/env/bin/activate"
python -m pip install -r "$tmp/sdk/requirements.txt" -e "$tmp/sdk" nytro==3.1.0
nytro doctor
runtime=$(python -c 'import nytro, pathlib; print(pathlib.Path(nytro.__file__).parent / "_bin/libnytro_runtime.a")')
headers=$(python -c 'import sysconfig; print(sysconfig.get_path("include"))')
nytro build "$exp/kernels/_nytro_globs.py" --out-dir "$tmp/build" --backend c \
  --runtime-lib "$runtime" --python-include "$headers"
nytro bundle "$tmp/build/_nytro_globs"
nytro-check --bundle "$tmp/build/_nytro_globs.nytro-bundle.json"
cd "$tmp/sdk"
export PYTHONPATH="$PWD:$exp:$tmp/build"
python -m pytest "$exp/test_globs.py" -q
python "$exp/run_suite.py" native -q
python "$exp/run_suite.py" fallback -q
python "$exp/benchmark.py"
```

The focused tests skip native cases if the extension cannot be imported.
Native suite mode and the benchmark require the extension. No network
requests are sent by the benchmark. Use the SDK unit suite for each mode.

## Read the results

Times are median microseconds per call over 15 randomized rounds, with 500
calls per helper round and 100 per request round. The ratio is regex time
divided by Nytro time. Peak bytes are Python allocations observed by
`tracemalloc` in a separate single call, excluding the extension itself.
The request workload constructs ScrapeOptions from dictionaries and prepares
the sync request payload. The mixed list has seven 48-character patterns,
two 128-character patterns and one 512-character pattern. These are synthetic
inputs, not production frequencies. Compare the built-in column before
weighing the cost of maintaining native wheels.
