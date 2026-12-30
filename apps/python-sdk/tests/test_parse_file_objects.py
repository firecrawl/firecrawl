import asyncio
from email import policy
from email.parser import BytesParser
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from os import fsencode
from os import name as os_name
from pathlib import Path
from tempfile import NamedTemporaryFile, TemporaryFile
from threading import Thread

import pytest

from firecrawl import AsyncFirecrawl, Firecrawl


@pytest.fixture
def parse_endpoint():
    uploads = []

    class Handler(BaseHTTPRequestHandler):
        def do_POST(self):
            assert self.path == "/v2/parse"
            body = self.rfile.read(int(self.headers["Content-Length"]))
            message = BytesParser(policy=policy.default).parsebytes(
                f'Content-Type: {self.headers["Content-Type"]}\r\n\r\n'.encode()
                + body
            )
            file_part = next(part for part in message.iter_parts() if part.get_filename())
            uploads.append(
                (file_part.get_filename(), file_part.get_content_type(), file_part.get_payload(decode=True))
            )
            self.send_response(200)
            self.send_header("Content-Type", "application/json")
            self.end_headers()
            self.wfile.write(b'{"success":true,"data":{"markdown":"parsed"}}')

    with ThreadingHTTPServer(("127.0.0.1", 0), Handler) as server:
        thread = Thread(target=server.serve_forever)
        thread.start()
        try:
            yield f"http://127.0.0.1:{server.server_port}", uploads
        finally:
            server.shutdown()
            thread.join()


@pytest.mark.skipif(os_name != "posix", reason="TemporaryFile uses a numeric descriptor on POSIX")
def test_parse_accepts_unnamed_temporary_file(parse_endpoint):
    url, uploads = parse_endpoint
    with TemporaryFile() as file:
        file.write(b"a short plain-text upload")
        file.seek(0)
        doc = Firecrawl(api_key="test", api_url=url).parse(file, content_type="text/plain")

    assert doc.markdown == "parsed"
    assert uploads == [("upload", "text/plain", b"a short plain-text upload")]


@pytest.mark.skipif(os_name != "posix", reason="TemporaryFile uses a numeric descriptor on POSIX")
def test_async_parse_accepts_unnamed_temporary_file(parse_endpoint):
    url, uploads = parse_endpoint
    with TemporaryFile() as file:
        file.write(b"a short plain-text upload")
        file.seek(0)
        client = AsyncFirecrawl(api_key="test", api_url=url)
        loop = asyncio.new_event_loop()
        try:
            doc = loop.run_until_complete(client.parse(file, content_type="text/plain"))
        finally:
            loop.run_until_complete(client._v2_client.async_http_client.close())
            loop.run_until_complete(loop.shutdown_asyncgens())
            loop.close()

    assert doc.markdown == "parsed"
    assert uploads == [("upload", "text/plain", b"a short plain-text upload")]


def test_parse_keeps_basename_for_named_file(parse_endpoint):
    url, uploads = parse_endpoint
    with NamedTemporaryFile(suffix=".txt") as file:
        file.write(b"named upload")
        file.seek(0)
        doc = Firecrawl(api_key="test", api_url=url).parse(file)
        expected_filename = Path(file.name).name

    assert doc.markdown == "parsed"
    assert uploads == [(expected_filename, "text/plain", b"named upload")]



def test_parse_keeps_basename_for_bytes_path(parse_endpoint, tmp_path):
    url, uploads = parse_endpoint
    path = tmp_path / "report.txt"
    path.write_bytes(b"named upload")
    with open(fsencode(path), "rb") as file:
        doc = Firecrawl(api_key="test", api_url=url).parse(file)

    assert doc.markdown == "parsed"
    assert uploads == [("report.txt", "text/plain", b"named upload")]
