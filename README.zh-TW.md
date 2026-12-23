# Firecrawl

Firecrawl 是一個網頁抓取和提取服務，能將整個網站轉換為乾淨、有組織的數據。它是為了成為從網絡提取數據最可靠和可擴展的方式而構建的。

## 功能

- **網頁抓取**：透過簡單的 API 調用抓取任何網站。
- **內容提取**：從網站中提取結構化數據。
- **批次處理**：並行處理多個 URL。
- **代理支持**：內建代理支持以避免 IP 封鎖。
- **自定義提取**：定義自定義提取模式。
- **網站爬蟲**：爬取整個網站或網站地圖。
- **搜索**：使用我們的搜索 API 搜索網絡。
- **AI 驅動**：使用 AI 提取和總結內容。

## 快速開始

### 安裝

```bash
npm install firecrawl-js
```

### 基本用法

```javascript
import { Firecrawl } from 'firecrawl-js';

const client = new Firecrawl({ apiKey: 'your-api-key' });

// 抓取單個 URL
const scrapeResult = await client.scrapeUrl('https://example.com');
console.log(scrapeResult.data);

// 爬取網站
const crawlResult = await client.crawlUrl('https://example.com', {
  limit: 100,
  includePaths: ['/blog', '/products'],
});
console.log(crawlResult.data);
```

### Python SDK

```bash
pip install firecrawl-python
```

```python
from firecrawl import FirecrawlClient

client = FirecrawlClient(api_key='your-api-key')

# 抓取單個 URL
scrape_result = client.scrape_url('https://example.com')
print(scrape_result['data'])

# 爬取網站
crawl_result = client.crawl_url('https://example.com', {
  'limit': 100,
  'include_paths': ['/blog', '/products'],
})
print(crawl_result['data'])
```

## 文檔

有關詳細文檔，請訪問[我們的文檔網站](https://docs.firecrawl.dev)。

## 貢獻

我們歡迎貢獻！有關詳細信息，請參閱我們的[貢獻指南](CONTRIBUTING.md)。

## 許可證

本項目根據 MIT 許可證授權 - 有關詳細信息，請參閱 [LICENSE](LICENSE) 文件。