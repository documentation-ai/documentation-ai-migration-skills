/**
 * A Mintlify site's llms.txt lists the OpenAPI files it serves under "## OpenAPI Specs", and its
 * endpoint pages' published Markdown now ends with `yaml POST /v1/…`, naming no spec file. Read as
 * pages, the 29 spec files were acquired as Markdown and refused for their content type; read without
 * a spec, 35 endpoint pages rendered no reference and kept the OpenAPI section in their body. The
 * specs are now captured whole as specs, and each endpoint page binds to the one its manifest names.
 * (A real site's shape, with neutral words.)
 */
import { describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Response } from 'undici';
import { parseLlmsIndex } from '../src/scrape/published-markdown.js';
import { livePageBody } from '../src/ir/from-mintlify-compiled.js';
import { mintlifyOperationSection } from '../src/ir/mintlify-openapi.js';
import { markdownToIr } from '../src/ir/from-markdown.js';
import { capturedSpecFile } from '../src/openapi/graph.js';
import { captureOpenapi } from '../src/cli/openapi-capture.js';
import { Fetcher } from '../src/scrape/fetcher.js';
import { ensureWorkspace, readSession, writeSession, type Session } from '../src/session/workspace.js';
import { captureMigratorProvenance } from '../src/session/provenance.js';
import { readSourceManifest, writeSourceManifest } from '../src/evidence/manifest.js';
import { liveSourceManifest } from '../src/evidence/capture.js';
import { acquiredPath } from '../src/scrape/acquire.js';
import { pinAcquisition } from '../src/evidence/acquisition.js';
import { sha256 } from '../src/session/ids.js';
import { readTree, writeTree, type TreePage } from '../src/nav/tree.js';
import type { DiscoveryResult } from '../src/scrape/discovery.js';
import { offlineHostLookup } from './helpers/fixture-fetcher.js';

const repo = fileURLToPath(new URL('../../../', import.meta.url));
const ORIGIN = 'https://acme.example';
const SPEC_URL = `${ORIGIN}/docs/api-reference/endpoint/orders/orders-api.yaml`;
const LLMS = `# Acme\n\n- [Create order](${ORIGIN}/docs/api-reference/endpoint/orders/create-order.md): Create an order.\n\n## OpenAPI Specs\n\n- [orders-api](/docs/api-reference/endpoint/orders/orders-api.yaml)\n`;

/** An endpoint page as Mintlify serves it: its manifest names the spec file it renders from. */
const page = (specFile: string | undefined) => `<html><body><template data-mint="manifest">${JSON.stringify({
  nav: { tabs: [] },
  page: {
    pageMetadata: { title: 'Create order', openapi: 'POST /v1/orders', href: '/api-reference/endpoint/orders/create-order' },
    ...(specFile ? { openApiReferenceData: { originalFileLocation: specFile } } : {}),
    mdx: { mdxSource: { compiledSource: '"use strict";const{jsx:_jsx}=arguments[0];const{useMDXComponents:_provideComponents}=arguments[0];function _createMdxContent(props){const _components={p:`p`,..._provideComponents(),...props.components};return _jsx(_components.p,{children:`Create an order for a customer.`})}return{default:_createMdxContent};' } },
  },
})}</template></body></html>`;
const published = (info: string) => `Create an order for a customer.\n\n## OpenAPI\n\n\`\`\`\`yaml ${info}\nopenapi: 3.0.3\ninfo:\n  title: Orders\n  version: 1.0.0\npaths: {}\n\`\`\`\`\n`;
const endpoint = (specFile: string | undefined, info: string, captured: ReadonlySet<string> = new Set([SPEC_URL])) => markdownToIr(livePageBody('mintlify', published(info), page(specFile), `${ORIGIN}/docs/api-reference/endpoint/orders/create-order`, captured).body, { platform: 'mintlify', file: 'create-order', pageId: 'p', title: 'Create order' });

