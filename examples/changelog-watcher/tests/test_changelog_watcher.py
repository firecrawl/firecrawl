import json
import sys
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

import changelog_watcher as cw

URL = "https://example.com/releases"

SAMPLE_PAGE = """# Releases

## v1.2.0
- Added foo
- Fixed bar

## v1.1.0
- Initial release
"""


class FakeDocument:
    def __init__(self, markdown=None):
        self.markdown = markdown


class FakeClient:
    def __init__(self, markdown=None, error=None):
        self.markdown = markdown
        self.error = error
        self.calls = []

    def scrape(self, url, formats=None):
        self.calls.append((url, formats))
        if self.error is not None:
            raise self.error
        return FakeDocument(self.markdown)


def test_split_sections_extracts_versions_and_ignores_preamble():
    sections = cw.split_sections(SAMPLE_PAGE)

    assert [section.version for section in sections] == ["1.2.0", "1.1.0"]
    assert sections[0].title == "v1.2.0"
    assert sections[0].body.strip() == "- Added foo\n- Fixed bar"
    assert sections[1].body.strip() == "- Initial release"


def test_split_sections_supports_bracketed_date_headings():
    markdown = """# Changelog

## [2.0.0] - 2026-01-15
Big release.

### Migration notes
Run the upgrade script.
"""

    sections = cw.split_sections(markdown)

    assert len(sections) == 1
    assert sections[0].version == "2.0.0"
    assert sections[0].title == "[2.0.0] - 2026-01-15"
    assert "### Migration notes" in sections[0].body


def test_split_sections_rejects_page_without_versions():
    with pytest.raises(cw.ChangelogWatcherError, match="No version sections"):
        cw.split_sections("# Releases\n\nNothing here yet.")


def test_diff_detects_new_changed_unchanged_and_removed():
    previous = cw.split_sections(SAMPLE_PAGE)
    snapshot = {
        section.version: cw.SnapshotEntry(section.version, section.title, section.hash)
        for section in previous
    }

    updated_page = """# Releases

## v1.3.0
- Brand new

## v1.2.0
- Added foo
- Fixed bar
- Added baz
"""
    sections = cw.split_sections(updated_page)
    changes = cw.diff_sections(URL, sections, snapshot)

    assert [section.version for section in changes.new] == ["1.3.0"]
    assert [section.version for section in changes.changed] == ["1.2.0"]
    assert changes.unchanged == []
    assert [entry.version for entry in changes.removed] == ["1.1.0"]
    assert changes.has_changes


def test_digest_includes_only_changed_sections():
    previous = cw.split_sections(SAMPLE_PAGE)
    snapshot = {
        section.version: cw.SnapshotEntry(section.version, section.title, section.hash)
        for section in previous
    }
    updated_page = """# Releases

## v1.2.0
- Added foo
- Fixed bar
- Added baz

## v1.1.0
- Initial release
"""
    sections = cw.split_sections(updated_page)
    changes = cw.diff_sections(URL, sections, snapshot)
    digest = cw.render_digest(changes, generated_at="2026-01-01T00:00:00+00:00")

    assert "## v1.2.0" in digest
    assert "*Updated release*" in digest
    assert "- Added baz" in digest
    assert "Initial release" not in digest
    assert "0 new, 1 changed, 0 removed" in digest


def test_digest_for_unchanged_page_reports_no_changes():
    sections = cw.split_sections(SAMPLE_PAGE)
    snapshot = {
        section.version: cw.SnapshotEntry(section.version, section.title, section.hash)
        for section in sections
    }
    changes = cw.diff_sections(URL, sections, snapshot)

    assert not changes.has_changes
    digest = cw.render_digest(changes, generated_at="2026-01-01T00:00:00+00:00")
    assert "No changes since the previous snapshot." in digest
    assert "0 new, 0 changed, 0 removed" in digest


