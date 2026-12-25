<h3 align="center">
  <a name="readme-top"></a>
  <img
    src="https://raw.githubusercontent.com/firecrawl/firecrawl/main/img/firecrawl_logo.png"
    height="200"
  >
</h3>

<div align="center">
  <a href="https://github.com/firecrawl/firecrawl/blob/main/LICENSE">
    <img src="https://img.shields.io/github/license/firecrawl/firecrawl" alt="ライセンス">
  </a>
  <a href="https://pepy.tech/project/firecrawl-py">
    <img src="https://static.pepy.tech/badge/firecrawl-py" alt="ダウンロード数">
  </a>
  <a href="https://GitHub.com/firecrawl/firecrawl/graphs/contributors">
    <img src="https://img.shields.io/github/contributors/firecrawl/firecrawl.svg" alt="GitHub コントリビューター">
  </a>
  <a href="https://firecrawl.dev">
    <img src="https://img.shields.io/badge/Visit-firecrawl.dev-orange" alt="firecrawl.dev へ">
  </a>
</div>

<p align="center"><a href="README.md">English</a> · <strong>日本語</strong></p>

<div>
  <p align="center">
    <a href="https://twitter.com/firecrawl">
      <img src="https://img.shields.io/badge/Follow%20on%20X-000000?style=for-the-badge&logo=x&logoColor=white" alt="X をフォロー" />
    </a>
    <a href="https://www.linkedin.com/company/104100957">
      <img src="https://img.shields.io/badge/Follow%20on%20LinkedIn-0077B5?style=for-the-badge&logo=linkedin&logoColor=white" alt="LinkedIn をフォロー" />
    </a>
    <a href="https://discord.gg/firecrawl">
      <img src="https://img.shields.io/badge/Join%20our%20Discord-5865F2?style=for-the-badge&logo=discord&logoColor=white" alt="Discord に参加" />
    </a>
  </p>
</div>

---

# **🔥 Firecrawl**

**エージェントをより賢くするための知識インフラ。**