describe('the OpenAPI files a Mintlify llms.txt lists', () => {
  it('are specs to capture, not pages', () => {
    const index = parseLlmsIndex(LLMS, `${ORIGIN}/docs/llms.txt`);
    expect(index.entries.map((entry) => entry.mdUrl)).toEqual([`${ORIGIN}/docs/api-reference/endpoint/orders/create-order.md`]);
    expect(index.specs).toEqual([{ title: 'orders-api', url: SPEC_URL }]);
  });

  it('are only those under its "OpenAPI Specs" heading: a .yaml page listed elsewhere stays a page', () => {
    const index = parseLlmsIndex(`# Acme\n\n- [Config file](${ORIGIN}/docs/config.yaml)\n`, `${ORIGIN}/docs/llms.txt`);
    expect(index.specs).toEqual([]);
    expect(index.entries.map((entry) => entry.mdUrl)).toEqual([`${ORIGIN}/docs/config.yaml`]);
  });

  it('are captured whole at acquire, beside any spec the operator supplies', async () => {
    const workspace = mkdtempSync(join(tmpdir(), 'dai-llms-specs-')); ensureWorkspace(workspace);
    writeFileSync(join(workspace, 'inventory', 'llms.json'), JSON.stringify({ url: `${ORIGIN}/docs/llms.txt`, entries: [], specs: [{ title: 'orders-api', url: SPEC_URL }] }));
    const yaml = 'openapi: 3.0.3\ninfo:\n  title: Orders\n  version: 1.0.0\npaths:\n  /v1/orders:\n    post:\n      responses:\n        "200":\n          description: ok\n';
    const fetcher = new Fetcher({ workspace, lookup: offlineHostLookup, rps: 1000, respectRobots: false, fetchImpl: async (input) => (String(input) === SPEC_URL ? new Response(yaml, { status: 200, headers: { 'content-type': 'text/yaml' } }) : new Response('', { status: 404 })) });
    const capture = await captureOpenapi({ workspace, session: { source: { kind: 'url', location: `${ORIGIN}/docs`, platform: 'mintlify' }, hashes: {} } as unknown as Session, tree: { scope: 'full', platform: 'mintlify', pages: [] }, supplied: [], concurrency: 1, fetcher });
    expect(capture).toMatchObject({ documents: 1, operations: 1 });
    expect(JSON.parse(readFileSync(join(workspace, 'inventory', 'openapi.json'), 'utf8')).documents[0]).toMatchObject({ source: SPEC_URL, file: capturedSpecFile(SPEC_URL) });
  });
});

describe('a spec llms.txt lists that the platform cannot read', () => {
  it('is recorded and named, and the specs beside it are still captured', async () => {
    const workspace = mkdtempSync(join(tmpdir(), 'dai-llms-specs-issues-')); ensureWorkspace(workspace);
    const swagger = `${ORIGIN}/docs/legacy.yaml`; const gone = `${ORIGIN}/docs/gone.yaml`;
    writeFileSync(join(workspace, 'inventory', 'llms.json'), JSON.stringify({ url: `${ORIGIN}/docs/llms.txt`, entries: [], specs: [SPEC_URL, swagger, gone].map((url) => ({ title: url, url })) }));
    const bodies: Record<string, string> = { [SPEC_URL]: 'openapi: 3.0.3\ninfo:\n  title: Orders\n  version: 1.0.0\npaths: {}\n', [swagger]: 'swagger: "2.0"\ninfo:\n  title: Legacy\n  version: 1.0.0\npaths: {}\n' };
    const fetcher = new Fetcher({ workspace, lookup: offlineHostLookup, rps: 1000, respectRobots: false, fetchImpl: async (input) => (bodies[String(input)] ? new Response(bodies[String(input)], { status: 200, headers: { 'content-type': 'text/yaml' } }) : new Response('', { status: 404 })) });
    const capture = await captureOpenapi({ workspace, session: { source: { kind: 'url', location: `${ORIGIN}/docs`, platform: 'mintlify' }, hashes: {} } as unknown as Session, tree: { scope: 'full', platform: 'mintlify', pages: [] }, supplied: [], concurrency: 1, fetcher });

    expect(capture.documents).toBe(1);
    expect(capture.notCaptured).toEqual([{ url: swagger, issue: expect.stringContaining('supports OpenAPI 3.0 and 3.1') }, { url: gone, issue: expect.stringContaining('HTTP 404') }]);
    expect(JSON.parse(readFileSync(join(workspace, 'report', 'openapi-specs-not-captured.json'), 'utf8'))).toEqual(capture.notCaptured);
  });
});

