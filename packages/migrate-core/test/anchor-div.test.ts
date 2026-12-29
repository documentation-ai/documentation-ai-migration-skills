import { describe, it, expect } from 'vitest';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { htmlToIr } from '../src/ir/from-html.js';
import { PROFILES, htmlAdapterOptions } from '../src/scrape/profiles.js';
import { RulesEngine, loadMappings } from '../src/components/rules-engine.js';
import { Ledger } from '../src/ledger/dispositions.js';
import { DecisionLog } from '../src/log/decisions.js';
import { ensureWorkspace } from '../src/session/workspace.js';
import { docToMdx } from '../src/ir/to-dai-mdx.js';
import type { DocIR } from '../src/ir/types.js';
import { markdownToIr } from '../src/ir/from-markdown.js';
import { headingOutline, mdxHeadingOutline, normaliseMdxText, proseSegments } from '../src/verify/gates.js';
import { authoredContentSnapshot, firstFidelityDifference, renderedDocSnapshot } from '../src/verify/fidelity.js';

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');

describe('Mintlify anchor divs', () => {
  it('writes an empty id-div as the anchor element an older link still uses', () => {
    const html = '<main><h3 id="draft-changelog">Draft changelog</h3><p>Creates an entry.</p><div id="draft-improvements-from-assistant-conversations"></div><h3 id="fill-gaps">Fill gaps</h3></main>';
    const ir = htmlToIr(html, htmlAdapterOptions(PROFILES.mintlify ?? PROFILES.generic, { platform: 'mintlify', file: 'https://docs.example.com/a' }));
    const doc: DocIR = { pageId: 'p', platform: 'mintlify', source: 'https://docs.example.com/a', frontmatter: { title: 'A' }, children: ir.children };
    const w = mkdtempSync(join(tmpdir(), 'dai-anchor-div-')); ensureWorkspace(w);
    const engine = new RulesEngine({ platform: 'mintlify', mappings: loadMappings([join(repoRoot, 'skills/migrate-mintlify-to-documentation-ai/mappings/mintlify.yaml'), join(repoRoot, 'skills/migrate-generic-to-documentation-ai/mappings/generic.yaml')]), ledger: new Ledger(w), log: new DecisionLog(w) });
    const mdx = docToMdx(engine.resolveDoc(doc));
    expect(mdx).toContain('<a id="draft-improvements-from-assistant-conversations"></a>');
    expect(mdx).not.toContain('QUARANTINED');
    expect(mdx).toContain('### Fill gaps');
  });
  it('does the same for the div in a Markdown export', () => {
    const doc = markdownToIr('---\ntitle: A\n---\n\n### Draft changelog\n\nCreates an entry.\n\n<div id="draft-improvements-from-assistant-conversations"></div>\n\n### Fill gaps\n', { platform: 'mintlify', file: 'a.md', pageId: 'p' });
    const w = mkdtempSync(join(tmpdir(), 'dai-anchor-div-')); ensureWorkspace(w);
    const engine = new RulesEngine({ platform: 'mintlify', mappings: loadMappings([join(repoRoot, 'skills/migrate-mintlify-to-documentation-ai/mappings/mintlify.yaml'), join(repoRoot, 'skills/migrate-generic-to-documentation-ai/mappings/generic.yaml')]), ledger: new Ledger(w), log: new DecisionLog(w) });
    const mdx = docToMdx(engine.resolveDoc(doc));
    expect(mdx).toContain('<a id="draft-improvements-from-assistant-conversations"></a>');
    expect(mdx).not.toContain('QUARANTINED');
  });
});

