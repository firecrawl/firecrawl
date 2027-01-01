# Firecrawl + Claude-Mem Persistent Research Example

Pair [Firecrawl](https://firecrawl.dev) live web scraping with [Claude-Mem](https://github.com/thedotmack/claude-mem) local persistent memory so research scripts and agents retain findings across sessions instead of re-scraping the same pages.

## How it works

1. **Recall first** — queries your local Claude-Mem worker (`GET /api/search`) for existing notes on the topic.
2. **Scrape live context** — fetches clean Markdown for the target URL using the Firecrawl Python SDK.
3. **Persist with attribution** — stores the distilled excerpt and source URL in Claude-Mem (`POST /api/memory/save`) scoped to your project.

## Prerequisites

- Python 3.10+
- Node.js 20.19+ (or 22.12+) and [Bun](https://bun.sh) for the local Claude-Mem worker
- A Firecrawl API key from [firecrawl.dev/app/api-keys](https://www.firecrawl.dev/app/api-keys)

No API key is required for local Claude-Mem.

## Setup

1. Start the local Claude-Mem worker (defaults to `http://127.0.0.1:<37700 + uid % 100>`, or `CLAUDE_MEM_WORKER_PORT` in `~/.claude-mem/settings.json`):

```bash
npx -y claude-mem@17.18.1 start
```

2. Install Python dependencies and configure environment variables (`research_agent.py` loads a local `.env` file automatically):

```bash
pip install -r requirements.txt
cp .env.example .env
export FIRECRAWL_API_KEY="fc-your-api-key"
```

## Usage

Scrape a page and save the findings to Claude-Mem:

```bash
python3 research_agent.py \
  --url https://docs.firecrawl.dev/mcp-server \
  --topic "firecrawl mcp server"
```

Recall saved research in a later session without calling Firecrawl again:

```bash
python3 research_agent.py --recall "firecrawl mcp server"
```

Optional flags:

- `--project` — project namespace in Claude-Mem (default: `$CLAUDE_MEM_PROJECT` or `firecrawl-research`)
- `--claude-mem-url` — worker URL (default: `CLAUDE_MEM_WORKER_URL` or `CLAUDE_MEM_WORKER_PORT` from env / `~/.claude-mem/settings.json`, or `http://127.0.0.1:<37700 + uid % 100>`; must be `https://` or loopback `http://`)
- `--limit` — maximum memory results to return (default: `5`)
- `--max-chars` — maximum Markdown characters to persist per scrape (`>= 0`, default: `2000`)

## Running tests

The included unit tests use Python's standard library and an ephemeral local mock server (no API key or network access required):

```bash
python3 -m unittest discover -s . -v
```

## Using over MCP

To connect both servers directly inside an MCP client (Claude Code, Cursor, OpenCode, DeepChat, etc.):

```json
{
  "mcpServers": {
    "firecrawl": {
      "command": "npx",
      "args": ["-y", "firecrawl-mcp"],
      "env": {
        "FIRECRAWL_API_KEY": "fc-YOUR-API-KEY"
      }
    },
    "claude-mem": {
      "command": "npx",
      "args": ["-y", "claude-mem@17.18.1", "mcp"]
    }
  }
}
```

## Related links

- [Firecrawl Documentation](https://docs.firecrawl.dev)
- [Claude-Mem on GitHub](https://github.com/thedotmack/claude-mem)