Firecrawl は、あなたのエージェントをウェブと、それ以外のすべてが揃うライブラリ [Alexandria](#alexandria) につなぎます。ウェブ上では、エージェントは検索し、あらゆるページを読み、そのページ上で操作できます。Alexandria では、企業の開示資料、裁判記録、研究論文などのデータプロバイダーを呼び出し、情報源から直接答えを得ます。キーは 1 つだけ。エージェントがすでに使っているツールの中で動きます。

Firecrawl は 3 つの方法で使えます。このリポジトリには Firecrawl Local とセルフホストサーバーのコード、そしてその 3 つすべてで動作する SDK が含まれています。

- **[Firecrawl Local](#firecrawl-local)。** 自分のマシンで動く単一バイナリ。クリーンな Markdown、エージェント向けの MCP サーバー、そして localhost 上の Firecrawl API。
- **[Firecrawl Cloud](#firecrawl-cloud)。** Local ができることすべてを、何も運用せずスケールで。Cloud は検索と [Alexandria](https://alexandria.firecrawl.dev) を追加します。
- **[Self-hosting](#self-hosting)。** フル機能の Firecrawl サーバーを `apps/api` から自前のインフラにデプロイ。

登録も API キーも不要です。今すぐお試しください:

```bash
npx -y firecrawl-cli@latest scrape https://firecrawl.dev
```

_Pst. ねえ、そこのあなた、スターを付けてみませんか :)_

<a href="https://github.com/firecrawl/firecrawl">
  <img src="https://img.shields.io/github/stars/firecrawl/firecrawl.svg?style=social&label=Star&maxAge=2592000" alt="GitHub スター">
</a>

---

## Firecrawl Cloud

Firecrawl Cloud は、Firecrawl Local ができることすべてを、ブラウザやマシンを自分で管理することなくスケールで実行します。さらに検索、[Alexandria](#alexandria)、Interact、Agent を 1 つの API で追加します。

- **本物のウェブで動きます。** JavaScript を多用するページや動的なアプリにも対応します。
- **高速です。** リアルタイムの AI エージェントのために作られています。
- **情報源から。** [Alexandria](#alexandria) があれば、エージェントは企業の開示資料、裁判記録、研究論文などのデータプロバイダーを呼び出せます。
- **クリーンな Markdown または構造化データ。** スクリーンショットなども加わり、AI エージェントのトークン消費を抑えます。

[Firecrawl Keyless](https://www.firecrawl.dev/blog/firecrawl-keyless-launch) は、API キーも登録もなしで MCP、CLI、API を利用でき、IP アドレスごとに 1 日あたりの上限があります。無料アカウントにすると月 1,000 クレジットが追加されます。API キーを使うには [firecrawl.dev](https://firecrawl.dev) でサインアップし、[playground](https://firecrawl.dev/playground) でお試しください。

### Search

ウェブを検索し、検索結果から全文コンテンツを取得します。

```python
from firecrawl import Firecrawl

app = Firecrawl(api_key="fc-YOUR_API_KEY")

search_result = app.search("firecrawl", limit=5)
```

<details>
<summary><b>Node.js / cURL / CLI</b></summary>

**Node.js**

```javascript
import { Firecrawl } from 'firecrawl';

const app = new Firecrawl({apiKey: "fc-YOUR_API_KEY"});

app.search("firecrawl", { limit: 5 })
```

**cURL**

```bash
curl -X POST 'https://api.firecrawl.dev/v2/search' \
-H 'Authorization: Bearer fc-YOUR_API_KEY' \
-H 'Content-Type: application/json' \
-d '{
  "query": "firecrawl",
  "limit": 5
}'
```

**CLI**

```bash
firecrawl search "firecrawl" --limit 5
```
</details>

```json
[
  {
    "url": "https://firecrawl.dev",
    "title": "Firecrawl",
    "markdown": "Turn websites into..."
  },
  {
    "url": "https://docs.firecrawl.dev",
    "title": "Firecrawl Docs",
    "markdown": "# Getting Started..."
  }
]
```

### Scrape

あらゆるページからクリーンな Markdown、構造化 JSON、スクリーンショットなどを取得します。

```python
from firecrawl import Firecrawl

app = Firecrawl(api_key="fc-YOUR_API_KEY")

result = app.scrape('firecrawl.dev')
```

<details>
<summary><b>Node.js / cURL / CLI</b></summary>

**Node.js**

```javascript
import { Firecrawl } from 'firecrawl';

const app = new Firecrawl({ apiKey: "fc-YOUR_API_KEY" });

app.scrape('firecrawl.dev')
```

**cURL**

```bash
curl -X POST 'https://api.firecrawl.dev/v2/scrape' \
-H 'Authorization: Bearer fc-YOUR_API_KEY' \
-H 'Content-Type: application/json' \
-d '{
  "url": "firecrawl.dev"
}'
```

**CLI**

```bash
firecrawl scrape https://firecrawl.dev
firecrawl https://firecrawl.dev --only-main-content
```
</details>

```
# Firecrawl

Firecrawl helps AI agents search, scrape, and interact with the web.

## Features
- Search: Find information across the web
- Scrape: Clean data from any page
- Interact: Click, navigate, and operate pages
- Agent: Autonomous data gathering
```

### Interact

ページをスクレイプし、AI プロンプトまたはコードでそのページを操作します。

```python
from firecrawl import Firecrawl

app = Firecrawl(api_key="fc-YOUR_API_KEY")

result = app.scrape("https://amazon.com")
scrape_id = result.metadata.scrape_id

app.interact(scrape_id, prompt="Search for 'mechanical keyboard'")
app.interact(scrape_id, prompt="Click the first result")
```

<details>
<summary><b>Node.js / cURL / CLI</b></summary>

**Node.js**

```javascript
import { Firecrawl } from 'firecrawl';

const app = new Firecrawl({apiKey: "fc-YOUR_API_KEY"});

const result = await app.scrape("https://amazon.com");

await app.interact(result.metadata.scrapeId, {
  prompt: "Search for 'mechanical keyboard'"
});
await app.interact(result.metadata.scrapeId, {
  prompt: "Click the first result"
});
```

**cURL**

```bash
# 1. Scrape the page
curl -X POST 'https://api.firecrawl.dev/v2/scrape' \
-H 'Authorization: Bearer fc-YOUR_API_KEY' \
-H 'Content-Type: application/json' \
-d '{"url": "https://amazon.com"}'

# 2. Interact with the page (use scrapeId from step 1)
curl -X POST 'https://api.firecrawl.dev/v2/scrape/SCRAPE_ID/interact' \
-H 'Authorization: Bearer fc-YOUR_API_KEY' \
-H 'Content-Type: application/json' \
-d '{"prompt": "Search for mechanical keyboard"}'
```

**CLI**

```bash
firecrawl scrape https://amazon.com
firecrawl interact exec --prompt "Search for 'mechanical keyboard'"
firecrawl interact exec --prompt "Click the first result"
```
</details>

```json
{
  "success": true,
  "output": "Keyboard available at $100",
  "liveViewUrl": "https://liveview.firecrawl.dev/..."
}
```

### Agent

必要なものを伝えるだけで、AI エージェントが URL を必要とせずに検索し、移動し、取得します。

```bash
curl -X POST 'https://api.firecrawl.dev/v2/agent' \
  -H 'Authorization: Bearer fc-YOUR_API_KEY' \
  -H 'Content-Type: application/json' \
  -d '{
    "prompt": "Find the pricing plans for Notion"
  }'
```

```json
{
  "success": true,
  "data": {
    "result": "Notion offers the following pricing plans:\n\n1. Free - $0/month...\n2. Plus - $10/seat/month...\n3. Business - $18/seat/month...",
    "sources": ["https://www.notion.so/pricing"]
  }
}
```

スキーマを渡すと、構造化データが返ります。

```python
from firecrawl import Firecrawl
from pydantic import BaseModel, Field
from typing import List, Optional

app = Firecrawl(api_key="fc-YOUR_API_KEY")

class Founder(BaseModel):
    name: str = Field(description="Full name of the founder")
    role: Optional[str] = Field(None, description="Role or position")

class FoundersSchema(BaseModel):
    founders: List[Founder] = Field(description="List of founders")

result = app.agent(
    prompt="Find the founders of Firecrawl",
    schema=FoundersSchema
)

print(result.data)
```

[Agent のドキュメント](https://docs.firecrawl.dev/features/agent) では、開始 URL、effort レベル、`spark-2` モデルについて説明しています。

### Crawl

ウェブサイト全体をクロールし、すべてのページからコンテンツを取得します。

```bash
curl -X POST 'https://api.firecrawl.dev/v2/crawl' \
  -H 'Authorization: Bearer fc-YOUR_API_KEY' \
  -H 'Content-Type: application/json' \
  -d '{
    "url": "https://docs.firecrawl.dev",
    "limit": 100,
    "scrapeOptions": {
      "formats": ["markdown"]
    }
  }'
```

ジョブ ID が返り、[SDK](#sdks) がクロール完了まで代わりにポーリングします。

```json
{
  "success": true,
  "id": "123-456-789",
  "url": "https://api.firecrawl.dev/v2/crawl/123-456-789"
}
```

### Map

ウェブサイト上のすべての URL を即座に見つけます。

```python
from firecrawl import Firecrawl

app = Firecrawl(api_key="fc-YOUR_API_KEY")

result = app.map("https://firecrawl.dev", search="pricing")
# Returns URLs ordered by relevance to "pricing"
```

### Batch Scrape

複数の URL を一度にスクレイプします。

```python
from firecrawl import Firecrawl

app = Firecrawl(api_key="fc-YOUR_API_KEY")

job = app.batch_scrape([
    "https://firecrawl.dev",
    "https://docs.firecrawl.dev",
    "https://firecrawl.dev/pricing"
], formats=["markdown"])

for doc in job.data:
    print(doc.metadata.source_url)
```

### Alexandria

[Firecrawl Alexandria](https://alexandria.firecrawl.dev) は、エージェントが呼び出せるデータプロバイダーのライブラリです。Firecrawl Cloud で利用できます。最良の答えは、企業の開示資料、裁判所の判断、研究論文、フライトのリアルタイムな運航状況など、たいてい情報源そのものにあります。そこでエージェントは、その情報を扱ったページではなく情報源へ直接向かい、すべての答えがどこから来たのかを示します。データプロバイダーは、エージェントがそのデータを使うと報酬を受け取ります。すべては、すでにお持ちの Firecrawl のアカウント、キー、クレジットで動きます。Firecrawl プラグインや MCP をすでに使っていますか？ それなら Alexandria もすでにあります。

エージェントはデータツールを見つけ、その入力と価格を確認してから実行します。ツールの発見は無料で、実行するとそのツールに記載されたクレジットを消費します。[alexandria.firecrawl.dev](https://alexandria.firecrawl.dev) から AI エージェントにインストールするか、CLI、MCP、SDK、API での使い方については [Alexandria のドキュメント](https://docs.firecrawl.dev/features/alexandria) をご覧ください。Firecrawl Local でも、`firecrawl-local login` でサインインすれば Alexandria を使えるようになります。

### AI エージェントを接続する

Firecrawl CLI なら、1 つのコマンドで AI エージェントに Cloud のすべてのツールを追加できます。[Claude Code](https://claude.ai/code)、[Antigravity](https://antigravity.google)、[OpenCode](https://opencode.ai) などに対応しているので、インストールしたらエージェントを再起動してください。

```bash
npx -y firecrawl-cli@latest init --all --browser
```

どの MCP クライアントも、この設定で接続できます。

```json
{
  "mcpServers": {
    "firecrawl-mcp": {
      "command": "npx",
      "args": ["-y", "firecrawl-mcp"],
      "env": {
        "FIRECRAWL_API_KEY": "fc-YOUR_API_KEY"
      }
    }
  }
}
```

AI エージェントは、オンボーディングスキルを取得することで、ユーザーのサインアップと API キーの取得を行えます。

```bash
curl -s https://firecrawl.dev/agent-onboarding/SKILL.md
```

すべてのコマンドについては [スキルと CLI のドキュメント](https://docs.firecrawl.dev/sdks/cli) を、MCP については [firecrawl-mcp-server](https://github.com/firecrawl/firecrawl-mcp-server) をご覧ください。

### SDKs

SDK は Firecrawl のすべての機能をカバーし、非同期ジョブのポーリングも代わりに行います。Firecrawl Cloud と、API URL を `http://localhost:3002` に設定すれば Firecrawl Local でも動作します。

#### Python

```bash
pip install firecrawl
```

```python
from firecrawl import Firecrawl

app = Firecrawl(api_key="fc-YOUR_API_KEY")

# Scrape a single URL
doc = app.scrape("https://firecrawl.dev", formats=["markdown"])
print(doc.markdown)

# Use the Agent for autonomous data gathering
result = app.agent(prompt="Find the founders of Stripe")
print(result.data)

# Crawl a website (automatically waits for completion)
docs = app.crawl("https://docs.firecrawl.dev", limit=50)
for doc in docs.data:
    print(doc.metadata.source_url, doc.markdown[:100])

# Search the web
results = app.search("best AI data tools 2024", limit=10)
print(results)
```

#### Node.js

```bash
npm install firecrawl
```

```javascript
import { Firecrawl } from 'firecrawl';

const app = new Firecrawl({ apiKey: 'fc-YOUR_API_KEY' });

// Scrape a single URL
const doc = await app.scrape('https://firecrawl.dev', { formats: ['markdown'] });
console.log(doc.markdown);

// Use the Agent for autonomous data gathering
const result = await app.agent({ prompt: 'Find the founders of Stripe' });
console.log(result.data);

// Crawl a website (automatically waits for completion)
const docs = await app.crawl('https://docs.firecrawl.dev', { limit: 50 });
docs.data.forEach(doc => {
    console.log(doc.metadata.sourceURL, doc.markdown.substring(0, 100));
});

// Search the web
const results = await app.search('best AI data tools 2024', { limit: 10 });
results.data.web.forEach(result => {
    console.log(`${result.title}: ${result.url}`);
});
```

#### その他の言語

| 言語 | インストール | ガイド |
|----------|---------|-------|
| Go | `go get github.com/firecrawl/firecrawl/apps/go-sdk` | [Go SDK](https://docs.firecrawl.dev/sdks/go) |
| Java | `com.firecrawl:firecrawl-java`（Maven Central より）| [Java SDK](https://docs.firecrawl.dev/sdks/java) |
| Rust | `cargo add firecrawl` | [Rust SDK](https://docs.firecrawl.dev/sdks/rust) |
| Ruby | `gem install firecrawl-sdk` | [Ruby SDK](https://docs.firecrawl.dev/sdks/ruby) |
| .NET | `dotnet add package firecrawl-sdk` | [.NET SDK](https://docs.firecrawl.dev/sdks/dotnet) |
| PHP | `composer require firecrawl/firecrawl-sdk` | [PHP SDK](https://docs.firecrawl.dev/sdks/php) |
| Elixir | `{:firecrawl, "~> 1.0"}`（`mix.exs` に記載） | [Elixir SDK](https://docs.firecrawl.dev/sdks/elixir) |

### インテグレーション

**AI エージェントとツール**
- [Firecrawl Skills カタログ](https://github.com/firecrawl/skills)、`npx skills add firecrawl/skills` でインストール
- [Firecrawl CLI](https://docs.firecrawl.dev/sdks/cli)
- [Firecrawl MCP](https://github.com/firecrawl/firecrawl-mcp-server)

Firecrawl をプロダクトコードに組み込むためのビルドスキルは、このリポジトリの [`skills/`](./skills) にあり、CI がカタログへミラーしています。スキルを貢献する場合は、CLI スキル（リサーチスキルと開発者インデックススキルを含む）は [`firecrawl/cli`](https://github.com/firecrawl/cli) へ、ビルドスキルと SDK スキルはこのリポジトリの `skills/` フォルダへ、ワークフロースキルは [`firecrawl/firecrawl-workflows`](https://github.com/firecrawl/firecrawl-workflows) へ送ってください。[`firecrawl/skills`](https://github.com/firecrawl/skills) のカタログは読み取り専用なので、直接 PR を開かないでください。

**プラットフォーム**
- [Lovable](https://docs.lovable.dev/integrations/firecrawl)
- [Zapier](https://zapier.com/apps/firecrawl/integrations)
- [n8n](https://n8n.io/integrations/firecrawl/)

[すべてのインテグレーションを見る →](https://www.firecrawl.dev/integrations)

**お気に入りのツールが見当たりませんか？** [Issue を開いて](https://github.com/firecrawl/firecrawl/issues) お知らせください！

### リソース

- [ドキュメント](https://docs.firecrawl.dev)
- [API リファレンス](https://docs.firecrawl.dev/api-reference/introduction)
- [Playground](https://firecrawl.dev/playground)
- [チェンジログ](https://firecrawl.dev/changelog)

---

## Firecrawl Local

[Firecrawl Local](apps/local) は、データベースもキューもコンテナも使わずに、自分のマシンからスクレイプ、クロール、マップを行い、AI エージェントが検索や Alexandria を必要とするときは Firecrawl Cloud にアクセスします。crates.io からインストールできます。Rust と C コンパイラが必要で、macOS では `xcode-select --install`、Debian や Ubuntu では `build-essential` をインストールしてください。

```bash
cargo install firecrawl-local
```

Rust をお持ちでない場合でも、[Firecrawl Cloud](#firecrawl-cloud) ならビルドするものがなく、登録も不要で同じスクレイプを実行できます。

```bash
npx -y firecrawl-cli@latest scrape https://firecrawl.dev
```

ページをスクレイプして Markdown を出力します。

```bash
firecrawl-local scrape https://firecrawl.dev --markdown
```

サイトをクロールし、ページごとに 1 つの Markdown ファイルを保存します。

```bash
firecrawl-local crawl https://docs.firecrawl.dev --limit 50 --out ./pages
```

サイト上のすべての URL を一覧表示します。

```bash
firecrawl-local map https://firecrawl.dev
```

JavaScript が必要なページは、すでにマシンにある Chrome または Chromium でレンダリングされ、PDF や Office ドキュメントもローカルで解析されます。ブラウザがない場合でも静的なページは動作し、ブラウザが必要だったページは警告とともに返されます。

### AI エージェントに追加する

`init` はマシン上の Claude Code、Claude Desktop、Cursor、Windsurf、Gemini CLI、Codex を見つけ、それぞれに Firecrawl Local を MCP サーバーとして追加します。設定ファイルはすべて先にバックアップされ、MCP サーバー自体には Node.js 22 以降が必要です。

```bash
firecrawl-local init
```

その後、AI ツールを再起動してください。scrape、crawl、map、batch scrape の各ツールはマシン上で動き、それ以外の Firecrawl ツールは Firecrawl Cloud に送られます。

### Firecrawl API を localhost で動かす

`serve` は Firecrawl v2 API をポート 3002 で提供するので、Firecrawl 向けに書かれたコードがそのまま動き、ローカルのルートには API キーが不要です。

```bash
firecrawl-local serve
```

API URL を設定するだけで、どの Firecrawl SDK もそこに向けられます。

```python
from firecrawl import Firecrawl

app = Firecrawl(api_url="http://localhost:3002")
print(app.scrape("https://firecrawl.dev").markdown)
```

[Firecrawl Local README](apps/local) では、すべてのコマンドとオプション、`serve` のセキュリティ上のデフォルト、Docker での実行方法を説明しています。構造化 JSON、Interact、Agent、あるいは 1 台を超えるスケールが必要になったら [Firecrawl Cloud](#firecrawl-cloud) へ移行してください。

---

## どこで何が動くか

| 機能 | Firecrawl Local | Firecrawl Cloud |
|---------|-----------------|-----------------|
| [Scrape](#scrape) | Markdown、HTML、生の HTML、リンク | 構造化 JSON、要約、スクリーンショット、ブラウザ操作を追加 |
| [Crawl](#crawl)、[Map](#map)、[Batch Scrape](#batch-scrape) | ✅ | ✅ |
| PDF と Office ドキュメント | ✅ | ✅、加えてアップロードファイル向けの [Parse](https://docs.firecrawl.dev/features/parse) |
| [Search](#search) | Firecrawl Cloud 経由、アカウント不要 | ✅ |
| [Alexandria](#alexandria) | `firecrawl-local login` 後に Firecrawl Cloud 経由 | ✅ |
| [Interact](#interact)、[Agent](#agent)、[Monitor](https://docs.firecrawl.dev/features/monitoring) | | ✅ |

スクレイピング、クロール、マップはマシン上で動きます。デフォルトでは、ローカルで読み込めなかった単一ページのスクレイプは代わりに Firecrawl Cloud が取得し、結果に `"source": "firecrawl-cloud"` と記されます。Cloud への呼び出しはアカウントなしでも回数制限付きで動作し、`firecrawl-local login` を使うと自分の Firecrawl アカウントで利用できます。すべてをマシン上で完結させたい場合は `FIRECRAWL_CLOUD=off` を設定してください。Cloud へのアクセスを無効にすると、ローカルで読み込めないページ、Search、Alexandria は利用できなくなります（Cloud 専用のリクエストは 403 を返します）。

---

## Self-hosting

![オープンソースと Cloud の比較](https://raw.githubusercontent.com/firecrawl/firecrawl/main/img/open-source-cloud.png)

[Firecrawl Local](#firecrawl-local) は、Firecrawl を自分で動かす最も簡単な方法です。独自のキュー、ワーカー、データベースを備えたフル機能の Firecrawl サーバーが必要な場合も、それはこのリポジトリにあり、自前のインフラで動かせます。自分では何も動かしたくない場合は、[Firecrawl Cloud](#firecrawl-cloud) がセットアップ不要ですべての機能を提供します。

サーバーは Redis、PostgreSQL、ブラウザサービスと一緒に Docker Compose で動きます。[セルフホスティングガイド](https://docs.firecrawl.dev/contributing/self-host) が、チェックアウトから最初のスクレイプまで案内します。

[SELF_HOST.md](SELF_HOST.md) にはチェックアウトしたリビジョンでのサービスと設定が載っています。より大きなデプロイは [Kubernetes マニフェスト](examples/kubernetes/cluster-install) や [Helm チャート](examples/kubernetes/firecrawl-helm) から始められます。Alexandria は Firecrawl Cloud 上で動くため、セルフホストサーバーには含まれません。

---

## コントリビューション

Firecrawl がオープンソースなのは、エージェントが依存するインフラはオープンであるべきだと考えているからです。Issue も Pull Request も歓迎します。Issue や Pull Request を投稿する前に [コントリビューションガイド](https://github.com/firecrawl/firecrawl/blob/main/CONTRIBUTING.md) をお読みください。

### コントリビューター

<a href="https://github.com/firecrawl/firecrawl/graphs/contributors">
  <img alt="contributors" src="https://contrib.rocks/image?repo=firecrawl/firecrawl"/>
</a>

---

## ライセンス

このプロジェクトは主に GNU Affero General Public License v3.0（AGPL-3.0）の下でライセンスされています。SDK と一部の UI コンポーネントは MIT License の下でライセンスされています。詳細は各ディレクトリの LICENSE ファイルをご覧ください。

---

**スクレイピングを行う際に各ウェブサイトのポリシーを尊重することは、エンドユーザーの単独の責任です。** ユーザーは適用されるプライバシーポリシーと利用規約を守ることを推奨します。Firecrawl はデフォルトで robots.txt の指示を尊重します。Firecrawl を利用することで、これらの条件に同意したものとみなされます。

<p align="right" style="font-size: 14px; color: #555; margin-top: 20px;">
  <a href="#readme-top" style="text-decoration: none; color: #007bff; font-weight: bold;">
    ↑ トップへ戻る ↑
  </a>
</p>
