# Playwright Scrape API

This is a simple web scraping service built with Express and Playwright.

## Features

- Scrapes HTML content from specified URLs.
- Blocks requests to known ad-serving domains.
- Blocks media files to reduce bandwidth usage.
- Uses random user-agent strings to avoid detection.
- Strategy to ensure the page is fully rendered.

## Install
```bash
npm install
npx playwright install
```

## RUN
```bash
npm run build
npm start
```
OR
```bash
npm run dev
```

## Running outside Docker

Two optional environment variables help when the service runs directly on a host:

- `CHROMIUM_PATH`: a Chromium to use instead of the browser from `npx playwright install` (which you can then skip), for platforms where Playwright's browser builds don't run, such as Alpine Linux. For example `CHROMIUM_PATH=/usr/bin/chromium`.
- `LISTEN_HOST`: the address to listen on, for example `127.0.0.1`. When it is unset, the service listens on all addresses, which the Docker setup relies on.

## USE

```bash
curl -X POST http://localhost:3000/scrape \
-H "Content-Type: application/json" \
-d '{
  "url": "https://example.com",
  "wait_after_load": 1000,
  "timeout": 15000,
  "headers": {
    "Custom-Header": "value"
  },
  "check_selector": "#content"
}'
```

## USING WITH FIRECRAWL

Add `PLAYWRIGHT_MICROSERVICE_URL=http://localhost:3003/scrape` to `/apps/api/.env` to configure the API to use this Playwright microservice for scraping operations.
