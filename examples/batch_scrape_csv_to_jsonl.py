import csv
import hashlib
import json
import os
import time
from firecrawl import FirecrawlClient

# Configuration
CSV_FILE = 'urls.csv'
JSONL_FILE = 'output.jsonl'
URL_COLUMN = 'url'
FIRECRAWL_API_KEY = os.getenv('FIRECRAWL_API_KEY')

# Initialize Firecrawl client
client = FirecrawlClient(api_key=FIRECRAWL_API_KEY)

def normalize_url(url):
    # Simple URL normalization (e.g., remove trailing slashes)
    return url.rstrip('/')

def content_hash(content):
    # Generate a hash of the content
    return hashlib.sha256(content.encode('utf-8')).hexdigest()

def scrape_url(url):
    try:
        response = client.scrape(url)
        if response.status_code == 200:
            markdown = response.text
            final_url = response.url
            title = response.title
            return {
                'url': url,
                'final_url': final_url,
                'title': title,
                'markdown': markdown,
                'scraped_at': time.strftime('%Y-%m-%dT%H:%M:%SZ'),
                'status': 'success'
            }
        else:
            return {
                'url': url,
                'status': f'failure (HTTP {response.status_code})'
            }
    except Exception as e:
        return {
            'url': url,
            'status': f'failure ({str(e)})'
        }

def main():
    seen = set()
    succeeded = 0
    failed = 0
    duplicates = 0
    with open(CSV_FILE, newline='') as csvfile:
        reader = csv.DictReader(csvfile)
        for row in reader:
            url = row[URL_COLUMN]
            normalized_url = normalize_url(url)
            if normalized_url in seen:
                duplicates += 1
                continue
            result = scrape_url(url)
            if result['status'] == 'success':
                content = result['markdown']
                hash = content_hash(content)
                if hash in seen:
                    duplicates += 1
                else:
                    seen.add(normalized_url)
                    seen.add(hash)
                    with open(JSONL_FILE, 'a') as jsonlfile:
                        jsonlfile.write(json.dumps(result) + '\n')
                    succeeded += 1
            else:
                failed += 1
    print(f'Succeeded: {succeeded}, Failed: {failed}, Duplicates skipped: {duplicates}')

if __name__ == '__main__':
    main()
