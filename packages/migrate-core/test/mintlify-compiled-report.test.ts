/**
 * A live Mintlify migration reads each page from the compiled MDX its frozen HTML carries, at
 * inventory, from the capture already made: no page is fetched again. A page the reader cannot
 * write back keeps the published Markdown it was read from before, and is never silent about it:
 * it is listed in report/mintlify-compiled-pages.json and named in the plan's summary (gate 2).
 */
import { describe, it, expect } from 'vitest';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ensureWorkspace, writeSession, type Session } from '../src/session/workspace.js';
import { captureMigratorProvenance } from '../src/session/provenance.js';
import { writeSourceManifest } from '../src/evidence/manifest.js';
import { liveSourceManifest } from '../src/evidence/capture.js';
import { pinAcquisition } from '../src/evidence/acquisition.js';
import { acquiredPath } from '../src/scrape/acquire.js';
import { sha256 } from '../src/session/ids.js';
import { readTree, writeTree, type TreePage } from '../src/nav/tree.js';
import type { DiscoveryResult } from '../src/scrape/discovery.js';

const repo = fileURLToPath(new URL('../../../', import.meta.url));
const origin = 'https://acme.example';
const CONTRACT = '0.1.0';

const compiled = `"use strict";const{Fragment:_Fragment,jsx:_jsx,jsxs:_jsxs}=arguments[0];const{useMDXComponents:_provideComponents}=arguments[0];const AcmeField=({children,...props})=>{const{ParamField}=_provideComponents()||{};const[lang]=useState(()=>localStorage.getItem(\`code\`));return _jsx(ParamField,{...props,children})};function _createMdxContent(props){const _components={p:\`p\`,..._provideComponents(),...props.components},{Step,Steps}=_components;return _jsxs(_Fragment,{children:[_jsx(_components.p,{children:\`Start here.\`}),\`
\`,_jsxs(Steps,{children:[_jsx(Step,{title:\`Open the dashboard.\`}),_jsx(Step,{title:\`Create a key.\`})]}),_jsx(AcmeField,{body:\`id\`,type:\`string\`,children:_jsx(_components.p,{children:\`The key's id.\`})})]})}return{default:_createMdxContent};`;
const manifest = (href: string) => `<template data-mint="manifest">${JSON.stringify({ nav: { tabs: [] }, page: { pageMetadata: { title: 'Quickstart', href }, mdx: { mdxSource: { compiledSource: compiled } } } })}</template>`;
const pages: Record<string, { html: string; markdown: string }> = {
  [`${origin}/docs/quickstart`]: { html: `<html><body><main><h1>Quickstart</h1></main>${manifest('/quickstart')}</body></html>`, markdown: '# Quickstart\n\nStart here.\n\n**1. Open the dashboard.**\n\n**2. Create a key.**\n' },
  [`${origin}/docs/legacy`]: { html: '<html><body><main><h1>Legacy</h1><p>Old page.</p></main></body></html>', markdown: '# Legacy\n\nOld page.\n' },
};

/** A workspace as discover and acquire leave it for a live Mintlify site. */
function frozenWorkspace(): string {
  const workspace = mkdtempSync(join(tmpdir(), 'dai-mintlify-compiled-report-'));
  ensureWorkspace(workspace);
  const urls = Object.keys(pages);
  const discovery: DiscoveryResult = {
    pages: urls.map((url, index) => ({ url, reasons: ['sitemap'], orderHint: index, orderSource: 'sitemap' as const })),
    failures: [], truncated: false, sitemaps: { sources: [], entries: [], truncated: false }, canonicalHosts: [],
  };
  writeFileSync(join(workspace, 'source-cache', 'discovery-result.json'), JSON.stringify(discovery), { mode: 0o600 });
  const sourceManifest = liveSourceManifest({ location: `${origin}/docs/quickstart`, platform: 'mintlify', contentContractVersion: CONTRACT, capturedAt: '2026-01-01T00:00:00.000Z' }, discovery);
  const manifestHash = writeSourceManifest(workspace, sourceManifest);
  mkdirSync(join(workspace, 'source-cache', 'acquired'), { recursive: true, mode: 0o700 });
  const tree: TreePage[] = sourceManifest.pages.map((page, index) => ({
    id: page.pageId, title: new URL(page.location).pathname.split('/').pop()!, titleSource: 'platform-metadata',
    source: page.location, group: [], order: index, oldPath: new URL(page.location).pathname, migrate: true,
  }));
  for (const page of tree) {
    const { html, markdown } = pages[page.source];
    writeFileSync(acquiredPath(workspace, page.id), JSON.stringify({ url: page.source, html, htmlSha256: sha256(html), contentType: 'text/html', markdown, markdownSha256: sha256(markdown), markdownUrl: `${page.source}.md` }), { mode: 0o600 });
  }
  writeTree(workspace, { scope: 'full', platform: 'mintlify', pages: tree });
  const session: Session = {
    migrationId: 'mig-mintlify-compiled', createdAt: '2026-01-01T00:00:00.000Z',
    source: { kind: 'url', location: `${origin}/docs/quickstart`, platform: 'mintlify' },
    target: { landing: 'demo-org' }, scope: 'full', customerAuthorisedCrawl: true, fidelityMode: 'exact',
    migrator: captureMigratorProvenance({ repoRoot: repo, packageVersion: CONTRACT }),
    versions: { core: CONTRACT, contentContract: CONTRACT, parsers: {} },
    hashes: { sourceManifest: manifestHash },
    stages: { discover: { status: 'done' }, acquire: { status: 'done' } },
  };
  session.hashes.acquisition = pinAcquisition(workspace, sourceManifest, tree, true).hash;
  writeSession(workspace, session);
  return workspace;
}

const cli = (workspace: string, ...args: string[]): string => execFileSync(
  process.execPath,
  [join(repo, 'node_modules/tsx/dist/cli.mjs'), join(repo, 'packages/migrate-core/src/cli.ts'), ...args, '--workspace', workspace],
  { cwd: repo, env: Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^(DAI_|MIGRATION_|FIRECRAWL_|README_)/.test(key))), encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] },
);

describe('a live Mintlify migration at inventory and plan', () => {
  it('reads a page from its compiled MDX, and names the page read from its published Markdown', () => {
    const workspace = frozenWorkspace();
    cli(workspace, 'inventory');

    const snapshots = Object.fromEntries(Object.keys(pages).map((url) => [url, readFileSync(join(workspace, 'snapshot', 'pages', `${sourcePageId(workspace, url)}.json`), 'utf8')]));
    expect(snapshots[`${origin}/docs/quickstart`]).toMatch(/"name": ?"Steps"/);
    expect(snapshots[`${origin}/docs/quickstart`]).not.toContain('**1.');
    expect(JSON.parse(readFileSync(join(workspace, 'report', 'mintlify-compiled-pages.json'), 'utf8'))).toEqual({
      pagesReadFromMarkdown: [{ page: `${origin}/docs/legacy`, reason: 'its frozen HTML carries no compiled page' }],
      notes: [expect.stringContaining('<AcmeField> is written as the <ParamField> it renders')],
    });

    const plan = cli(workspace, 'plan');
    expect(plan).toContain(`${origin}/docs/legacy: its frozen HTML carries no compiled page`);
    expect(plan).toContain('<AcmeField> is written as the <ParamField> it renders');
  }, 60_000);
});

const sourcePageId = (workspace: string, url: string): string => readTree(workspace).pages.find((page) => page.source === url)!.id;
