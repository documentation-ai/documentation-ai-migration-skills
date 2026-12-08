/**
 * A live Mintlify site redirects some of its own addresses on its server, and its pages link to
 * them. The captured pages state no such rule, so those links read as links to pages the migration
 * left out, and after the move they broke. The site is asked what it answers there, without the
 * redirect being followed; the answers are frozen beside the capture and every stage reads them.
 */
import { describe, it, expect } from 'vitest';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Fetcher } from '../src/scrape/fetcher.js';
import { brokenOnSource, extendLinkProbes, linkProbeTargets, LINK_PROBES, observedRedirects, readLinkProbes, unexplainedProbes } from '../src/scrape/link-probes.js';
import { siteLinkTarget, siteLinksFor } from '../src/urls/site-links.js';
import { acquiredPath } from '../src/scrape/acquire.js';
import { ensureWorkspace, fileHash, type Session } from '../src/session/workspace.js';
import type { Tree, TreePage } from '../src/nav/tree.js';
import { offlineHostLookup } from './helpers/fixture-fetcher.js';

const ORIGIN = 'https://acme.example';
const page = (id: string, path: string, extra: Partial<TreePage> = {}): TreePage => ({ id, title: id, source: `${ORIGIN}${path}`, oldPath: path, group: [], order: 0, migrate: true, reason: 'sidebar', ...extra });
const tree: Tree = {
  scope: 'full', platform: 'mintlify',
  pages: [
    page('start', '/docs/quick-start', { newPath: 'quick-start' }),
    page('intro', '/docs/sdks/android/new/intro', { newPath: 'sdks/android/new/intro' }),
  ],
};

/** The live site as the fixture serves it: one server-side redirect, one dead address, one failing. */
const answers: Record<string, () => Response> = {
  [`${ORIGIN}/docs/sdks/android`]: () => new Response(null, { status: 308, headers: { location: '/docs/sdks/android/new/intro' } }),
  [`${ORIGIN}/docs/sdks/android/new/intro`]: () => new Response('<html></html>', { status: 200, headers: { 'content-type': 'text/html' } }),
  [`${ORIGIN}/docs/sdks/ionic/headless`]: () => new Response('gone', { status: 404, headers: { 'content-type': 'text/html' } }),
  [`${ORIGIN}/docs/sdks/broken`]: () => new Response('denied', { status: 403, headers: { 'content-type': 'text/html' } }),
};

function workspace(): string {
  const dir = mkdtempSync(join(tmpdir(), 'dai-link-probes-')); ensureWorkspace(dir);
  mkdirSync(join(dir, 'source-cache', 'acquired'), { recursive: true });
  writeFileSync(acquiredPath(dir, 'start'), JSON.stringify({
    url: `${ORIGIN}/docs/quick-start`,
    markdown: 'Pick [Android](/docs/sdks/android), [Ionic](https://acme.example/docs/sdks/ionic/headless#setup), the [intro](/docs/sdks/android/new/intro), [pricing](/pricing), [down](/docs/sdks/broken) or the [llms index](/docs/llms.txt).',
    html: '<a href="/docs/sdks/android">Android</a>',
  }));
  return dir;
}

describe('the addresses a live site redirects on its server', () => {
  const fetcher = (dir: string, asked: string[] = []) => new Fetcher({ workspace: dir, lookup: offlineHostLookup, rps: 1000, respectRobots: false, fetchImpl: (async (input: unknown) => { asked.push(String(input)); return (answers[String(input)] ?? (() => new Response('', { status: 404 })))(); }) as never });

  it('are the in-base links to addresses the source does not publish, and nothing else', () => {
    const targets = linkProbeTargets(workspace(), tree, siteLinksFor(tree));
    expect(targets).toEqual([`${ORIGIN}/docs/sdks/android`, `${ORIGIN}/docs/sdks/broken`, `${ORIGIN}/docs/sdks/ionic/headless`]);
  });

  it('are asked without following the redirect, frozen under a pin, and read as a redirect, a dead link or neither', async () => {
    const dir = workspace();
    const session = { hashes: {} } as Session;
    const asked: string[] = [];
    const { all } = await extendLinkProbes(dir, session, linkProbeTargets(dir, tree, siteLinksFor(tree)), fetcher(dir, asked));
    expect(session.hashes.linkProbes).toBe(fileHash(join(dir, LINK_PROBES)));
    expect(observedRedirects(all)).toEqual([{ from: `${ORIGIN}/docs/sdks/android`, to: `${ORIGIN}/docs/sdks/android/new/intro`, statusCode: 308 }]);
    expect(all.find((probe) => probe.url.endsWith('/android'))!.answers.map((answer) => answer.status)).toEqual([308, 200]);
    expect(brokenOnSource(all)).toEqual([`${ORIGIN}/docs/sdks/ionic/headless`]);
    expect(unexplainedProbes(all).map((probe) => probe.url)).toEqual([`${ORIGIN}/docs/sdks/broken`]);
    // answers already pinned are never asked again: the pin only grows
    asked.length = 0;
    await extendLinkProbes(dir, session, [`${ORIGIN}/docs/sdks/android`], fetcher(dir, asked));
    expect(asked).toEqual([]);
    expect(readLinkProbes(dir, session)).toEqual(all);
    writeFileSync(join(dir, LINK_PROBES), '[]');
    expect(() => readLinkProbes(dir, session)).toThrow(/changed after acquisition/);
    expect(readFileSync(join(dir, LINK_PROBES), 'utf8')).toBe('[]');
  });

  it('send a link to the redirected address to the page it lands on', () => {
    const links = siteLinksFor(tree, { redirects: [{ from: `${ORIGIN}/docs/sdks/android`, to: `${ORIGIN}/docs/sdks/android/new/intro` }] });
    const target = siteLinkTarget(links);
    expect(target('/docs/sdks/android#install', `${ORIGIN}/docs/quick-start`)).toBe('/sdks/android/new/intro#install');
    expect(target('https://acme.example/docs/sdks/android')).toBe('/sdks/android/new/intro');
    // an address the site does not redirect is left as it was
    expect(target('/docs/sdks/ionic/headless', `${ORIGIN}/docs/quick-start`)).toBe('/docs/sdks/ionic/headless');
  });
});