describe('a pinned capture and the specs a rebuilt discovery finds in llms.txt', () => {
  it('stays as pinned when nothing new is listed, and otherwise gains only the new spec, never fetching the pinned one again', async () => {
    const workspace = mkdtempSync(join(tmpdir(), 'dai-llms-specs-pin-')); ensureWorkspace(workspace);
    const added = `${ORIGIN}/docs/api-reference/endpoint/payments/payments-api.yaml`;
    const spec = (title: string, path: string) => `openapi: 3.0.3\ninfo:\n  title: ${title}\n  version: 1.0.0\npaths:\n  ${path}:\n    get:\n      responses:\n        "200":\n          description: ok\n`;
    const bodies: Record<string, string> = { [SPEC_URL]: spec('Orders', '/v1/orders'), [added]: spec('Payments', '/v1/payments') };
    const fetched: string[] = [];
    const fetcher = new Fetcher({ workspace, lookup: offlineHostLookup, rps: 1000, respectRobots: false, fetchImpl: async (input) => { fetched.push(String(input)); return bodies[String(input)] ? new Response(bodies[String(input)], { status: 200, headers: { 'content-type': 'text/yaml' } }) : new Response('', { status: 404 }); } });
    const list = (urls: string[]) => writeFileSync(join(workspace, 'inventory', 'llms.json'), JSON.stringify({ url: `${ORIGIN}/docs/llms.txt`, entries: [], specs: urls.map((url) => ({ title: url, url })) }));
    const session = { source: { kind: 'url', location: `${ORIGIN}/docs`, platform: 'mintlify' }, hashes: {} } as unknown as Session;
    const capture = () => captureOpenapi({ workspace, session, tree: { scope: 'full', platform: 'mintlify', pages: [] }, supplied: [], concurrency: 1, fetcher });

    list([SPEC_URL]);
    session.hashes.openapi = (await capture()).hash;
    fetched.length = 0;
    expect(await capture()).toMatchObject({ hash: session.hashes.openapi, documents: 1 });
    expect(fetched).toEqual([]);

    list([SPEC_URL, added]);
    const extended = await capture();
    expect(extended).toMatchObject({ documents: 2, operations: 2 });
    expect(fetched.every((url) => url === added)).toBe(true);
    const manifest = JSON.parse(readFileSync(join(workspace, 'inventory', 'openapi.json'), 'utf8'));
    expect(manifest.roots).toEqual([SPEC_URL, added]);
    expect(manifest.operations.map((operation: { path: string }) => operation.path)).toEqual(['/v1/orders', '/v1/payments']);
  });

  it('tries a spec an earlier acquire could not take again, and drops it from the report once it is captured', async () => {
    const workspace = mkdtempSync(join(tmpdir(), 'dai-llms-specs-retry-')); ensureWorkspace(workspace);
    writeFileSync(join(workspace, 'inventory', 'llms.json'), JSON.stringify({ url: `${ORIGIN}/docs/llms.txt`, entries: [], specs: [{ title: 'orders-api', url: SPEC_URL }] }));
    let up = false;
    const fetcher = new Fetcher({ workspace, lookup: offlineHostLookup, rps: 1000, respectRobots: false, fetchImpl: async () => up ? new Response('openapi: 3.0.3\ninfo:\n  title: Orders\n  version: 1.0.0\npaths: {}\n', { status: 200, headers: { 'content-type': 'text/yaml' } }) : new Response('', { status: 404 }) });
    const session = { source: { kind: 'url', location: `${ORIGIN}/docs`, platform: 'mintlify' }, hashes: {} } as unknown as Session;
    const capture = () => captureOpenapi({ workspace, session, tree: { scope: 'full', platform: 'mintlify', pages: [] }, supplied: [], concurrency: 1, fetcher });

    expect((await capture()).notCaptured).toEqual([{ url: SPEC_URL, issue: expect.stringContaining('HTTP 404') }]);
    up = true;
    expect(await capture()).toMatchObject({ documents: 1, notCaptured: [] });
    expect(JSON.parse(readFileSync(join(workspace, 'report', 'openapi-specs-not-captured.json'), 'utf8'))).toEqual([]);
  });
});