describe('to-prompt', () => {
  it('keeps the whole prompt in the platform\'s Prompt, numbered list and headings included', () => {
    const doc = markdownToIr('---\ntitle: A\n---\n\n<Prompt description="Install a skill." actions={["copy"]}>\n  ## Setup\n\n  Install the skill into my agent.\n\n  1. Ask me for the URL, then run `npx skills add <url>`.\n  2. Print the installed skills.\n</Prompt>\n', { platform: 'mintlify', file: 'a.mdx', pageId: 'p' });
    const w = mkdtempSync(join(tmpdir(), 'dai-prompt-')); ensureWorkspace(w);
    const engine = new RulesEngine({ platform: 'mintlify', mappings: loadMappings([join(repoRoot, 'skills/migrate-mintlify-to-documentation-ai/mappings/mintlify.yaml'), join(repoRoot, 'skills/migrate-generic-to-documentation-ai/mappings/generic.yaml')]), ledger: new Ledger(w), log: new DecisionLog(w) });
    const mdx = docToMdx(engine.resolveDoc(doc));
    expect(mdx).toContain('<Prompt description="Install a skill.">\n  \\## Setup\n\n  Install the skill into my agent.\n\n  1. Ask me for the URL, then run `npx skills add <url>`.\n  2. Print the installed skills.\n</Prompt>');
    const hay = normaliseMdxText(mdx);
    for (const segment of proseSegments(doc)) expect(hay).toContain(segment);
    // a heading in the text a reader copies is no heading of the page
    expect(headingOutline(doc)).toEqual([]);
    expect(mdxHeadingOutline(mdx)).toEqual([]);
  });

  it('turns the Open in menu on where the source offers more than copying, and reads GitBook\'s fenced text as the prompt it is', () => {
    const convert = (body: string, platform: 'mintlify' | 'gitbook', file: string) => {
      const doc = markdownToIr(`---\ntitle: A\n---\n\n${body}\n`, { platform, file, pageId: 'p' });
      const w = mkdtempSync(join(tmpdir(), 'dai-prompt-')); ensureWorkspace(w);
      const engine = new RulesEngine({ platform, mappings: loadMappings([join(repoRoot, `skills/migrate-${platform}-to-documentation-ai/mappings/${platform}.yaml`)]), ledger: new Ledger(w), log: new DecisionLog(w) });
      const resolved = engine.resolveDoc(doc);
      expect(firstFidelityDifference(authoredContentSnapshot(doc), authoredContentSnapshot(resolved))).toBeUndefined();
      const mdx = docToMdx(resolved);
      expect(renderedDocSnapshot(markdownToIr(mdx, { platform: 'dai', file, pageId: 'p' }))).toEqual(renderedDocSnapshot(resolved));
      return mdx;
    };
    expect(convert('<Prompt description="D" actions={["copy", "cursor"]}>\nWrite it.\n</Prompt>', 'mintlify', 'a.mdx')).toContain('<Prompt description="D" actions="open-in">');
    const gitbook = convert('{% prompt description="D" icon="sparkle" openInAIProviders="true" %}\n```markdown\n# Role\n- Use <docs URL>\n- Say {name}\n\nThen stop.\n```\n{% endprompt %}', 'gitbook', 'a.md');
    expect(gitbook).toContain('<Prompt description="D" actions="open-in">\n  \\# Role\n  \\- Use &lt;docs URL>\n  \\- Say &#123;name&#125;\n\n  Then stop.\n</Prompt>');
    // indentation is part of the text: it keeps its fence rather than losing it
    expect(convert('{% prompt description="D" %}\n```markdown\n- a\n  - b\n```\n{% endprompt %}', 'gitbook', 'a.md')).toContain('```markdown\n  - a\n    - b\n  ```');
  });
});

describe('footnote bodies in the ledger', () => {
  it('give every block inside a footnote its own disposition', async () => {
    const { Ledger } = await import('../src/ledger/dispositions.js');
    const doc = markdownToIr('---\ntitle: A\n---\n\nText[^n].\n\n[^n]: First paragraph.\n\n    Second paragraph.\n', { platform: 'gitbook', file: 'a.md', pageId: 'p' });
    const w = mkdtempSync(join(tmpdir(), 'dai-fn-')); ensureWorkspace(w);
    const ledger = new Ledger(w);
    const engine = new RulesEngine({ platform: 'gitbook', mappings: loadMappings([join(repoRoot, 'skills/migrate-gitbook-to-documentation-ai/mappings/gitbook.yaml'), join(repoRoot, 'skills/migrate-generic-to-documentation-ai/mappings/generic.yaml')]), ledger, log: new DecisionLog(w) });
    engine.resolveDoc(doc);
    const recorded = new Set(Ledger.read(w).map((d) => d.sourceNodeId));
    const definition = doc.children[1] as Extract<typeof doc.children[number], { type: 'footnoteDefinition' }>;
    expect(definition.type).toBe('footnoteDefinition');
    for (const block of definition.children) expect(recorded.has(block.id)).toBe(true);
  });
});
