/**
 * How fast a site is fetched. A rate limiter in front of a site blocks a client that keeps the pace
 * after being told to slow down: a host that asks is backed off, every request to it at once, for as
 * long as it asks, and robots.txt's Crawl-delay caps the pace however slow it is.
 */
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Response } from 'undici';
import { describe, expect, it } from 'vitest';
import { Fetcher, type FetchImpl } from '../src/scrape/fetcher.js';
import { offlineHostLookup } from './helpers/fixture-fetcher.js';

const HOST = 'docs.acme.example';
const page = () => new Response('<html>docs</html>', { status: 200, headers: { 'content-type': 'text/html' } });
const fetcherWith = (fetchImpl: FetchImpl, rps: number, respectRobots = false) => new Fetcher({ workspace: mkdtempSync(join(tmpdir(), 'dai-pacing-')), fetchImpl, lookup: offlineHostLookup, rps, respectRobots });

describe('a host', () => {
  it('that asks to slow down holds every request to it for as long as it asks', async () => {
    const asked: number[] = [];
    let refused = false;
    const fetcher = fetcherWith(async () => {
      asked.push(Date.now());
      if (!refused) { refused = true; return new Response('', { status: 429, headers: { 'retry-after': '0.3' } }); }
      return page();
    }, 1000);

    await Promise.all([fetcher.get(`https://${HOST}/a`), fetcher.get(`https://${HOST}/b`)]);

    // the refusal came first; the other request, already queued, waited out the pause with the retry
    expect(asked.length).toBe(3);
    expect(asked[2] - asked[0]).toBeGreaterThanOrEqual(280);
  });

  it('lets the requests a pause held go one slot apart afterwards, not all at once', async () => {
    const asked: number[] = [];
    let refused = false;
    const fetcher = fetcherWith(async () => {
      asked.push(Date.now());
      if (!refused) { refused = true; return new Response('', { status: 429, headers: { 'retry-after': '0.2' } }); }
      return page();
    }, 10);

    await Promise.all(['a', 'b', 'c'].map((path) => fetcher.get(`https://${HOST}/${path}`)));

    // after the pause the host is asked at its halved pace, five a second: 200 ms apart
    const after = asked.slice(1);
    for (let index = 1; index < after.length; index++) expect(after[index] - after[index - 1]).toBeGreaterThanOrEqual(180);
  });

  it('is slowed once for the refusals of requests already in flight when it asked, not once per refusal', async () => {
    const asked: number[] = [];
    let refusals = 2;
    const fetcher = fetcherWith(async () => {
      asked.push(Date.now());
      await new Promise((r) => setTimeout(r, 150));
      if (refusals > 0) { refusals--; return new Response('', { status: 429, headers: { 'retry-after': '0.4' } }); }
      return page();
    }, 10);

    await Promise.all([fetcher.get(`https://${HOST}/a`), fetcher.get(`https://${HOST}/b`)]);
    await fetcher.get(`https://${HOST}/c`);
    await fetcher.get(`https://${HOST}/d`);

    // ten a second halved once is one request every 200 ms; halved twice it would be 400
    const gap = asked[asked.length - 1] - asked[asked.length - 2];
    expect(gap).toBeGreaterThanOrEqual(180);
    expect(gap).toBeLessThan(330);
  });

  it('is never asked faster than its robots.txt Crawl-delay allows, even a delay over two seconds', async () => {
    const asked: number[] = [];
    const fetcher = fetcherWith(async (input) => {
      if (String(input).endsWith('/robots.txt')) return new Response('User-agent: *\nCrawl-delay: 2.2\n', { status: 200, headers: { 'content-type': 'text/plain' } });
      asked.push(Date.now());
      return page();
    }, 1000, true);

    for (const path of ['a', 'b']) await fetcher.get(`https://${HOST}/${path}`);

    expect(asked[1] - asked[0]).toBeGreaterThanOrEqual(2150);
  }, 10_000);
});

describe('a server error', () => {
  it('on a page is retried, and a page that then answers is fetched', async () => {
    let asked = 0;
    const fetcher = fetcherWith(async () => (++asked === 1 ? new Response('', { status: 500 }) : page()), 1000);

    expect((await fetcher.get(`https://${HOST}/page`)).status).toBe(200);
    expect(asked).toBe(2);
  });
});