describe('an endpoint page whose published Markdown names no spec file', () => {
  it('binds to the published spec its manifest names, captured whole, and leaves the section out of the body', () => {
    const doc = endpoint('api-reference/endpoint/orders/orders-api.yaml', 'POST /v1/orders');

    expect(doc.frontmatter.openapi).toBe(`api-reference/${capturedSpecFile(SPEC_URL)} POST /v1/orders`);
    expect(doc.openapiOperation).toEqual({ spec: capturedSpecFile(SPEC_URL), method: 'POST', path: '/v1/orders', document: '', specUrl: SPEC_URL });
    expect(JSON.stringify(doc.children)).not.toMatch(/OpenAPI|openapi: 3/);
  });

  it('binds by address too when the section names the manifest\'s own file', () => {
    expect(endpoint('api-reference/endpoint/orders/orders-api.yaml', 'api-reference/endpoint/orders/orders-api.yaml POST /v1/orders').openapiOperation?.specUrl).toBe(SPEC_URL);
  });

  it('keeps a section naming another file, or a page whose manifest names none, as before: the fragment is assembled', () => {
    const other = endpoint('api-reference/endpoint/orders/orders-api.yaml', 'openapi.json POST /v1/orders').openapiOperation;
    expect(other).toMatchObject({ spec: 'openapi.json' });
    expect(other).not.toHaveProperty('specUrl');
    expect(endpoint(undefined, 'openapi.json POST /v1/orders').openapiOperation).toMatchObject({ spec: 'openapi.json' });
    expect(endpoint(undefined, 'POST /v1/orders').openapiOperation).toBeUndefined();
  });

  it('keeps the published section when its spec was not captured, so the page keeps the fragment it carries', () => {
    const named = endpoint('api-reference/endpoint/orders/orders-api.yaml', 'api-reference/endpoint/orders/orders-api.yaml POST /v1/orders', new Set());
    expect(named.openapiOperation).toMatchObject({ spec: 'api-reference/endpoint/orders/orders-api.yaml', document: expect.stringContaining('openapi: 3.0.3') });
    expect(named.openapiOperation).not.toHaveProperty('specUrl');
    expect(endpoint('api-reference/endpoint/orders/orders-api.yaml', 'POST /v1/orders', new Set()).openapiOperation).toBeUndefined();
  });

  it('reads a spec the section names by address as one captured, not assembled', () => {
    const section = mintlifyOperationSection(markdownToIr(`## OpenAPI\n\n\`\`\`yaml ${SPEC_URL} post /v1/x\nopenapi: 3.0.3\n\`\`\`\n`, { platform: 'generic', file: 'x', pageId: 'x' }).children);
    expect(section?.operation).toEqual({ spec: capturedSpecFile(SPEC_URL), method: 'POST', path: '/v1/x', document: '', specUrl: SPEC_URL });
  });
});

