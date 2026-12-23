# Firecrawl

[English](README.md) | [繁體中文](README.zh-TW.md)

[English](README.md) | 繁體中文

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

## 開始使用

您可以選擇使用我們的雲端服務或自行託管。

### Firecrawl Cloud

最簡單的開始方式是使用我們的雲端服務。您可以在 [firecrawl.dev](https://firecrawl.dev) 註冊一個免費帳戶。

### 自行託管 (本地運行)

如果您想在本地運行 Firecrawl，可以參考 [SELF_HOST.md](SELF_HOST.md) 指南。

```bash
git clone https://github.com/mendableai/firecrawl.git
cd firecrawl
cp .env.example .env
docker-compose up
```

## SDKs

### JavaScript SDK

安裝：
```bash
npm install firecrawl
```

用法：
```javascript
import Firecrawl from 'firecrawl';

const app = new Firecrawl({
  apiKey: "YOUR_API_KEY"
});

// 抓取網站
const scrapeResult = await app.scrape('https://example.com');

if (!scrapeResult.success) {
  throw new Error(`抓取失敗：${scrapeResult.error}`)
}

console.log(scrapeResult);
```

### Python SDK

安裝：
```bash
pip install firecrawl
```

用法：
```python
from firecrawl import Firecrawl

app = Firecrawl(api_key='YOUR_API_KEY')

# 抓取網站
scrape_result = app.scrape('https://example.com')
print(scrape_result)
```

## API

您也可以直接使用我們的 API。

```bash
curl -X POST https://api.firecrawl.dev/v2/scrape \
    -H 'Content-Type: application/json' \
    -H 'Authorization: Bearer YOUR_API_KEY' \
    -d '{
      "url": "https://example.com"
    }'
```

## 文檔

有關詳細文檔，請訪問 [docs.firecrawl.dev](https://docs.firecrawl.dev)。

## 貢獻

我們歡迎貢獻！有關詳細信息，請參閱我們的 [貢獻指南](CONTRIBUTING.md)。

## 許可證

本存儲庫主要採用 AGPL-3.0 許可證。然而，SDK（包括 Python 和 JavaScript SDK）以及某些 UI 組件是在 MIT 許可證下發布的。有關詳細信息，請參閱 [LICENSE](LICENSE) 文件。