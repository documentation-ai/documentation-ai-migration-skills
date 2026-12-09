/**
 * Small things a reader notices on every page, found migrating docs.transactworld.com: an empty
 * line under every title, a picture between two line breaks, an info box that slipped into the
 * list above it, a format specification whose brackets became a link and whose "\n" became a line
 * break, and in-page links that opened at the top because their target's id was dropped.
 */
import { describe, it, expect } from 'vitest';
import { htmlToIr } from '../src/ir/from-html.js';
import { blocksToMdx, escapeText } from '../src/ir/to-dai-mdx.js';
import { getProfile, htmlAdapterOptions } from '../src/scrape/profiles.js';
import type { Block } from '../src/ir/types.js';

const read = (body: string): Block[] => htmlToIr(`<html><body><main>${body}</main></body></html>`, htmlAdapterOptions(getProfile('generic'), { platform: 'generic', file: 'page.html' })).children;
const anchors = (blocks: Block[]): string[] => [...JSON.stringify(blocks).matchAll(/<a id=\\"([^\\]+)\\"><\/a>/g)].map((match) => match[1]);

describe('reading the page', () => {
  it('reads an icon font glyph as nothing, not as an empty emphasis', () => {
    const [paragraph] = read('<p><i class="fa fa-info-circle"></i> Merchant can generate a token.</p>');
    expect(paragraph).toMatchObject({ type: 'paragraph', children: [{ type: 'text' }] });
  });

  it('writes no paragraph for a line break with nothing beside it', () => {
    expect(read('<h1>Auth API</h1><br><p>A merchant has to get a token.</p>').map((block) => block.type)).toEqual(['heading', 'paragraph']);
  });

  it('reads a picture between two line breaks as the picture alone', () => {
    expect(read('<p>Flow:</p><br><img src="https://example.com/flow.png"><br>').map((block) => block.type)).toEqual(['paragraph', 'image']);
  });

  it('keeps both addresses of an anchor that states a different name and id', () => {
    expect(anchors(read('<p><a id="cancel" name="capture"></a>Cancel an invoice.</p>'))).toEqual(['capture', 'cancel']);
  });

  it('keeps the id of a table cell other pages link to', () => {
    expect(anchors(read('<table><tr><th>Parameter</th></tr><tr><td id="attemptthreeD">attemptThreeD</td></tr></table>'))).toEqual(['attemptthreeD']);
  });

  it('keeps the address of a component the page links to, and reads its title as the page shows it', () => {
    const page = `<div class="content-page"><p><a href="#prestashopModal1">Configuration Guide</a></p>
      <div id="prestashopModal1" class="modal"><h4 class="modal-title">Prestashop v8.0.5
          Configuration Guide</h4><div class="modal-body"><p>Step 1</p></div></div></div>`;
    const blocks = htmlToIr(`<html><body>${page}</body></html>`, htmlAdapterOptions(getProfile('paymentz'), { platform: 'paymentz', file: 'plugins.php' })).children;
    expect(anchors(blocks)).toEqual(['prestashopModal1']);
    expect(blocks.find((block) => block.type === 'component')).toMatchObject({ name: 'details', props: { summary: 'Prestashop v8.0.5 Configuration Guide' } });
  });
});

describe('writing the page', () => {
  it('writes a paragraph from its first character, so it stays out of the list above it', () => {
    const mdx = blocksToMdx([
      { id: 'l', type: 'list', ordered: false, children: [{ id: 'i', type: 'listItem', children: [{ id: 'p1', type: 'paragraph', children: [{ id: 't1', type: 'text', value: 'Auth API' }] }] }] },
      { id: 'p2', type: 'paragraph', children: [{ id: 't2', type: 'text', value: '   Merchant can generate a token.' }] },
    ] as Block[]);
    expect(mdx).not.toMatch(/\n {2,}\S*Merchant/);
  });

  it('escapes a square bracket, so text that reads like a link stays text', () => {
    expect(escapeText('[\\]()')).toBe('\\[\\\\]()');
  });

  it('writes a backslash before n, r or t as a character reference, so it is not drawn as a line break', () => {
    expect(escapeText('\\n\\r\\t')).toBe('&#92;n&#92;r&#92;t');
    expect(escapeText('a\\b')).toBe('a\\\\b');
  });
});