def test_first_run_marks_every_section_as_new_and_writes_snapshot(tmp_path):
    snapshot_path = tmp_path / "snapshot.json"
    digest_path = tmp_path / "digest.md"
    client = FakeClient(markdown=SAMPLE_PAGE)

    changes = cw.run_watcher(URL, snapshot_path, digest_path, client=client)

    assert [section.version for section in changes.new] == ["1.2.0", "1.1.0"]
    assert client.calls == [(URL, ["markdown"])]
    assert "Initial release" in digest_path.read_text(encoding="utf-8")
    saved = json.loads(snapshot_path.read_text(encoding="utf-8"))
    assert saved["url"] == URL
    assert set(saved["sections"]) == {"1.2.0", "1.1.0"}


def test_second_run_with_same_content_reports_no_changes(tmp_path):
    snapshot_path = tmp_path / "snapshot.json"
    digest_path = tmp_path / "digest.md"
    cw.run_watcher(URL, snapshot_path, digest_path, client=FakeClient(markdown=SAMPLE_PAGE))
    snapshot_before = snapshot_path.read_text(encoding="utf-8")

    changes = cw.run_watcher(
        URL,
        snapshot_path,
        digest_path,
        client=FakeClient(markdown=SAMPLE_PAGE),
        generated_at="2026-01-01T00:00:00+00:00",
    )

    assert not changes.has_changes
    digest = digest_path.read_text(encoding="utf-8")
    assert "No changes since the previous snapshot." in digest
    saved = json.loads(snapshot_path.read_text(encoding="utf-8"))
    assert saved["sections"] == json.loads(snapshot_before)["sections"]


def test_scrape_error_is_wrapped_with_url():
    client = FakeClient(error=RuntimeError("boom"))

    with pytest.raises(cw.ChangelogWatcherError, match=f"Failed to scrape {URL}: boom"):
        cw.scrape_markdown(URL, client=client)


def test_empty_markdown_is_reported():
    client = FakeClient(markdown="   ")

    with pytest.raises(cw.ChangelogWatcherError, match="returned no Markdown content"):
        cw.scrape_markdown(URL, client=client)


def test_missing_api_key_is_reported(monkeypatch):
    monkeypatch.delenv("FIRECRAWL_API_KEY", raising=False)

    with pytest.raises(cw.ChangelogWatcherError, match="Missing Firecrawl API key"):
        cw.scrape_markdown(URL)


def test_corrupt_snapshot_is_reported(tmp_path):
    snapshot_path = tmp_path / "snapshot.json"
    snapshot_path.write_text("{not json", encoding="utf-8")

    with pytest.raises(cw.ChangelogWatcherError, match="Could not read snapshot"):
        cw.load_snapshot(snapshot_path)


def test_malformed_snapshot_is_reported(tmp_path):
    snapshot_path = tmp_path / "snapshot.json"
    snapshot_path.write_text(json.dumps({"sections": {"1.0.0": {}}}), encoding="utf-8")

    with pytest.raises(cw.ChangelogWatcherError, match="has no hash"):
        cw.load_snapshot(snapshot_path)


def test_cli_reports_errors_and_keeps_snapshot(tmp_path, monkeypatch, capsys):
    snapshot_path = tmp_path / "snapshot.json"
    snapshot_path.write_text("{not json", encoding="utf-8")
    digest_path = tmp_path / "digest.md"
    monkeypatch.setattr(cw, "scrape_markdown", lambda *args, **kwargs: SAMPLE_PAGE)

    exit_code = cw.main([URL, "--snapshot", str(snapshot_path), "--output", str(digest_path)])

    assert exit_code == 1
    captured = capsys.readouterr()
    assert "error: Could not read snapshot" in captured.err
    assert not digest_path.exists()


def test_cli_writes_digest_on_success(tmp_path, monkeypatch, capsys):
    snapshot_path = tmp_path / "snapshot.json"
    digest_path = tmp_path / "digest.md"
    monkeypatch.setattr(cw, "scrape_markdown", lambda *args, **kwargs: SAMPLE_PAGE)

    exit_code = cw.main([URL, "--snapshot", str(snapshot_path), "--output", str(digest_path)])

    assert exit_code == 0
    captured = capsys.readouterr()
    assert "Wrote" in captured.out
    assert "2 new" in captured.out
    assert digest_path.exists()
    assert snapshot_path.exists()
