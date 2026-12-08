/**
 * Mintlify's own docs (mintlify/docs) as they state themselves: docs.json split across files with
 * `$ref` (each language, and the redirects), sections that open on a `root` page, a migration guide
 * from ReadMe at migration/readme beside the section's migration/index, and <Visibility> by audience.
 * Before, the referenced files were never read, every root page was left out, and the links to them
 * pointed nowhere.
 */
import { describe, expect, it } from 'vitest';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readMintlifyRepo } from '../src/adapters/mintlify.js';
import { nativeSourceManifest } from '../src/evidence/capture.js';
import { freezeDirectory } from '../src/evidence/manifest.js';
import { markdownToIr } from '../src/ir/from-markdown.js';
import { docToMdx } from '../src/ir/to-dai-mdx.js';
import { RulesEngine, loadMappings } from '../src/components/rules-engine.js';
import { Ledger } from '../src/ledger/dispositions.js';
import { DecisionLog } from '../src/log/decisions.js';
import { ensureWorkspace } from '../src/session/workspace.js';
import { siteLinkResolver, siteLinksFor } from '../src/urls/site-links.js';
import type { SourceNavigationNode, Tree } from '../src/nav/tree.js';

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const page = (title: string, body = `${title} body.`): string => `---\ntitle: ${title}\n---\n\n${body}\n`;

function repo(extra: Record<string, string> = {}): string {
  const root = mkdtempSync(join(tmpdir(), 'dai-mintlify-docsjson-'));
  const files: Record<string, string> = {
    'docs.json': JSON.stringify({
      name: 'Acme',
      navigation: {
        languages: [
          { language: 'en', tabs: [{ tab: 'Docs', groups: [
            { group: 'Get started', pages: ['quickstart'] },
            { group: 'Migration guide', root: 'migration/index', pages: ['migration/readme'] },
          ] }] },
          { $ref: './fr.json' },
        ],
      },
      redirects: { $ref: './redirects.json' },
    }),
    'fr.json': JSON.stringify({ language: 'fr', tabs: [{ tab: 'Docs', groups: [{ group: 'Démarrer', pages: ['fr/quickstart'] }] }] }),
    'redirects.json': JSON.stringify([{ source: '/guides/git', destination: '/quickstart' }]),
    'quickstart.mdx': page('Quickstart', 'Read the [migration guide](/migration).'),
    'migration/index.mdx': page('Migration'),
    'migration/readme.mdx': page('Migrating from ReadMe'),
    'fr/quickstart.mdx': page('Démarrage rapide'),
    ...extra,
  };
  for (const [file, content] of Object.entries(files)) {
    mkdirSync(join(root, dirname(file)), { recursive: true });
    writeFileSync(join(root, file), content);
  }
  return root;
}

const groups = (nodes: SourceNavigationNode[]): Array<Extract<SourceNavigationNode, { type: 'group' }>> =>
  nodes.flatMap((node) => (node.type === 'group' ? [node, ...groups(node.children)] : []));

