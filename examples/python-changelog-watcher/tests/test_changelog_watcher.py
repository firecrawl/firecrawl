"""Offline tests: no network, no API key, no credits.

Run from the example directory:
    python3 -m unittest discover -s tests -v
"""
import json
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent.parent))
import changelog_watcher as cw  # noqa: E402

V1 = "# Releases\n\n## v1.0\nFirst release.\n\n## v0.9\nOld release.\n"
V2 = ("# Releases\n\n## v1.1\nNew feature.\n\n## v1.0\nFirst release.\n\n"
      "## v0.9\nOld release.\n")


class FakeClient:
    """Mimics the current SDK shape: scrape() -> object with .markdown."""

    def __init__(self, markdown=V2, fail=False):
        self.markdown, self.fail = markdown, fail

    def scrape(self, url, formats=None):
        if self.fail:
            raise RuntimeError("boom")
        return type("Doc", (), {"markdown": self.markdown})()


class TestDiffCore(unittest.TestCase):
    def test_no_change(self):
        d = cw.diff(cw.section_hashes(V1), V1)
        self.assertEqual(d, {"added": [], "changed": [], "removed": []})

    def test_only_new_section_reported(self):
        d = cw.diff(cw.section_hashes(V1), V2)
        self.assertEqual(d["added"], ["v1.1"])
        digest = cw.render_digest({"u": {"markdown": V2, "diff": d}})
        self.assertIn("New feature", digest)
        self.assertNotIn("Old release", digest)

    def test_edited_section_detected(self):
        d = cw.diff(cw.section_hashes(V1), V1.replace("First", "First, patched"))
        self.assertEqual(d["changed"], ["v1.0"])

    def test_removed_section_reported(self):
        d = cw.diff(cw.section_hashes(V2), V1)
        self.assertEqual(d["removed"], ["v1.1"])
        digest = cw.render_digest({"u": {"markdown": V1, "diff": d}})
        self.assertIn("[removed] v1.1", digest)

    def test_cosmetic_churn_is_not_a_change(self):
        churned = V1.replace(
            "First release.",
            "First   release.  \n\nLast updated: 2026-12-30 10:00")
        d = cw.diff(cw.section_hashes(V1), churned)
        self.assertEqual(d["changed"], [])

    def test_duplicate_headings_kept_apart(self):
        md = "## Notes\nA\n\n## Notes\nB\n"
        self.assertEqual(list(cw.split_sections(md)), ["Notes", "Notes (2)"])


class TestRunAndSnapshot(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.dir = Path(self.tmp.name)
        self.snap = self.dir / "snap.json"
        self.digest = self.dir / "digest.md"

    def tearDown(self):
        self.tmp.cleanup()

    def test_first_run_then_quiet_second_run(self):
        code = cw.run({"u": V1}, self.snap, self.digest)
        self.assertEqual(code, cw.EXIT_CHANGED)
        code = cw.run({"u": V1}, self.snap, self.digest)
        self.assertEqual(code, cw.EXIT_OK)
        self.assertIn("No changes", self.digest.read_text())

    def test_dry_run_keeps_snapshot(self):
        cw.run({"u": V1}, self.snap, self.digest)
        before = self.snap.read_text()
        code = cw.run({"u": V2}, self.snap, self.digest, dry_run=True)
        self.assertEqual(code, cw.EXIT_CHANGED)
        self.assertEqual(self.snap.read_text(), before)

    def test_multiple_sources_one_snapshot(self):
        code = cw.run({"a": V1, "b": V2}, self.snap, self.digest)
        self.assertEqual(code, cw.EXIT_CHANGED)
        self.assertEqual(sorted(json.loads(self.snap.read_text())), ["a", "b"])
        self.assertIn("## Source: a", self.digest.read_text())

    def test_corrupt_snapshot_is_a_clean_error(self):
        self.snap.write_text("{not json")
        with self.assertRaises(cw.WatcherError):
            cw.load_snapshot(self.snap)

    def test_failed_scrape_leaves_snapshot_untouched(self):
        cw.run({"https://x.example/changelog": V1}, self.snap, self.digest)
        before = self.snap.read_text()
        code = cw.main(["https://x.example/changelog",
                        "--snapshot", str(self.snap),
                        "--digest", str(self.digest)],
                       client=FakeClient(fail=True))
        self.assertEqual(code, cw.EXIT_ERROR)
        self.assertEqual(self.snap.read_text(), before)

    def test_mocked_sdk_end_to_end(self):
        code = cw.main(["https://x.example/changelog",
                        "--snapshot", str(self.snap),
                        "--digest", str(self.digest)],
                       client=FakeClient())
        self.assertEqual(code, cw.EXIT_CHANGED)
        self.assertIn("v1.1", self.digest.read_text())

    def test_offline_markdown_file_mode(self):
        page = self.dir / "page.md"
        page.write_text(V1)
        code = cw.main(["--markdown-file", str(page),
                        "--snapshot", str(self.snap),
                        "--digest", str(self.digest)])
        self.assertEqual(code, cw.EXIT_CHANGED)


if __name__ == "__main__":
    unittest.main()
