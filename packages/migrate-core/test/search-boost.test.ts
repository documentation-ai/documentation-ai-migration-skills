/**
 * Mintlify's search boost (mintlify.com/docs/optimize/search): `boost` on a navigation group, which its
 * pages inherit, and `boost` in a page's frontmatter. Mintlify takes any positive number; the platform
 * ranks within 0.1 to 10, so a value outside is brought into range and named in the report.
 */
import { describe, expect, it } from 'vitest';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { readMintlifyRepo } from '../src/adapters/mintlify.js';
import { markdownToIr } from '../src/ir/from-markdown.js';
import { docToMdx } from '../src/ir/to-dai-mdx.js';
import { buildDocumentationNavigation, searchBoostInRange } from '../src/nav/tree.js';

function repo(): string {
  const root = mkdtempSync(join(tmpdir(), 'dai-mintlify-boost-'));
  const files: Record<string, string> = {
    'docs.json': JSON.stringify({
      name: 'Acme',
      navigation: {
        groups: [
          { group: 'API v1', boost: 0.25, pages: ['api/v1/create-key', { group: 'Legacy', boost: 20, pages: ['api/v1/rotate-key'] }] },
          { group: 'API v2', pages: ['api/v2/create-key'] },
        ],
      },
    }),
    'api/v1/create-key.mdx': '---\ntitle: Create a key (v1)\n---\n\nv1.\n',
    'api/v1/rotate-key.mdx': '---\ntitle: Rotate a key\n---\n\nRotate.\n',
    'api/v2/create-key.mdx': '---\ntitle: Create a key\nboost: 3\n---\n\nv2.\n',
  };
  for (const [file, content] of Object.entries(files)) {
    mkdirSync(join(root, dirname(file)), { recursive: true });
    writeFileSync(join(root, file), content);
  }
  return root;
}

function groupBoosts(node: unknown): Array<[string, unknown]> {
  if (Array.isArray(node)) return node.flatMap(groupBoosts);
  if (!node || typeof node !== 'object') return [];
  const entry = node as Record<string, unknown>;
  const own: Array<[string, unknown]> = typeof entry.group === 'string' ? [[entry.group, entry.boost]] : [];
  return [...own, ...Object.values(entry).flatMap(groupBoosts)];
}

describe('Mintlify search boost', () => {
  it('carries a group boost onto our group, keeps a nested group its own, and brings 20 into range with a note', () => {
    const { tree } = readMintlifyRepo(repo());
    const pages = tree.pages.map((page) => ({ ...page, newPath: page.oldPath!.slice(1) }));
    const built = buildDocumentationNavigation({ ...tree, pages }, new Set(pages.map((page) => page.newPath)), {});
    expect(groupBoosts(built.navigation)).toEqual([['API v1', 0.25], ['Legacy', 10], ['API v2', undefined]]);
    expect(built.boostNotes).toEqual(['"Legacy": search boost 20 is outside 0.1 to 10, written as 10']);
  });

  it("writes a page's frontmatter boost as the source states it", () => {
    const doc = markdownToIr('---\ntitle: Create a key\nboost: 3\n---\n\nv2.\n', { platform: 'mintlify', file: 'api/v2/create-key.mdx', pageId: 'p' });
    expect(docToMdx(doc)).toContain('\nboost: 3\n');
  });

  it("brings a page's boost outside 0.1 to 10 into range, naming the page and both values", () => {
    expect(searchBoostInRange(0.05, 'old/page')).toEqual({ boost: 0.1, note: '"old/page": search boost 0.05 is outside 0.1 to 10, written as 0.1' });
    expect(searchBoostInRange(3, 'api/v2/create-key')).toEqual({ boost: 3 });
  });
});
