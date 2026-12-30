// extract_grant_info.js
// This script scrapes a public grant page to extract grant title, amount, deadline, summary, and source URL into structured JSON.

const puppeteer = require('puppeteer');

async function extractGrantInfo(url) {
  const browser = await puppeteer.launch();
  const page = await browser.newPage();
  await page.goto(url);

  const grantData = await page.evaluate(() => {
    const title = document.querySelector('.grant-title')?.innerText || 'N/A';
    const amount = document.querySelector('.grant-amount')?.innerText || 'N/A';
    const deadline = document.querySelector('.grant-deadline')?.innerText || 'N/A';
    const summary = document.querySelector('.grant-summary')?.innerText || 'N/A';
    const sourceUrl = window.location.href;

    return {
      title,
      amount,
      deadline,
      summary,
      sourceUrl
    };
  });

  await browser.close();
  return grantData;
}

(async () => {
  const url = 'https://example.com/grant'; // Replace with the actual grant page URL
  const grantInfo = await extractGrantInfo(url);
  console.log(JSON.stringify(grantInfo, null, 2));
})()
