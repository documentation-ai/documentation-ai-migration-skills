/**
 * Mintlify's search boost (mintlify.com/docs/optimize/search) in a page's frontmatter. Mintlify takes any
 * positive number; the platform ranks within 0.1 to 10, so a value outside is brought into range and named
 * in the report. Mintlify's boost on a navigation group is not carried: ours is set on pages only.
 */
import { describe, expect, it } from 'vitest';
import { markdownToIr } from '../src/ir/from-markdown.js';
import { docToMdx, searchBoostInRange } from '../src/ir/to-dai-mdx.js';

describe('Mintlify search boost', () => {
  it("writes a page's frontmatter boost as the source states it", () => {
    const doc = markdownToIr('---\ntitle: Create a key\nboost: 3\n---\n\nv2.\n', { platform: 'mintlify', file: 'api/v2/create-key.mdx', pageId: 'p' });
    expect(docToMdx(doc)).toContain('\nboost: 3\n');
  });

  it("brings a page's boost outside 0.1 to 10 into range, naming the page and both values", () => {
    expect(searchBoostInRange(0.05, 'old/page')).toEqual({ boost: 0.1, note: '"old/page": search boost 0.05 is outside 0.1 to 10, written as 0.1' });
    expect(searchBoostInRange(3, 'api/v2/create-key')).toEqual({ boost: 3 });
  });
});
