/**
 * Docusaurus pages as Docusaurus' own docs write them: @theme's Tabs and TabItem, the
 * component form of an admonition, a category's card list, and components the site wrote for
 * itself. Before, every one of them was a component no rule carried, written as HTML around its
 * Markdown, and a code block inside lost its fence: pages the deployment refused.
 */
import { describe, expect, it } from 'vitest';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { validateMdx } from '@dai/content-contract';
import { markdownToIr } from '../src/ir/from-markdown.js';
import { docToMdx } from '../src/ir/to-dai-mdx.js';
import { RulesEngine, loadMappings } from '../src/components/rules-engine.js';
import { Ledger } from '../src/ledger/dispositions.js';
import { DecisionLog } from '../src/log/decisions.js';
import { ensureWorkspace } from '../src/session/workspace.js';

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const mappings = ['docusaurus.yaml', 'generic.yaml'].map((name) => join(repoRoot, 'skills/migrate-generic-to-documentation-ai/mappings', name));

function convertPage(body: string): { mdx: string; decisions: string } {
  const w = mkdtempSync(join(tmpdir(), 'dai-docusaurus-components-')); ensureWorkspace(w);
  const engine = new RulesEngine({ platform: 'docusaurus', mappings: loadMappings(mappings), ledger: new Ledger(w), log: new DecisionLog(w) });
  const mdx = docToMdx(engine.resolveDoc(markdownToIr(`---\ntitle: Migration\n---\n\n${body}\n`, { platform: 'docusaurus', file: 'docs/migration.mdx', pageId: 'p', title: 'Migration' })));
  return { mdx, decisions: readFileSync(join(w, 'logging', 'decisions.jsonl'), 'utf8') };
}

const deployable = (mdx: string): void => {
  expect(validateMdx(mdx).filter((issue) => issue.severity === 'error')).toEqual([]);
};

describe('Docusaurus theme components', () => {
  // docs/migration.mdx: the reinstall commands, one tab per shell
  it('writes Tabs and TabItem as the platform tabs, titled as the reader saw them', () => {
    const { mdx } = convertPage([
      "import Tabs from '@theme/Tabs';",
      "import TabItem from '@theme/TabItem';",
      '',
      '<Tabs groupId="shell">',
      '<TabItem value="bash" label="Bash" default>',
      '',
      '```bash',
      'rm -rf node_modules yarn.lock',
      '```',
      '',
      '</TabItem>',
      '<TabItem value="powershell">',
      '',
      '```powershell',
      'Remove-Item node_modules',
      '```',
      '',
      '</TabItem>',
      '</Tabs>',
    ].join('\n'));

    deployable(mdx);
    expect(mdx).toContain('<Tab title="Bash">');
    expect(mdx).toContain('<Tab title="powershell">');
    expect(mdx).toMatch(/```bash\n\s*rm -rf node_modules yarn\.lock\n\s*```/);
    expect(mdx).not.toContain('TabItem');
  });

  it('writes an <Admonition> as the callout it is', () => {
    const { mdx } = convertPage('<Admonition type="caution" title="Breaking change">\nThe config moved.\n</Admonition>');

    deployable(mdx);
    expect(mdx).toContain('<Callout kind="alert">');
    expect(mdx).toContain('Breaking change');
  });

  it('leaves out a category\'s card list, which the navigation already lists, and says so', () => {
    const { mdx, decisions } = convertPage("import DocCardList from '@theme/DocCardList';\n\nRead on:\n\n<DocCardList />");

    deployable(mdx);
    expect(mdx).not.toContain('DocCardList');
    expect(decisions).toContain("the cards Docusaurus drew for this category's pages (<DocCardList>) were left out; the navigation lists the same pages");
  });
});

describe('a component no rule carries', () => {
  // docs/guides/markdown-features/markdown-features-code-blocks.mdx: the site's own <BrowserWindow>
  it('keeps its content as it is, a code block fenced, and records it for review', () => {
    const { mdx, decisions } = convertPage('<BrowserWindow>\n\n```js\nconsole.log("Every repo must come with a mascot.");\n```\n\n</BrowserWindow>');

    deployable(mdx);
    expect(mdx).toMatch(/```js\nconsole\.log\("Every repo must come with a mascot\."\);\n```/);
    expect(mdx).not.toContain('data-source-component');
    expect(decisions).toContain('"rule":"T7/preserve"');
  });
});
