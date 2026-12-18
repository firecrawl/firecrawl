import { test } from 'node:test';
import assert from 'node:assert/strict';
import { getCookieDomain } from './cookie_domain';

test('IPv4 hosts stay host-only', () => {
  assert.equal(getCookieDomain('http://127.0.0.1:8080/a'), undefined);
  assert.equal(getCookieDomain('https://192.168.1.20/path'), undefined);
});

test('IPv6 hosts stay host-only', () => {
  assert.equal(getCookieDomain('http://[::1]:3000/test'), undefined);
  assert.equal(getCookieDomain('http://[2001:db8::1]/'), undefined);
});

test('single-label hosts stay host-only', () => {
  assert.equal(getCookieDomain('http://localhost:3000/'), undefined);
  assert.equal(getCookieDomain('http://intranet/app'), undefined);
});

test('invalid URLs stay host-only', () => {
  assert.equal(getCookieDomain('not-a-url'), undefined);
});

test('multi-label domains keep the last two labels', () => {
  assert.equal(getCookieDomain('https://example.com'), 'example.com');
  assert.equal(getCookieDomain('https://www.example.com/p'), 'example.com');
  assert.equal(getCookieDomain('https://a.b.example.com'), 'example.com');
});

test('trailing-dot FQDNs normalize before the label split', () => {
  assert.equal(getCookieDomain('https://example.com.'), 'example.com');
  assert.equal(getCookieDomain('https://www.example.com.'), 'example.com');
  assert.equal(getCookieDomain('https://a.b.example.com.'), 'example.com');
  assert.equal(getCookieDomain('http://example.'), undefined);
});
