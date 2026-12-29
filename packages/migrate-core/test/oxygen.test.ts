/**
 * Oxygen WebHelp (DITA): what the profile reads from the markup Oxygen publishes. The pages here are
 * written for the test; the markup's shape was surveyed on a WebHelp 28.0 site.
 */
import { describe, it, expect } from 'vitest';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { htmlToIr } from '../src/ir/from-html.js';
import { docToMdx } from '../src/ir/to-dai-mdx.js';
import type { DocIR } from '../src/ir/types.js';
import { discoverLiveSite, extractDomSidebarNavigation, navigationFromFrozenPages } from '../src/scrape/discovery.js';
import { Fetcher } from '../src/scrape/fetcher.js';
import { fingerprint } from '../src/scrape/fingerprint.js';
import { getProfile, htmlAdapterOptions } from '../src/scrape/profiles.js';

const profile = getProfile('oxygen');
const origin = 'http://8.8.8.8';

const entry = (href: string, title: string, children = '') => `<li role="treeitem"><div class="topicref" data-state="expanded">
  <span role="button" class="wh-expand-btn"></span><div class="title"><a href="${href}">${title}</a><div class="wh-tooltip"><p class="shortdesc">About ${title}</p></div></div>
</div>${children ? `<ul role="group">${children}</ul>` : ''}</li>`;

const topic = (toc: string, article: string) => `<!DOCTYPE html><html lang="en" data-whc_version="28.0"><head><meta name="generator" content="DITA-OT">
  <link rel="stylesheet" href="oxygen-webhelp/app/topic.css"></head><body><div class="wh_content_area">
  <nav id="wh_publication_toc"><div class="wh_publication_toc"><ul role="tree">${toc}</ul></div></nav>
  <main><article role="article"><article class="topic">${article}</article></article>
  <nav aria-label="Child Links" class="related-links"><ul><li><a href="child.html">Child</a></li></ul></nav></main></div></body></html>`;

const landing = `<html lang="en"><head><script src="oxygen-webhelp/app/main.js"></script></head><body><div class="wh_content_area"><div class="ap_tiles">
  <div class="ap_tile"><div class="ap_tile_title"><a href="/guide/">Guide</a></div><div class="ap_tile_desc"><ul><li><a href="/guide/setup.html">Setup</a></li></ul></div></div>
  <div class="ap_tile"><div class="ap_tile_title"><a href="/api/">API</a></div><div class="ap_tile_desc"><ul><li><a href="/api/list.html">List</a></li></ul></div></div>
</div></div></body></html>`;

/** A publication's own start page: a tile per chapter, linked as a whole. */
const start = `<html lang="en" data-whc_version="28.0"><head><script src="oxygen-webhelp/app/main.js"></script></head><body><div class="wh_content_area"><div class="wh_tiles">
  <div class="wh_tile"><div class="wh_tile_title"><a href="setup.html">Setup</a></div><div class="wh_tile_shortdesc">Start here.</div></div>
  <div class="wh_tile"><div class="wh_tile_title"><a href="use.html">Use</a></div><div class="wh_tile_shortdesc">Then here.</div></div>
</div></div></body></html>`;

const guideToc = entry('setup.html', 'Setup', entry('install.html', 'Install', entry('linux.html', 'Linux')) + entry('upgrade.html', 'Upgrade'));

const mdx = (article: string): string => {
  const { children } = htmlToIr(topic('', article), htmlAdapterOptions(profile, { platform: 'oxygen', file: 'p.html' }));
  return docToMdx({ pageId: 'p', frontmatter: { title: 'T' }, children, headings: [], images: [] } as unknown as DocIR);
};
const ir = (article: string) => htmlToIr(topic('', article), htmlAdapterOptions(profile, { platform: 'oxygen', file: 'p.html' })).children;

