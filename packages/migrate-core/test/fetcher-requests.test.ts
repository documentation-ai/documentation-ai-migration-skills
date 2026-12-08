/**
 * How the fetcher asks for a page and lets go of the responses it does not read. A docs site
 * served by Mintlify answers a page address with its Markdown whenever the request accepts
 * text/markdown, so every page discovery fetched looked like no HTML at all. docs.readme.com
 * redirects most addresses; a redirect whose body was never read kept the connection's parser paused,
 * and when the server closed the socket undici failed an assertion that ended the whole process.
 */
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Response } from 'undici';
import { describe, expect, it } from 'vitest';
import { Fetcher, type FetchImpl } from '../src/scrape/fetcher.js';
import { offlineHostLookup } from './helpers/fixture-fetcher.js';

const fetcherWith = (fetchImpl: FetchImpl) => new Fetcher({ workspace: mkdtempSync(join(tmpdir(), 'dai-fetcher-')), fetchImpl, lookup: offlineHostLookup, rps: 1000, respectRobots: false });

describe('a page request', () => {
  it('asks for HTML only, so a site that negotiates serves the rendered page', async () => {
    const accepted: string[] = [];
    const fetcher = fetcherWith(async (_input, init) => {
      accepted.push(String((init?.headers as Record<string, string>).accept));
      return new Response('<html></html>', { status: 200, headers: { 'content-type': 'text/html' } });
    });

    await fetcher.get('https://docs.acme.example/introduction');

    expect(accepted[0]).toContain('text/html');
    expect(accepted[0]).not.toContain('text/markdown');
  });
});

describe('a response the fetcher does not read', () => {
  it('has its body released, for a redirect and for a retry', async () => {
    const released: string[] = [];
    const unread = (label: string, init: ConstructorParameters<typeof Response>[1]) => new Response(new ReadableStream({ cancel: () => { released.push(label); } }), init);
    const answers = [
      unread('redirect', { status: 301, headers: { location: '/main/docs' } }),
      unread('retry', { status: 503, headers: { 'retry-after': '0' } }),
      new Response('<html>docs</html>', { status: 200, headers: { 'content-type': 'text/html' } }),
    ];
    const fetcher = fetcherWith(async () => answers.shift()!);

    const page = await fetcher.get('https://docs.acme.example/');

    expect(page.body).toBe('<html>docs</html>');
    expect(released).toEqual(['redirect', 'retry']);
  });
});

describe('a request the network drops', () => {
  // a docs site on a flaky connection: 111 of 150 .md requests failed once with "fetch failed",
  // and each of those pages lost its published Markdown
  it('is tried again, and the page is read when the network recovers', async () => {
    let calls = 0;
    const fetcher = fetcherWith(async () => {
      calls++;
      if (calls === 1) throw Object.assign(new TypeError('fetch failed'), { cause: { code: 'ECONNRESET' } });
      return new Response('# Introduction', { status: 200, headers: { 'content-type': 'text/markdown' } });
    });

    const page = await fetcher.get('https://docs.acme.example/introduction.md');

    expect(page.body).toBe('# Introduction');
    expect(calls).toBe(2);
  });

  it('is not tried again when it times out, or when the host name does not resolve', async () => {
    for (const failure of [new DOMException('The operation was aborted due to timeout', 'TimeoutError'), Object.assign(new TypeError('fetch failed'), { cause: { code: 'ENOTFOUND' } })]) {
      let calls = 0;
      const fetcher = fetcherWith(async () => { calls++; throw failure; });
      await expect(fetcher.get('https://docs.acme.example/introduction.md')).rejects.toThrow('fetch failed for https://docs.acme.example/introduction.md');
      expect(calls).toBe(1);
    }
  });

  it('gives up after its retries when the network stays down, naming the address', async () => {
    let calls = 0;
    const fetcher = fetcherWith(async () => { calls++; throw Object.assign(new TypeError('fetch failed'), { cause: { code: 'ECONNREFUSED' } }); });

    await expect(fetcher.get('https://docs.acme.example/introduction.md')).rejects.toThrow('fetch failed for https://docs.acme.example/introduction.md');
    expect(calls).toBe(3);
  });
});
