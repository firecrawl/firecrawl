# Firecrawl + Inference.net Schematron Structured HTML-to-JSON Extractor

Extract schema-validated JSON from any live webpage by pairing [Firecrawl](https://firecrawl.dev) for rendered HTML scraping with [Inference.net](https://inference.net/) `inference-net/schematron-v2-turbo`, a purpose-built HTML-to-JSON extraction model exposed over an OpenAI-compatible API (`https://api.inference.net/v1`).

## Why pair Firecrawl with Schematron V2 Turbo?

- **Clean rendered HTML**: Firecrawl handles JavaScript rendering, retries, and bot protection.
- **Schema-constrained JSON output**: `inference-net/schematron-v2-turbo` supports strict `response_format` JSON schemas across a 128K-token context window.
- **Low extraction cost**: Check live token pricing and specs at [https://inference.net/models/schematron-v2-turbo/](https://inference.net/models/schematron-v2-turbo/) and [https://inference.net/models.json](https://inference.net/models.json).

## Prerequisites

- Python 3.10+
- A [Firecrawl API key](https://firecrawl.dev) (`FIRECRAWL_API_KEY`)
- An [Inference.net API key](https://inference.net/) (`INFERENCE_API_KEY`)

## Setup

```bash
cd examples/inference-net-schematron-extractor
pip install -r requirements.txt
cp .env.example .env
```

Fill in `FIRECRAWL_API_KEY` and `INFERENCE_API_KEY` inside `.env`.

## Usage

```bash
python extractor.py https://docs.firecrawl.dev/introduction
```

You can also override the model or pass a custom JSON schema file:

```bash
python extractor.py https://example.com/pricing \
  --model inference-net/schematron-v2-turbo \
  --schema schema.json
```

## Running Tests

Offline unit tests cover payload construction, environment validation, and strict JSON parsing:

```bash
pytest test_extractor.py
```
