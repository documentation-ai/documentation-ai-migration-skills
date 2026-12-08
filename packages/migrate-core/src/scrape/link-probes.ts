/**
 * What the live source answers at the addresses its pages link to that are not pages it publishes.
 *
 * A Mintlify site redirects some of its own addresses on its server (`/docs/frontend-sdks/app-sdks/android`
 * opens the Android SDK's first page). The pages it serves state no such rule, so a capture of them
 * holds none, and a link to such an address looked like a link to a page the migration left out.
 * Asking the site, without following the redirect, records what it does there: a redirect to one
 * of its pages, a 404 (the link was broken on the source already), or something else, which is
 * reported and changes nothing.
 *
 * The answers are source evidence, frozen beside the capture under their own pin, so every later
 * stage reads the same answers and a rebuild after `rebase` reads them offline.
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileHash, type Session } from '../session/workspace.js';
import { acquiredPath, type AcquiredPage } from './acquire.js';
import { isSourceResource, siteLinkResolver, withinSourceBase, type SiteLinks } from '../urls/site-links.js';
import type { Fetcher } from './fetcher.js';
import { livePageBody } from '../ir/from-mintlify-compiled.js';
import type { Tree } from '../nav/tree.js';

/** Where the answers are frozen, under the workspace. */
export const LINK_PROBES = join('source-cache', 'link-probes.json');

/** One answer the site gave: its status and, for a redirect, the address it names. */
export interface LinkProbeAnswer { url: string; status: number; location?: string }

/** What the site answered at one linked address, hop by hop, or why it could not be asked. */
export interface LinkProbe { url: string; answers: LinkProbeAnswer[]; error?: string }

/** The most redirects followed from one address, as a browser would give up on a loop. */
const MOST_HOPS = 5;

/**
 * The addresses the author links to in a page: a Markdown link or an `href` in its published Markdown,
 * or, for a page published with none, an anchor in its HTML. The rendered page's own machinery
 * (scripts, stylesheets, preloads) is not a link anyone follows.
 */
const MARKDOWN_LINKS = [/\]\(\s*<?([^)\s>]+)/g, /\bhref=["']([^"']+)["']/g];
const HTML_LINKS = [/<a\b[^>]*?\bhref=["']([^"']+)["']/g];

/**
 * The addresses on the source site, inside the docs' own base, that the frozen pages link to and
 * that are not pages the source publishes: the ones only asking the site can explain.
 */
