/**
 * A live Mintlify page now carries its navigation in a manifest (`<template data-mint="manifest">`)
 * whose `nav` is docs.json's navigation, each page an object stating its address, title and sidebar
 * label; the docsConfig served beside it states `{"pages":[]}`. Read for its `navigation` key, that
 * empty config was taken as the whole navigation and the site read as having none. As with
 * `scopedNav`, a page states its own tab in full and every other tab as a one-entry link.
 */
import { describe, expect, it } from 'vitest';
import { extractMintlifyNavigation, mergeNavigation, mintlifyManifestNavigation, pruneNavigationStubs, type DiscoveredNavigationNode } from '../src/scrape/discovery.js';
import { sourceNavigationFromDiscovered } from '../src/nav/tree.js';

const page = (href: string, title: string, sidebarTitle?: string) => ({ title, ...(sidebarTitle ? { sidebarTitle } : {}), href });
const GUIDES = { tab: 'Guides', icon: 'book', groups: [
  { group: 'Get started', pages: [page('/introduction', 'Introduction'), page('/quickstart', 'Send your first email', 'Quickstart')] },
  { group: 'Sending', root: page('/sending/overview', 'Sending overview'), pages: [page('/sending/batch', 'Batch')] },
] };
const API = { tab: 'API reference', groups: [{ group: 'Emails', pages: [page('/api/send', 'Send email')] }] };
// each page states its own tab in full and the other one collapsed to its first page
const fromGuides = { global: null, tabs: [GUIDES, { tab: 'API reference', pages: [page('/api/send', 'API reference')] }] };
const fromApi = { global: null, tabs: [{ tab: 'Guides', pages: [page('/introduction', 'Guides')] }, API] };

const html = (nav: unknown): string => `<html><head><title>Introduction - Acme</title></head><body>
  <main><h1>Introduction</h1></main>
  <template data-mint="manifest">${JSON.stringify({ page: { pagePath: 'introduction' }, nav })}</template>
  <template data-mint="config">${JSON.stringify({ docsConfig: { name: 'Acme', navigation: { pages: [] } } })}</template></body></html>`;

const labels = (nodes: DiscoveredNavigationNode[]): unknown[] => nodes.map((node) => (node.type === 'group' ? { [node.label]: labels(node.children) } : node.url.replace('https://acme.example', '')));

describe('a live Mintlify page whose navigation is in its manifest', () => {
  it('reads the manifest, not the empty navigation the served docsConfig states', () => {
    expect(mintlifyManifestNavigation(html(fromGuides))).toEqual(fromGuides);
    const read = extractMintlifyNavigation(html(fromGuides), 'https://acme.example/introduction')!;
    expect(labels(read.navigation)).toEqual([{ Guides: [{ 'Get started': ['/introduction', '/quickstart'] }, { Sending: ['/sending/batch'] }] }]);
  });

  it('labels each page as the sidebar does', () => {
    const read = extractMintlifyNavigation(html(fromGuides), 'https://acme.example/introduction')!;
    expect(JSON.stringify(read.navigation)).toContain('{"type":"page","url":"https://acme.example/quickstart","title":"Quickstart"}');
  });

  it('labels a page whose sidebarTitle is empty with its title, as the sidebar shows it', () => {
    const nav = { tabs: [{ tab: 'Guides', groups: [{ group: 'References', pages: [page('/references/sample-response', 'SDK Sample Response'), { title: 'Errors', sidebarTitle: ' ', href: '/references/errors' }] }] }] };
    const read = extractMintlifyNavigation(html({ tabs: nav.tabs.map((tab) => ({ ...tab, groups: tab.groups.map((group) => ({ ...group, pages: [{ ...group.pages[0], sidebarTitle: '' }, group.pages[1]] })) })) }), 'https://acme.example/introduction')!;
    expect(JSON.stringify(read.navigation)).toContain('"title":"SDK Sample Response"');
    expect(JSON.stringify(read.navigation)).toContain('"title":"Errors"');
    expect(read.pages.every((entry) => entry.sidebarTitle === undefined)).toBe(true);
    const ids = (url: string) => url.endsWith('errors') ? 'errors' : 'sample';
    const navigation = sourceNavigationFromDiscovered(read.navigation, ids);
    expect(JSON.stringify(navigation)).not.toContain('"title":""');
  });

  it('opens a group on the page its root names, and still discovers that page', () => {
    const read = extractMintlifyNavigation(html(fromGuides), 'https://acme.example/introduction')!;
    const sending = (read.navigation[0] as Extract<DiscoveredNavigationNode, { type: 'group' }>).children[1];
    expect(sending).toMatchObject({ type: 'group', label: 'Sending', pageUrl: 'https://acme.example/sending/overview' });
    expect(read.pages.find((entry) => entry.url === 'https://acme.example/sending/overview')).toMatchObject({ title: 'Sending overview', groups: ['Guides', 'Sending'] });
    const ids: Record<string, string> = { '/introduction': 'intro', '/quickstart': 'quick', '/sending/overview': 'overview', '/sending/batch': 'batch' };
    const navigation = sourceNavigationFromDiscovered(read.navigation, (url) => ids[url.replace('https://acme.example', '')]);
    expect((navigation[0] as { children: unknown[] }).children[1]).toMatchObject({ type: 'group', label: 'Sending', pageId: 'overview', children: [{ type: 'page', pageId: 'batch' }] });
  });

  it('keeps a group holding only its root as that group, opening on the page, with its own label and icon', () => {
    const nav = { tabs: [{ tab: 'Guides', groups: [{ group: 'Start here', icon: 'rocket', root: page('/overview', 'Platform overview') }] }] };
    const read = extractMintlifyNavigation(html(nav), 'https://acme.example/overview')!;
    expect((read.navigation[0] as Extract<DiscoveredNavigationNode, { type: 'group' }>).children).toEqual([{ type: 'group', label: 'Start here', pageUrl: 'https://acme.example/overview', icon: 'rocket', children: [] }]);
    const navigation = sourceNavigationFromDiscovered(read.navigation, () => 'overview');
    expect((navigation[0] as { children: unknown[] }).children[0]).toMatchObject({ type: 'group', label: 'Start here', icon: 'rocket', pageId: 'overview', children: [] });
  });

  it('keeps a tab holding only its root among the other tabs', () => {
    const nav = { tabs: [GUIDES, { tab: 'Changelog', root: page('/changelog', 'Release notes') }] };
    const read = extractMintlifyNavigation(html(nav), 'https://acme.example/introduction')!;
    expect(read.navigation.map((node) => node.type === 'group' && node.label)).toEqual(['Guides', 'Changelog']);
    expect(read.navigation[1]).toMatchObject({ type: 'group', kind: 'tab', label: 'Changelog', pageUrl: 'https://acme.example/changelog', children: [] });
  });

  it('builds the whole site from the pages read, each stating its own tab', () => {
    const read = (nav: unknown) => extractMintlifyNavigation(html(nav), 'https://acme.example/introduction', { keepStubs: true })!.navigation;
    const merged = pruneNavigationStubs(mergeNavigation(read(fromGuides), read(fromApi)));
    expect(merged.map((node) => (node.type === 'group' ? node.label : node.url))).toEqual(['Guides', 'API reference']);
    expect(labels(merged)[1]).toEqual({ 'API reference': [{ Emails: ['/api/send'] }] });
  });
});
