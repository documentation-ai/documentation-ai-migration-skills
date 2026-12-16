/**
 * Mintlify's search boost (mintlify.com/docs/optimize/search): `boost` in a page's frontmatter, or on a
 * navigation group, whose pages inherit it from the nearest group that sets one; a page's own value wins.
 * The platform sets a boost on pages only, so a group's is written on each page inside it. Mintlify takes
 * any positive number; the platform ranks within 0.1 to 10, so a value outside is brought into range and
 * named in the report.
 */
import { describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { groupSearchBoosts, sourceNavigationFromDiscovered } from '../src/nav/tree.js';
import { extractMintlifyNavigation } from '../src/scrape/discovery.js';

const REPO = fileURLToPath(new URL('../../../', import.meta.url));
const SOURCE: Record<string, string> = {
  'docs.json': JSON.stringify({
    name: 'Acme',
    navigation: { groups: [
      { group: 'API v1', boost: 0.25, pages: ['api/v1/create-key', 'api/v1/pinned', { group: 'Legacy', boost: 20, pages: ['legacy/rotate-key'] }] },
      { group: 'API v2', pages: ['api/v2/create-key'] },
    ] },
  }),
  'api/v1/create-key.mdx': '---\ntitle: Create a key (v1)\n---\n\nv1.\n',
  'api/v1/pinned.mdx': '---\ntitle: Pinned\nboost: 2\n---\n\nPinned.\n',
  'legacy/rotate-key.mdx': '---\ntitle: Rotate a key\n---\n\nRotate.\n',
  'api/v2/create-key.mdx': '---\ntitle: Create a key\n---\n\nv2.\n',
};

/** Runs the CLI over a Mintlify repository up to verify, and reads what it wrote. */
function migrate() {
  const root = mkdtempSync(join(tmpdir(), 'dai-search-boost-')); const workspace = join(root, 'ws'); const source = join(root, 'source'); const clone = join(root, 'handbook');
  for (const [file, text] of Object.entries(SOURCE)) { mkdirSync(dirname(join(source, file)), { recursive: true }); writeFileSync(join(source, file), text); }
  const env = { ...Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^(DAI_|MIGRATION_|FIRECRAWL_|README_|R2_|AWS_)/.test(key))), MIGRATION_WORKSPACE: workspace, GIT_CONFIG_GLOBAL: join(root, 'gitconfig'), GIT_CONFIG_NOSYSTEM: '1' };
  const git = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, env, stdio: 'ignore' });
  // a bare repository stands in for the git host the clone came from
  writeFileSync(join(root, 'gitconfig'), `[url "file://${join(root, 'host.git')}"]\n\tinsteadOf = https://github.com/acme-docs/handbook.git\n[user]\n\tname = Test\n\temail = test@example.com\n[init]\n\tdefaultBranch = main\n`);
  git(root, 'init', '--bare', 'host.git'); git(root, 'clone', 'https://github.com/acme-docs/handbook.git', clone);
  writeFileSync(join(clone, 'documentation.json'), '{"name":"Handbook","navigation":{"pages":[]}}\n');
  git(clone, 'add', '-A'); git(clone, 'commit', '-m', 'quickstart'); git(clone, 'push', '-u', 'origin', 'main');
  const cli = (...args: string[]) => execFileSync(process.execPath, [join(REPO, 'node_modules/tsx/dist/cli.mjs'), join(REPO, 'packages/migrate-core/src/cli.ts'), ...args], { cwd: REPO, env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  cli('init', '--source', source, '--platform', 'mintlify', '--clone', clone, '--template', 'atlas');
  cli('discover'); cli('approve', '--gate', '1', '--by', 'owner'); cli('acquire'); cli('inventory'); cli('plan'); cli('approve', '--gate', '2', '--by', 'owner');
  cli('assets', '--organization-id', 'org-1', '--documentation-id', 'doc-1', '--project-name', 'Handbook'); cli('convert'); cli('nav');
  let verified = '';
  // verify exits 1 while any gate is open; its output lists each one
  try { verified = cli('verify'); } catch (error) { verified = String((error as { stdout?: string }).stdout); }
  const written = (path: string) => readFileSync(join(workspace, 'output', path), 'utf8');
  return { written, verified, boostOf: (page: string) => /^boost: (.+)$/m.exec(written(`${page}.mdx`))?.[1] };
}

describe('Mintlify search boost', () => {
  it("writes a group's boost on its pages, keeps a page's own, and passes the release checks", () => {
    const { written, verified, boostOf } = migrate();

    expect(boostOf('api/v1/create-key')).toBe('0.25');
    expect(boostOf('api/v1/pinned')).toBe('2');
    expect(boostOf('legacy/rotate-key')).toBe('10');
    expect(boostOf('api/v2/create-key')).toBeUndefined();
    expect(written('documentation.json')).not.toContain('boost');
    expect(written('../report/search-boost-pages.json')).toContain('search boost 20 is outside 0.1 to 10, written as 10');
    expect(verified).toContain('✔ serialized-output-exact');
  }, 120_000);

  it('keeps the larger boost for a page placed in two groups, where a group with none counts as 1', () => {
    const boosts = groupSearchBoosts([
      { type: 'group', label: 'API v1', boost: 0.25, children: [{ type: 'page', pageId: 'in-both' }, { type: 'page', pageId: 'in-v1' }] },
      { type: 'group', label: 'Start here', children: [{ type: 'page', pageId: 'in-both' }] },
    ]);

    expect([...boosts]).toEqual([['in-v1', 0.25]]);
  });

  // mintlify.com/docs/optimize/search, read 2026-12-16: the manifest states {"group":"Get started","boost":2,"pages":[…]}
  it("reads a group's boost from the manifest a live site serves, for the page the group opens on too", () => {
    const manifest = { nav: { tabs: [{ tab: 'Documentation', groups: [{ group: 'Get started', boost: 2, root: { title: 'Overview', href: '/overview' }, pages: [{ title: 'Quickstart', href: '/quickstart' }] }] }] } };
    const html = `<html><body><main><h1>Overview</h1></main><template data-mint="manifest">${JSON.stringify(manifest)}</template></body></html>`;
    const { navigation } = extractMintlifyNavigation(html, 'https://acme.example/overview')!;

    expect([...groupSearchBoosts(sourceNavigationFromDiscovered(navigation, (url) => new URL(url).pathname))]).toEqual([['/overview', 2], ['/quickstart', 2]]);
  });
});
