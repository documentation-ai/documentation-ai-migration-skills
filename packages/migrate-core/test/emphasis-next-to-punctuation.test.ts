/**
 * The writer used HTML for any bold, italic or strikethrough whose text starts or ends in
 * punctuation, so **Note:** became <strong>Note:</strong>, which the editor opens as plain text. It
 * writes Markdown wherever CommonMark's flanking rule opens and closes the markers, and keeps the HTML
 * for the case it was made for, such as **［完了］**をクリック.
 */
import { describe, expect, it } from 'vitest';
import { markdownToIr } from '../src/ir/from-markdown.js';
import type { Block, DocIR } from '../src/ir/types.js';
import { docToMdx } from '../src/ir/to-dai-mdx.js';

const text = (value: string) => ({ id: `t:${value}`, type: 'text', value });
const strong = (value: string) => ({ id: `s:${value}`, type: 'strong', children: [text(value)] });
const emphasis = (value: string) => ({ id: `e:${value}`, type: 'emphasis', children: [text(value)] });
const doc = (children: unknown[]): DocIR => ({
  pageId: 'p',
  platform: 'generic',
  source: 'p.md',
  frontmatter: { title: 'T' },
  children: [{ id: 'p1', type: 'paragraph', children } as unknown as Block],
});
const body = (children: unknown[]) => docToMdx(doc(children)).split('---\n\n')[1].trim();
const readBack = (mdx: string) => (markdownToIr(mdx, { platform: 'generic', file: 'p.mdx', pageId: 'p' }).children[0] as any).children;

describe('bold, italic and strikethrough whose text starts or ends in punctuation', () => {
  it('is written as Markdown where a space or the line end is next to it, which every Markdown reader closes', () => {
    expect(body([strong('Note:'), text(' Keys rotate.')])).toBe('**Note:** Keys rotate.');
    expect(body([text('Press '), emphasis('Save.'), text(' to finish.')])).toBe('Press *Save.* to finish.');
    expect(body([text('It was '), { id: 'd', type: 'delete', children: [text('pending.')] }])).toBe('It was ~~pending.~~');
  });

  it('is written as Markdown where punctuation is next to it', () => {
    expect(body([text('('), strong('Beta.'), text(')')])).toBe('(**Beta.**)');
  });

  it('stays HTML where a letter is next to the punctuation, which Markdown cannot close', () => {
    expect(body([strong('［完了］'), text('をクリック')])).toBe('<strong>［完了］</strong>をクリック');
    expect(body([text('Try'), strong('(beta)'), text(' now.')])).toBe('Try<strong>(beta)</strong> now.');
  });

  it('writes Markdown only where a reader closes it: each Markdown form reads back as bold or italic', () => {
    const cases = [
      [strong('Note:'), text(' Keys rotate.')],
      [text('Press '), emphasis('Save.'), text(' to finish.')],
      [text('('), strong('Beta.'), text(')')],
      [strong('［完了］'), text('をクリック')],
      [text('Try'), strong('(beta)'), text(' now.')],
    ];
    for (const nodes of cases) {
      const written = body(nodes);
      if (written.includes('<strong>') || written.includes('<em>')) continue;
      expect(readBack(`${written}\n`).some((node: any) => node.type === 'strong' || node.type === 'emphasis'), written).toBe(true);
    }
  });
});
