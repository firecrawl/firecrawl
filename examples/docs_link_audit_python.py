#!/usr/bin/env python

import requests
from bs4 import BeautifulSoup

# Function to map URLs
def map_urls(base_url):
    response = requests.get(base_url)
    soup = BeautifulSoup(response.text, 'html.parser')
    links = [a['href'] for a in soup.find_all('a', href=True)]
    return links

# Function to scrape content
def scrape_content(url):
    response = requests.get(url)
    return response.text

# Function to audit links
def audit_links(links):
    broken_links = []
    for link in links:
        response = requests.get(link)
        if response.status_code != 200:
            broken_links.append(link)
    return broken_links

# Main function
if __name__ == '__main__':
    base_url = 'https://example.com/docs'
    links = map_urls(base_url)
    content = scrape_content(links[0])
    broken_links = audit_links(links)
    print('Broken links:', broken_links)