describe('a docs.json split across files with $ref', () => {
  it('reads each referenced language, so every language is a language of the site', () => {
    const read = readMintlifyRepo(repo());
    expect(groups(read.tree.navigation!).filter((group) => group.kind === 'language').map((group) => group.label)).toEqual(['en', 'fr']);
    expect(read.tree.pages.map((entry) => entry.source)).toContain('fr/quickstart.mdx');
    expect(read.missing).toEqual([]);
  });

  it('carries the redirects kept in their own file', () => {
    expect(JSON.stringify(readMintlifyRepo(repo()).redirects)).toContain('/guides/git');
  });

  it('reports a reference to a file the repository does not have, apart from missing pages', () => {
    const read = readMintlifyRepo(repo({ 'docs.json': JSON.stringify({ name: 'Acme', navigation: { languages: [{ $ref: './de.json' }] } }) }));
    expect(read.unresolvedReferences).toEqual(['./de.json']);
    expect(read.missing).toEqual([]);
  });

  it('refuses a reference to the folder above the repository, as one to a file above it', () => {
    const read = readMintlifyRepo(repo({ 'docs.json': JSON.stringify({ name: 'Acme', navigation: { languages: [{ $ref: '..' }, { $ref: '../de.json' }] } }) }));
    expect(read.unresolvedReferences).toEqual(['..', '../de.json']);
  });

  it('reads a reference starting with / from the repository root, and stops a cycle, in the adapter and the source universe alike', () => {
    const files = {
      'docs.json': JSON.stringify({ name: 'Acme', navigation: { languages: [{ $ref: '/nav/en.json' }] } }),
      'nav/en.json': JSON.stringify({ language: 'en', tabs: [{ tab: 'Docs', groups: [{ group: 'Start', pages: ['quickstart'] }, { $ref: './loop.json' }] }] }),
      'nav/loop.json': JSON.stringify({ group: 'Loop', pages: [{ $ref: '/nav/loop.json' }] }),
    };
    const source = repo(files);
    const read = readMintlifyRepo(source);
    expect(read.tree.pages.map((entry) => entry.source)).toEqual(['quickstart.mdx']);
    expect(read.unresolvedReferences).toEqual(['/nav/loop.json']);
    const frozenRoot = join(mkdtempSync(join(tmpdir(), 'dai-mintlify-ref-ws-')), 'frozen');
    const manifest = nativeSourceManifest({ platform: 'mintlify', kind: 'repo', root: frozenRoot, freeze: freezeDirectory(source, frozenRoot), location: source, contentContractVersion: '0.1.0', capturedAt: '2026-01-01T00:00:00.000Z' });
    expect(manifest.pages.map((entry) => entry.location)).toEqual(['quickstart.mdx']);
    expect(manifest.issues).toEqual(['docs.json: $ref /nav/loop.json names no file in the repository']);
  });

  it('counts the same pages in the source universe as the navigation places', () => {
    const source = repo();
    const frozenRoot = join(mkdtempSync(join(tmpdir(), 'dai-mintlify-docsjson-ws-')), 'frozen');
    const manifest = nativeSourceManifest({ platform: 'mintlify', kind: 'repo', root: frozenRoot, freeze: freezeDirectory(source, frozenRoot), location: source, contentContractVersion: '0.1.0', capturedAt: '2026-01-01T00:00:00.000Z' });
    expect(manifest.pages.map((entry) => entry.location).sort()).toEqual(['fr/quickstart.mdx', 'migration/index.mdx', 'migration/readme.mdx', 'quickstart.mdx']);
    expect(manifest.indexes.map((index) => index.location)).toEqual(['docs.json', 'fr.json']);
    expect(manifest.issues).toEqual([]);
  });
});

describe('a Mintlify group that opens on its root page', () => {
  it('reads the root page as the section\'s own page', () => {
    const read = readMintlifyRepo(repo());
    const guide = groups(read.tree.navigation!).find((group) => group.label === 'Migration guide')!;
    const own = read.tree.pages.find((entry) => entry.source === 'migration/index.mdx')!;
    expect(guide.pageId).toBe(own.id);
    expect(guide.children.map((child) => child.type === 'page' && read.tree.pages.find((entry) => entry.id === child.pageId)?.source)).toEqual(['migration/readme.mdx']);
  });

  it('keeps a labelled group or tab holding only its root as a container that opens on it, with its own label and icon', () => {
    const read = readMintlifyRepo(repo({
      'docs.json': JSON.stringify({ name: 'Acme', navigation: { tabs: [
        { tab: 'Docs', groups: [{ group: 'Start here', icon: 'rocket', root: 'quickstart' }, { group: 'Migration guide', pages: ['migration/readme'] }] },
        { tab: 'Changelog', root: 'migration/index' },
      ] } }),
    }));
    const id = (source: string) => read.tree.pages.find((entry) => entry.source === source)!.id;
    const all = groups(read.tree.navigation!);
    expect(all.find((group) => group.label === 'Start here')).toMatchObject({ icon: 'rocket', pageId: id('quickstart.mdx'), children: [] });
    expect(all.find((group) => group.label === 'Changelog')).toMatchObject({ kind: 'tab', pageId: id('migration/index.mdx'), children: [] });
    expect(read.tree.navigation!.map((node) => node.type === 'group' && node.label)).toEqual(['Docs', 'Changelog']);
  });

  it('sends a link to the section\'s address to its index, beside a readme page of its own', () => {
    const tree: Tree = { scope: 'full', platform: 'mintlify', pages: [
      { id: 'index', title: 'Migration', source: 'migration/index.mdx', group: [], order: 0, oldPath: '/migration/index', newPath: 'migration/index', migrate: true },
      { id: 'readme', title: 'Migrating from ReadMe', source: 'migration/readme.mdx', group: [], order: 1, oldPath: '/migration/readme', newPath: 'migration/readme', migrate: true },
    ] };
    const resolve = siteLinkResolver(siteLinksFor(tree));
    expect(resolve('/migration', 'quickstart.mdx')).toMatchObject({ target: '/migration/index', kind: 'route' });
    expect(resolve('/migration/readme', 'quickstart.mdx')).toMatchObject({ target: '/migration/readme', kind: 'route' });
    // the same in the other order: the address decides, not which page came first
    const reversed = siteLinkResolver(siteLinksFor({ ...tree, pages: [...tree.pages].reverse() }));
    expect(reversed('/migration', 'quickstart.mdx')).toMatchObject({ target: '/migration/index', kind: 'route' });
  });

  it('gives a folder\'s address to a page at that address over the folder\'s readme, and refuses two pages at one address', () => {
    const page = (id: string, source: string, newPath: string) => ({ id, title: id, source, group: [], order: 0, oldPath: `/${source.replace(/\.mdx?$/, '')}`, newPath, migrate: true });
    const tree: Tree = { scope: 'full', platform: 'mintlify', pages: [page('readme', 'guide/readme.mdx', 'guide/readme'), page('guide', 'guide.mdx', 'guide')] };
    for (const pages of [tree.pages, [...tree.pages].reverse()]) expect(siteLinkResolver(siteLinksFor({ ...tree, pages }))('/guide', 'x.mdx')).toMatchObject({ target: '/guide', kind: 'route' });
    expect(() => siteLinksFor({ ...tree, pages: [page('a', 'guide.mdx', 'guide-a'), page('b', 'guide.md', 'guide-b')] })).toThrow(/maps to both/);
  });
});