describe('a capture taken before the migrator read llms.txt specs as specs', () => {
  /**
   * discover recorded the spec as an llms.txt page, acquire stopped on it, and a person excluded it so
   * acquire could complete: a live migration's state before it is rebased onto this build.
   */
  function frozenWorkspace(): string {
    const workspace = mkdtempSync(join(tmpdir(), 'dai-llms-specs-rebase-'));
    ensureWorkspace(workspace);
    const pageUrl = `${ORIGIN}/docs/api-reference/endpoint/orders/create-order`;
    const discovery: DiscoveryResult = {
      pages: [pageUrl, SPEC_URL].map((url, index) => ({ url, reasons: ['llms-txt'], orderHint: index, orderSource: 'sitemap' as const })),
      llms: { url: `${ORIGIN}/docs/llms.txt`, entries: [
        { title: 'Create order', mdUrl: `${pageUrl}.md`, path: '/docs/api-reference/endpoint/orders/create-order' },
        { title: 'orders-api', mdUrl: SPEC_URL, path: '/docs/api-reference/endpoint/orders/orders-api.yaml' },
      ] },
      failures: [], truncated: false, sitemaps: { sources: [], entries: [], truncated: false }, canonicalHosts: [],
    };
    writeFileSync(join(workspace, 'source-cache', 'discovery-result.json'), JSON.stringify(discovery), { mode: 0o600 });
    // the index as the fetcher cached it when discover read it, which an offline rebuild reads again
    writeFileSync(join(workspace, 'source-cache', `${sha256(`${ORIGIN}/docs/llms.txt`)}.json`), JSON.stringify({ url: `${ORIGIN}/docs/llms.txt`, finalUrl: `${ORIGIN}/docs/llms.txt`, status: 200, contentType: 'text/plain', body: LLMS, fetchedAt: '2026-01-01T00:00:00.000Z', fromCache: false }), { mode: 0o600 });
    const manifest = liveSourceManifest({ location: `${ORIGIN}/docs`, platform: 'mintlify', contentContractVersion: '0.1.0', capturedAt: '2026-01-01T00:00:00.000Z' }, discovery);
    const manifestHash = writeSourceManifest(workspace, manifest);
    mkdirSync(join(workspace, 'source-cache', 'acquired'), { recursive: true, mode: 0o700 });
    const pages: TreePage[] = manifest.pages.map((entry, index) => ({ id: entry.pageId, title: `Page ${index}`, source: entry.location, group: [], order: index, migrate: entry.location !== SPEC_URL }));
    const spec = manifest.pages.find((entry) => entry.location === SPEC_URL)!;
    writeFileSync(join(workspace, 'plan', 'scope-decisions.yaml'), `excluded:\n  - pageId: ${spec.pageId}\n    sourceId: ${spec.sourceId}\n    reason: an OpenAPI file, not a page\n    approvedBy: Reviewer\n`, { mode: 0o600 });
    const html = page('api-reference/endpoint/orders/orders-api.yaml');
    writeFileSync(acquiredPath(workspace, pages.find((entry) => entry.source === pageUrl)!.id), JSON.stringify({ url: pageUrl, html, htmlSha256: sha256(html), contentType: 'text/html' }), { mode: 0o600 });
    writeTree(workspace, { scope: 'full', platform: 'mintlify', pages });
    const session: Session = {
      migrationId: 'mig-llms-specs', createdAt: '2026-01-01T00:00:00.000Z',
      source: { kind: 'url', location: `${ORIGIN}/docs`, platform: 'mintlify' },
      target: { landing: 'demo-org' }, scope: 'full', customerAuthorisedCrawl: true, fidelityMode: 'exact',
      migrator: captureMigratorProvenance({ repoRoot: repo, packageVersion: '0.1.0' }),
      versions: { core: '0.1.0', contentContract: '0.1.0', parsers: {} },
      hashes: { sourceManifest: manifestHash },
      stages: { discover: { status: 'done' }, acquire: { status: 'done' } },
    };
    session.hashes.acquisition = pinAcquisition(workspace, manifest, pages.filter((entry) => entry.migrate), false).hash;
    writeSession(workspace, session);
    return workspace;
  }
  const cli = (workspace: string, ...args: string[]): string => execFileSync(
    process.execPath,
    [join(repo, 'node_modules/tsx/dist/cli.mjs'), join(repo, 'packages/migrate-core/src/cli.ts'), ...args, '--workspace', workspace],
    { cwd: repo, env: Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^(DAI_|MIGRATION_|FIRECRAWL_|README_)/.test(key))), encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] },
  );

  it('re-reads it as a spec offline: it leaves the tree and the frozen universe, and is recorded for acquire to capture', () => {
    const workspace = frozenWorkspace();
    const out = cli(workspace, 'discover', '--offline');

    expect(out).toContain('1 OpenAPI spec(s) the site\'s llms.txt lists left the frozen source universe as pages; acquire captures them as specs');
    expect(readTree(workspace).pages.map((entry) => entry.source)).toEqual([`${ORIGIN}/docs/api-reference/endpoint/orders/create-order`]);
    expect(readSourceManifest(workspace)!.pages.map((entry) => entry.location)).toEqual([`${ORIGIN}/docs/api-reference/endpoint/orders/create-order`]);
    expect(JSON.parse(readFileSync(join(workspace, 'inventory', 'llms.json'), 'utf8')).specs).toEqual([{ title: 'orders-api', url: SPEC_URL }]);
    expect(readSession(workspace).hashes.sourceManifest).toBeTruthy();
    expect(existsSync(join(workspace, 'inventory', 'openapi.json'))).toBe(false);
  }, 60_000);
});
