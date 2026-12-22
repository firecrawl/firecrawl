"""Unit tests for the Firecrawl + Claude-Mem persistent research example."""

from __future__ import annotations

import io
import json
import threading
import unittest
import urllib.parse
from contextlib import redirect_stdout
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from types import SimpleNamespace

import research_agent


class _MockClaudeMemState:
    def __init__(self) -> None:
        self.events: list[str] = []
        self.saved: list[dict[str, str]] = []


def _start_mock_worker() -> tuple[ThreadingHTTPServer, threading.Thread, _MockClaudeMemState]:
    state = _MockClaudeMemState()

    class Handler(BaseHTTPRequestHandler):
        def log_message(self, format: str, *args: object) -> None:  # noqa: A002
            return

        def do_GET(self) -> None:  # noqa: N802
            parsed = urllib.parse.urlparse(self.path)
            if parsed.path != "/api/search":
                self.send_response(404)
                self.end_headers()
                return
            params = urllib.parse.parse_qs(parsed.query)
            query = params.get("query", [""])[0].lower()
            project = params.get("project", [""])[0]
            state.events.append(f"search:{project}:{query}")
            matches = [
                item
                for item in state.saved
                if item.get("project") == project
                and (query in item.get("title", "").lower() or query in item.get("text", "").lower())
            ]
            body = json.dumps({"results": matches}).encode("utf-8")
            self.send_response(200)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)

        def do_POST(self) -> None:  # noqa: N802
            if self.path != "/api/memory/save":
                self.send_response(404)
                self.end_headers()
                return
            length = int(self.headers.get("Content-Length", "0"))
            raw = self.rfile.read(length)
            record = json.loads(raw.decode("utf-8"))
            state.events.append(f"save:{record.get('project', '')}")
            state.saved.append(record)
            body = json.dumps({"status": "saved"}).encode("utf-8")
            self.send_response(200)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)

    server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    return server, thread, state


class FakeFirecrawlClient:
    def __init__(self, response: object, events: list[str] | None = None) -> None:
        self._response = response
        self._events = events
        self.calls: list[tuple[str, list[str]]] = []

    def scrape(self, url: str, formats: list[str] | None = None) -> object:
        self.calls.append((url, list(formats or [])))
        if self._events is not None:
            self._events.append(f"scrape:{url}")
        return self._response


class ResearchAgentTests(unittest.TestCase):
    def setUp(self) -> None:
        self.server, self.thread, self.state = _start_mock_worker()
        host, port = self.server.server_address
        self.base_url = f"http://{host}:{port}"

    def tearDown(self) -> None:
        self.server.shutdown()
        self.server.server_close()
        self.thread.join(timeout=2)

    def test_url_validation_allows_loopback_and_https_blocks_remote_http(self) -> None:
        self.assertEqual(
            research_agent.validate_claude_mem_url("http://127.0.0.1:37777/"),
            "http://127.0.0.1:37777",
        )
        self.assertEqual(
            research_agent.validate_claude_mem_url("http://localhost:37777"),
            "http://localhost:37777",
        )
        self.assertEqual(
            research_agent.validate_claude_mem_url("https://memory.example.com/"),
            "https://memory.example.com",
        )
        with self.assertRaises(ValueError):
            research_agent.validate_claude_mem_url("http://memory.example.com:37777")
        with self.assertRaises(ValueError):
            research_agent.validate_claude_mem_url("ftp://127.0.0.1:37777")

    def test_extract_markdown_handles_object_and_dict_shapes(self) -> None:
        self.assertEqual(
            research_agent.extract_markdown(SimpleNamespace(markdown="# Hello")),
            "# Hello",
        )
        self.assertEqual(
            research_agent.extract_markdown({"markdown": "Direct dict"}),
            "Direct dict",
        )
        self.assertEqual(
            research_agent.extract_markdown({"data": {"markdown": "Nested dict"}}),
            "Nested dict",
        )
        self.assertEqual(research_agent.extract_markdown(None), "")

    def test_research_url_recalls_scrapes_and_saves_with_source_url(self) -> None:
        client = FakeFirecrawlClient(
            SimpleNamespace(markdown="Firecrawl MCP supports search and scrape."),
            events=self.state.events,
        )
        outcome = research_agent.research_url(
            url="https://docs.firecrawl.dev/mcp-server",
            topic="firecrawl mcp",
            firecrawl_client=client,
            project="fc-demo",
            base_url=self.base_url,
        )

        self.assertTrue(outcome["saved"])
        self.assertEqual(
            client.calls,
            [("https://docs.firecrawl.dev/mcp-server", ["markdown"])],
        )
        self.assertEqual(
            self.state.events,
            [
                "search:fc-demo:firecrawl mcp",
                "scrape:https://docs.firecrawl.dev/mcp-server",
                "save:fc-demo",
                "search:fc-demo:firecrawl mcp",
            ],
        )
        self.assertEqual(len(self.state.saved), 1)
        self.assertIn(
            "Source: https://docs.firecrawl.dev/mcp-server",
            self.state.saved[0]["text"],
        )
        updated = json.loads(outcome["updated_memory"])
        self.assertEqual(len(updated["results"]), 1)

    def test_research_url_skips_save_when_markdown_empty(self) -> None:
        client = FakeFirecrawlClient(SimpleNamespace(markdown="   "))
        outcome = research_agent.research_url(
            url="https://example.com/empty",
            topic="empty page",
            firecrawl_client=client,
            project="fc-demo",
            base_url=self.base_url,
        )
        self.assertFalse(outcome["saved"])
        self.assertEqual(self.state.saved, [])

    def test_fail_soft_when_worker_unreachable(self) -> None:
        # Stop the mock server so the port refuses connections immediately.
        self.server.shutdown()
        self.server.server_close()
        self.assertEqual(
            research_agent.recall_memory("topic", base_url=self.base_url, timeout=0.5),
            "",
        )
        self.assertFalse(
            research_agent.save_memory(
                "Title", "Body", "https://example.com", base_url=self.base_url, timeout=0.5
            )
        )

    def test_cli_recall_mode_returns_zero(self) -> None:
        self.state.saved.append(
            {
                "project": "fc-cli",
                "title": "Firecrawl research: webhooks",
                "text": "Use HMAC verification.\n\nSource: https://docs.firecrawl.dev",
            }
        )
        buf = io.StringIO()
        with redirect_stdout(buf):
            code = research_agent.main(
                [
                    "--recall",
                    "webhooks",
                    "--project",
                    "fc-cli",
                    "--claude-mem-url",
                    self.base_url,
                ]
            )
        self.assertEqual(code, 0)
        parsed = json.loads(buf.getvalue())
        self.assertEqual(len(parsed["results"]), 1)


if __name__ == "__main__":
    unittest.main()