/** A page of a Mintlify repository, converted by the Mintlify table and the generic one after it. */
function convertMintlify(source: string): { mdx: string; decisions: string } {
  const w = mkdtempSync(join(tmpdir(), 'dai-mintlify-mapping-')); ensureWorkspace(w);
  const engine = new RulesEngine({ platform: 'mintlify', mappings: loadMappings([join(repoRoot, 'skills/migrate-mintlify-to-documentation-ai/mappings/mintlify.yaml'), join(repoRoot, 'skills/migrate-generic-to-documentation-ai/mappings/generic.yaml')]), ledger: new Ledger(w), log: new DecisionLog(w) });
  const mdx = docToMdx(engine.resolveDoc(markdownToIr(source, { platform: 'mintlify', file: 'quickstart.mdx', pageId: 'p', title: 'Quickstart' })));
  return { mdx, decisions: readFileSync(join(w, 'logging', 'decisions.jsonl'), 'utf8') };
}

describe('<Visibility>', () => {
  const VISIBILITY = [
    '<Visibility for="humans">\nShown to readers.\n</Visibility>',
    '<Visibility for="signed-out">\nShown to signed-out readers.\n</Visibility>',
    '<Visibility for="agents">\nInstructions for an agent.\n</Visibility>',
    '<Visibility for="signed-in">\nShown to signed-in readers.\n</Visibility>',
  ].join('\n\n');

  it('shows what a signed-out reader saw, and leaves out the rest with the reason', () => {
    const { mdx, decisions } = convertMintlify(VISIBILITY);

    expect(mdx).toContain('Shown to readers.');
    expect(mdx).toContain('Shown to signed-out readers.');
    expect(mdx).not.toContain('Instructions for an agent.');
    expect(mdx).not.toContain('Shown to signed-in readers.');
    expect(mdx).not.toContain('Visibility');
    expect(decisions).toContain('content for AI tools only');
  });
});

describe('a Mintlify callout read from the rendered page', () => {
  it('names its kind through the contract\'s map, as the platform writes it', () => {
    expect(convertMintlify('<Callout kind="warning">\nCareful.\n</Callout>').mdx).toContain('<Callout kind="alert">');
    expect(convertMintlify('<Callout kind="note">\nRead this.\n</Callout>').mdx).toContain('<Callout kind="info">');
  });
});

describe('a Mintlify <video>', () => {
  it('states its spoken description, aria-label, as the Video\'s title', () => {
    expect(convertMintlify('<video src="https://cdn.acme.test/demo.mp4" aria-label="Sending a first email" controls />').mdx).toContain('title="Sending a first email"');
  });
});
