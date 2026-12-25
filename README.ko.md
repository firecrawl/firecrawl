# Firecrawl

> [!NOTE]
> 이 문서는 한국어 요약본입니다. 최신 정보와 전체 내용은 [English README](README.md)를 참조하세요.

[English](README.md) | [한국어](README.ko.md)

Firecrawl은 모든 웹사이트를 크롤링하여 LLM이 사용하기 적합한 깨끗한 마크다운(Markdown) 또는 구조화된 데이터로 변환해주는 API입니다.

## 개요

Firecrawl은 AI 에이전트를 위한 지식 인프라입니다. 에이전트를 웹과 Alexandria (Firecrawl Cloud 전용)(Firecrawl의 방대한 데이터 라이브러리)에 연결하여, 에이전트가 웹사이트를 검색하고 모든 페이지를 읽으며 상호작용할 수 있도록 돕습니다. 하나의 API 키로 모든 기능을 사용할 수 있으며, 기존에 사용하던 도구들과 쉽게 통합됩니다.

## 주요 기능

### 1. 스크래핑 (Scrape)
단일 URL의 콘텐츠를 깨끗한 마크다운 또는 HTML로 변환합니다.
- **자바스크립트 렌더링**: 동적 콘텐츠가 포함된 페이지도 완벽하게 처리합니다.
- **문서 파싱**: PDF, DOCX 등 다양한 문서 형식을 지원합니다.
- **비디오 추출**: YouTube, TikTok 등의 비디오 URL에서 비디오 파일을 추출합니다.
- **특수 형식**: 제품 정보(`product`)나 메뉴(`menu`) 정보를 결정론적으로 추출합니다.

### 2. 크롤링 (Crawl)
웹사이트의 모든 페이지를 재귀적으로 탐색하여 콘텐츠를 추출합니다.
- **비동기 작업**: 대규모 크롤링 작업을 시작하고 상태를 폴링할 수 있습니다.
- **유연한 설정**: 하위 경로 제외, 최대 페이지 수 제한 등을 설정할 수 있습니다.

### 3. 맵 (Map)
웹사이트의 모든 URL 목록을 생성하여 사이트 구조를 파악합니다. 사이트맵을 활용하거나 서브도메인을 포함할 수 있습니다.

### 4. 구조화된 데이터 추출 (Extract)
LLM을 사용하여 웹 페이지에서 원하는 정보를 구조화된 형식으로 추출합니다. Zod 스키마를 지원하여 데이터의 정확성을 보장합니다.

### 5. 검색 (Search)
웹을 검색하고 결과를 즉시 스크래핑합니다.
- **카테고리 검색**: 뉴스, 이미지, 개발자 문서, 정부 문서 등 특정 분야에 특화된 검색을 지원합니다.
- **Alexandria**: 기업 공시, 법원 기록, 연구 논문 등 방대한 소스에서 답변을 찾습니다.

## SDK 설치

Firecrawl은 다양한 프로그래밍 언어를 위한 SDK를 제공합니다.

- **Python**: `pip install firecrawl-py`
- **Node.js**: `npm install firecrawl`
- **Go**: `go get github.com/firecrawl/firecrawl/apps/go-sdk`
- **Rust**: `cargo add firecrawl`

## 사용 예시 (JavaScript)

```js
import { Firecrawl } from 'firecrawl';

const app = new Firecrawl({ apiKey: 'fc-YOUR_API_KEY' });

// 웹사이트 스크래핑
const scrapeResponse = await app.scrape('https://firecrawl.dev', {
  formats: ['markdown', 'html'],
});
console.log(scrapeResponse);

// 웹사이트 크롤링
const crawlResponse = await app.crawl('https://firecrawl.dev', {
  limit: 100,
  scrapeOptions: { formats: ['markdown', 'html'] },
});
console.log(crawlResponse);
```

## 자가 호스팅 (Self-Hosting)

Firecrawl은 오픈 소스이며 Docker를 사용하여 직접 호스팅할 수 있습니다.

```bash
git clone https://github.com/mendableai/firecrawl.git
cd firecrawl
cp .env.example .env
docker-compose up
```

자세한 내용은 [SELF_HOST.md](SELF_HOST.md)를 참조하세요.

## 기여하기

Firecrawl은 커뮤니티의 기여로 성장합니다. 버그 보고, 기능 제안, 풀 리퀘스트는 언제나 환영합니다. 자세한 내용은 [CONTRIBUTING.md](CONTRIBUTING.md)를 참조하세요.

## 라이선스

Firecrawl은 AGPL-3.0 라이선스에 따라 라이선스가 부여됩니다.