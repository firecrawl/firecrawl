from firecrawl.v2.types import Document
from firecrawl.v2.utils.normalize import normalize_document_input


class TestProxyUsed:
    def test_document_accepts_none_proxy_used_from_self_hosted_response(self):
        raw = {
            "markdown": "# Example",
            "metadata": {"proxyUsed": "none", "statusCode": 200},
        }

        doc = Document(**normalize_document_input(raw))

        assert doc.metadata is not None
        assert doc.metadata.proxy_used == "none"
        assert doc.metadata_dict["proxy_used"] == "none"

    def test_document_keeps_basic_and_stealth_proxy_used(self):
        for value in ("basic", "stealth"):
            raw = {"markdown": "# Example", "metadata": {"proxyUsed": value}}

            doc = Document(**normalize_document_input(raw))

            assert doc.metadata is not None
            assert doc.metadata.proxy_used == value
