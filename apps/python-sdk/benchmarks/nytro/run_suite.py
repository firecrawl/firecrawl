"""Run the SDK unit suite under one validator in a dedicated process."""

import argparse
from pathlib import Path

import pytest

from experiment import clean, installed, nytro_ascii, validator
from firecrawl.v2 import types


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("mode", choices=("native", "fallback"))
    args, flags = parser.parse_known_args()
    if args.mode == "native" and clean is None:
        parser.error("native mode requires the compiled _nytro_globs extension")
    sdk = Path(types.__file__).resolve().parents[2]
    print("Testing", sdk, "in", args.mode, "mode")
    with installed(validator(nytro_ascii if args.mode == "native" else None)):
        raise SystemExit(pytest.main([str(sdk / "firecrawl/__tests__/unit"), *flags]))
