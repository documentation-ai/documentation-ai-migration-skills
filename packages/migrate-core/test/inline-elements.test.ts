/**
 * Inline elements a page carries as JSX, read as what they render instead of left as markers: a
 * link, a code span, a superscript, and a source's badge, tooltip and icon as the platform's own.
 * On a 1050-page site these were 384 markers in the output.
 */
import { describe, it, expect } from 'vitest';
import { validateMdx } from '@dai/content-contract';
import { markdownToIr } from '../src/ir/from-markdown.js';
import { docToMdx } from '../src/ir/to-dai-mdx.js';

const read = (body: string, platform = 'mintlify') => {
  const doc = markdownToIr(`---\ntitle: T\n---\n\n${body}\n`, { platform, file: 'p.mdx', pageId: 'p' });
  // the raw values of every inline node, so an HTML string is compared unescaped
  const values: string[] = [];
  const walk = (nodes: any[]): void => { for (const n of nodes) { if (typeof n.value === 'string') values.push(n.value); if (typeof n.url === 'string') values.push(`link:${n.url}`); if (Array.isArray(n.children)) walk(n.children); } };
  walk(doc.children);
  return { json: JSON.stringify(doc.children), values };
};

describe('inline elements', () => {
  it('reads a link, a code span and a superscript', () => {
    const { json, values } = read('See <a href="/x" title="X">the page</a>, run <code>mint dev</code>, note<sup>2</sup>.');
    expect(values).toContain('link:/x');
    expect(json).toContain('"type":"inlineCode","value":"mint dev"');
    expect(values).toContain('<sup>2</sup>');
    expect(json).not.toContain('UNSUPPORTED');
  });

  it('writes Mintlify\'s badge, tooltip and icon as the platform\'s own, and reads them back the same', () => {
    const written = (body: string, platform = 'mintlify') => docToMdx(markdownToIr(`---\ntitle: T\n---\n\n${body}\n`, { platform, file: 'p.mdx', pageId: 'p' })).split('---\n').pop()!.trim();
    const page = 'Status <Badge color="violet" size="inline" stroke>Beta *2*</Badge> uses <Tooltip tip="Model Context Protocol" iconPosition="left">[MCP](/mcp)</Tooltip> <Icon icon="check" size={20} /> today.';
    const output = 'Status <Badge color="purple" stroke="true">Beta *2*</Badge> uses <Tooltip tip="Model Context Protocol">[MCP](/mcp)</Tooltip> <Icon icon="check" size="20" /> today.';
    expect(written(page)).toBe(output);
    expect(written(output, 'dai')).toBe(output);
    // alone on a line it is still the one line it is drawn on, and one with nothing to draw is its words
    expect(written('<Badge color="green">New</Badge>')).toBe('<Badge color="green">New</Badge>');
    expect(written('<Tooltip>MCP</Tooltip> and <Icon />')).toBe('MCP and');
    expect(validateMdx(`---\ntitle: T\n---\n\n${output}\n`).filter((issue) => issue.severity === 'error')).toEqual([]);
  });

  it('writes Fern\'s intent and outline as the badge\'s colour and border, and its icon size in pixels', () => {
    const mdx = docToMdx(markdownToIr('---\ntitle: T\n---\n\n<Badge intent="success" outlined>GA</Badge> <Icon icon="fa-solid fa-heart" size="4" />\n', { platform: 'fern', file: 'p.mdx', pageId: 'p' }));
    expect(mdx).toContain('<Badge color="green" stroke="true">GA</Badge> <Icon icon="fa-solid fa-heart" size="16" />');
  });

  it('leaves another platform\'s unknown components as markers for a person', () => {
    expect(read('A <Widget/> here.', 'generic').json).toContain('UNSUPPORTED INLINE COMPONENT Widget');
  });
});

describe('a link inside a link', () => {
  it('is written once, as the browser shows it', () => {
    const doc = markdownToIr('---\ntitle: T\n---\n\nWrite to <a href="mailto:support@example.com">[support@example.com](mailto:support@example.com)</a> today.\n', { platform: 'mintlify', file: 'p.mdx', pageId: 'p' });
    const mdx = docToMdx(doc);
    expect(mdx).toContain('Write to [support@example.com](mailto:support@example.com) today.');
    expect(mdx).not.toContain('[[');
  });
});