describe('Oxygen WebHelp', () => {
  it('is recognised on a topic and on the landing page, which has no sidebar', () => {
    for (const html of [topic(guideToc, '<h1>Install</h1>'), landing, start]) expect(fingerprint({ html }).best?.platform).toBe('oxygen');
  });

  it('nests subpages whose list follows the entry\'s wrapper', () => {
    expect(extractDomSidebarNavigation(topic(guideToc, ''), `${origin}/guide/install.html`, origin, profile)).toEqual([
      { type: 'group', label: 'Setup', pageUrl: `${origin}/guide/setup.html`, children: [
        { type: 'group', label: 'Install', pageUrl: `${origin}/guide/install.html`, children: [{ type: 'page', url: `${origin}/guide/linux.html`, title: 'Linux' }] },
        { type: 'page', url: `${origin}/guide/upgrade.html`, title: 'Upgrade' },
      ] },
    ]);
  });

  it('keeps the names the stylesheet sets in bold, and leaves the child links out', () => {
    const written = mdx('<p>Click <span class="ph uicontrol">Save</span> in <span class="wintitle">Editor</span>.</p>');
    expect(written).toContain('Click **Save** in **Editor**.');
    expect(written).not.toContain('Child');
  });

  it('reads a note\'s kind from its class and its label as the title', () => {
    expect(ir('<div class="note note_tip"><span class="note__title">Tip:</span> <div class="note__body"><p>Use a copy.</p></div></div>'))
      .toMatchObject([{ type: 'component', name: 'admonition', props: { kind: 'tip', title: 'Tip:' }, children: [{ type: 'paragraph', children: [{ value: 'Use a copy.' }] }] }]);
  });

  it('keeps the blocks of a table cell apart', () => {
    const written = mdx(`<table><thead><tr><th>Field</th><th>Definition</th></tr></thead><tbody><tr><td><p><span class="uicontrol">Name</span></p></td>
      <td><dl><dt class="dlterm">Description:</dt><dd>The name.</dd><dt class="dlterm">Allowed:</dt><dd><ul><li>Letters</li><li>Numbers</li></ul></dd></dl><ol start="3"><li>Third</li></ol></td></tr></tbody></table>`);
    expect(written).toContain('| **Name** | **Description:**<br />The name.<br />**Allowed:**<br />• Letters<br />• Numbers<br />3\\. Third |');
  });

  const sample = (id: string, heading: string, kind: string, code: string) => `<section class="section" id="${id}"><h2>${heading}</h2>\n<pre class="pre codeblock ${kind}"><code>${code}</code></pre></section>`;

  it('reads neighbouring samples in different languages as one code group', () => {
    const [group, ...rest] = ir(sample('a', 'JavaScript Example', 'jscode', 'call();') + sample('b', 'Java Example', 'javacode', 'call();') + sample('c', 'cURL Example', 'curlcode', 'curl x'));
    expect(rest).toEqual([]);
    expect(group).toMatchObject({ name: 'CodeGroup', children: [
      { type: 'code', lang: 'javascript', title: 'JavaScript Example' }, { type: 'code', lang: 'java', title: 'Java Example' }, { type: 'code', lang: 'bash', title: 'cURL Example' },
    ] });
  });

  it('leaves a request and its response, both JSON, as two sections', () => {
    expect(ir(sample('a', 'Request', 'jsoncode', '{}') + sample('b', 'Response', 'jsoncode', '{}')).map((block) => block.type)).toEqual(['heading', 'code', 'heading', 'code']);
  });

  it('keeps the address of a sample the page links to', () => {
    const blocks = ir(`<p><a href="#b">Java</a></p>${sample('a', 'JavaScript Example', 'jscode', 'x')}${sample('b', 'Java Example', 'javacode', 'y')}`);
    expect(JSON.stringify(blocks)).toContain('<a id=\\"b\\"></a>');
  });

  it('reads tiles as cards: a tile listing links holds them, any other opens its page', () => {
    const cards = (html: string) => htmlToIr(html, htmlAdapterOptions(profile, { platform: 'oxygen', file: 'home.html' })).children;
    expect(cards(landing)).toMatchObject([{ name: 'CardGroup', children: [{ name: 'Card', props: { title: 'Guide' }, children: [{ type: 'list' }] }, { name: 'Card', props: { title: 'API' } }] }]);
    expect(cards(start)).toMatchObject([{ name: 'CardGroup', children: [{ name: 'Card', props: { title: 'Setup', href: 'setup.html' } }, { name: 'Card', props: { title: 'Use', href: 'use.html' } }] }]);
  });
});

describe('discovering a list of pages', () => {
  const site: Record<string, string> = {
    '/': landing,
    '/guide/': start,
    '/guide/setup.html': topic(guideToc, '<h1>Setup</h1><a href="upgrade.html">Upgrade</a>'),
    '/guide/linux.html': topic(guideToc, '<h1>Linux</h1>'),
    '/guide/upgrade.html': topic(guideToc, '<h1>Upgrade</h1>'),
    '/api/list.html': topic(entry('list.html', 'List') + entry('get.html', 'Get'), '<h1>List</h1>'),
  };
  const requested: string[] = [];
  const fetchImpl = (async (input: string | URL) => {
    const { pathname } = new URL(String(input));
    requested.push(pathname);
    if (pathname === '/robots.txt') return new Response('User-agent: *\nAllow: /', { headers: { 'content-type': 'text/plain' } });
    return site[pathname] ? new Response(site[pathname], { headers: { 'content-type': 'text/html' } }) : new Response('', { status: 404 });
  }) as never;
  const discover = (pageList?: string[]) => discoverLiveSite({
    seedUrl: `${origin}/`, profile, pageList, fetcher: new Fetcher({ workspace: mkdtempSync(join(tmpdir(), 'dai-oxygen-')), rps: 1000, fetchImpl }),
  });
  const list = [`${origin}/`, `${origin}/guide/setup.html`, `${origin}/guide/linux.html`, `${origin}/api/list.html`];

  it('reads those pages alone and keeps their places in the sidebar, a tab per publication', async () => {
    requested.length = 0;
    const found = await discover(list);
    expect(requested.sort()).toEqual(['/', '/api/list.html', '/guide/linux.html', '/guide/setup.html', '/robots.txt']);
    expect(found.pages.map((page) => page.url).sort()).toEqual([...list].sort());
    expect(found.pageList).toEqual(list);
    expect(found.navigation).toEqual([
      { type: 'group', kind: 'tab', label: 'Guide', children: [{ type: 'group', label: 'Setup', pageUrl: `${origin}/guide/setup.html`, children: [
        { type: 'group', label: 'Install', children: [{ type: 'page', url: `${origin}/guide/linux.html`, title: 'Linux' }] },
      ] }] },
      { type: 'group', kind: 'tab', label: 'API', children: [{ type: 'page', url: `${origin}/api/list.html`, title: 'List' }] },
    ]);
  });

  it('refuses an address on another site', async () => {
    await expect(discover([...list, 'https://elsewhere.example/page.html'])).rejects.toThrow(/elsewhere\.example/);
  });

  it('still reads the whole site without a list', async () => {
    const found = await discover();
    expect(found.pageList).toBeUndefined();
    expect(found.pages.map((page) => page.url)).toContain(`${origin}/guide/upgrade.html`);
  });

  it('re-reads the same navigation from the frozen pages', () => {
    const frozen = Object.entries(site).map(([path, html]) => ({ url: origin + path, html }));
    expect(navigationFromFrozenPages(frozen, 'oxygen', `${origin}/`, origin, profile)?.nodes.map((node) => node.type === 'group' && node.label)).toEqual(['Guide', 'API']);
  });
});