export function linkProbeTargets(workspace: string, tree: Tree, links: SiteLinks): string[] {
  const resolve = siteLinkResolver(links);
  const hosts = new Set(links.hosts);
  const targets = new Set<string>();
  for (const page of tree.pages) {
    const file = acquiredPath(workspace, page.id);
    if (!/^https?:\/\//i.test(page.source) || !existsSync(file)) continue;
    const record = JSON.parse(readFileSync(file, 'utf8')) as AcquiredPage;
    // and the body inventory converts, which for a live Mintlify page is the MDX its HTML was compiled
    // from: a link a page's own component computes (a card per platform) is only stated there
    const converted = record.markdown !== undefined ? livePageBody(tree.platform, record.markdown, record.html, page.source, new Set()).body : '';
    const [text, patterns] = record.markdown !== undefined ? [`${record.markdown}\n${converted}`, MARKDOWN_LINKS] : [record.html ?? '', HTML_LINKS];
    for (const pattern of patterns) {
      for (const match of text.matchAll(pattern)) {
        const written = match[1].replace(/&amp;/g, '&');
        let url: URL;
        try { url = new URL(written, page.source); } catch { continue; }
        if (!/^https?:$/.test(url.protocol) || !hosts.has(url.hostname.toLowerCase())) continue;
        // the published Markdown names a page by its Markdown export (`…/headless.md`); the page is the address
        if (record.markdown !== undefined) url.pathname = url.pathname.replace(/\.md$/i, '');
        if (!withinSourceBase(url.pathname, links.base) || isSourceResource(url.pathname)) continue;
        url.hash = ''; url.search = '';
        // an address the source publishes is a page, whatever spelling the link used (before plan has
        // given any page its new route, what the source declares is what says so)
        const outcome = resolve(url.toString());
        if (outcome?.kind === 'route' || outcome?.knownSourcePage) continue;
        targets.add(url.toString());
      }
    }
  }
  return [...targets].sort();
}

/** Ask the site at each address, following each redirect by hand so every hop is recorded. */
export async function probeLinkTargets(fetcher: Fetcher, urls: string[]): Promise<LinkProbe[]> {
  const probes: LinkProbe[] = [];
  for (const url of urls) {
    const answers: LinkProbeAnswer[] = [];
    let at = url;
    try {
      for (let hop = 0; hop < MOST_HOPS; hop++) {
        const page = await fetcher.get(at, { useCache: false, followRedirects: false });
        const redirect = page.status >= 300 && page.status < 400;
        answers.push({ url: at, status: page.status, ...(redirect ? { location: page.finalUrl } : {}) });
        if (!redirect) break;
        at = page.finalUrl;
      }
      probes.push({ url, answers });
    } catch (error) {
      probes.push({ url, answers, error: (error as Error).message });
    }
  }
  return probes;
}

/** The frozen answers, checked against their pin; none for a capture that predates them. */
export function readLinkProbes(workspace: string, session: Pick<Session, 'hashes'>): LinkProbe[] {
  const path = join(workspace, LINK_PROBES);
  if (!session.hashes.linkProbes) return [];
  if (!existsSync(path) || fileHash(path) !== session.hashes.linkProbes) throw new Error(`${LINK_PROBES} changed after acquisition`);
  return JSON.parse(readFileSync(path, 'utf8')) as LinkProbe[];
}

/**
 * Asks the site about every target not already answered, and freezes the answers beside the
 * capture under their pin. Answers already pinned are kept as they are: the pin only grows.
 */
export async function extendLinkProbes(workspace: string, session: Session, targets: string[], fetcher: Fetcher): Promise<{ asked: LinkProbe[]; all: LinkProbe[] }> {
  const known = readLinkProbes(workspace, session);
  const answered = new Set(known.map((probe) => probe.url));
  const asked = await probeLinkTargets(fetcher, targets.filter((url) => !answered.has(url)));
  if (!asked.length && session.hashes.linkProbes) return { asked, all: known };
  const all = [...known, ...asked].sort((a, b) => a.url.localeCompare(b.url));
  const path = join(workspace, LINK_PROBES);
  writeFileSync(path, JSON.stringify(all, null, 2), { mode: 0o600 });
  session.hashes.linkProbes = fileHash(path);
  return { asked, all };
}

/** A redirect the site performs to a page it answers: the address, and the page it lands on. */
export function observedRedirects(probes: LinkProbe[]): Array<{ from: string; to: string; statusCode: number }> {
  return probes.flatMap((probe) => {
    const [first] = probe.answers;
    const last = probe.answers.at(-1);
    if (probe.error || !first || !last || first.status < 300 || first.status >= 400 || last.status !== 200) return [];
    return [{ from: probe.url, to: last.url, statusCode: first.status }];
  });
}

/** An address the site answers 404 or 410 at, before any redirect: a link to it was broken on the source too. */
export function brokenOnSource(probes: LinkProbe[]): string[] {
  return probes.filter((probe) => !probe.error && [404, 410].includes(probe.answers[0]?.status ?? 0)).map((probe) => probe.url);
}

/** An address the site answered with neither, or could not be asked about: today's handling stands, and it is reported. */
export function unexplainedProbes(probes: LinkProbe[]): LinkProbe[] {
  const explained = new Set([...observedRedirects(probes).map((redirect) => redirect.from), ...brokenOnSource(probes)]);
  return probes.filter((probe) => !explained.has(probe.url));
}
