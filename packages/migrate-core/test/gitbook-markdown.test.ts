/**
 * A GitBook Git Sync repository is Markdown its authors write by hand, not GitBook's export: HTML
 * comments, a `<` that opens no tag, and blocks indented into list items. Read as MDX, any one of
 * them failed the page: 79 of one project's 213 pages. Each case here is taken from one of those pages.
 */
import { describe, expect, it } from 'vitest';
import { mkdtempSync } from 'node:fs';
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
const mappings = [join(repoRoot, 'skills/migrate-gitbook-to-documentation-ai/mappings/gitbook.yaml'), join(repoRoot, 'skills/migrate-generic-to-documentation-ai/mappings/generic.yaml')];

/** A hand-written GitBook page holding `body`, converted; the page as written. */
function convertPage(body: string): string {
  const w = mkdtempSync(join(tmpdir(), 'dai-gitbook-markdown-')); ensureWorkspace(w);
  const engine = new RulesEngine({ platform: 'gitbook', mappings: loadMappings(mappings), ledger: new Ledger(w), log: new DecisionLog(w) });
  return docToMdx(engine.resolveDoc(markdownToIr(`# BIND\n\n${body}\n`, { platform: 'gitbook', file: 'provider.md', pageId: 'p', title: 'BIND' })));
}

const readable = (mdx: string): void => {
  expect(mdx).not.toMatch(/QUARANTINED|UNSUPPORTED/);
  expect(validateMdx(mdx).filter((issue) => issue.severity === 'error')).toEqual([]);
};

describe('a GitBook page written by hand', () => {
  // provider/bind.md, and every other provider page
  it('keeps an HTML comment as the note it is, and converts the rest of the page', () => {
    const mdx = convertPage('This provider writes zone files.\n\n<!-- provider-features-start -->\n\n## Features\n\nIt can write every record type.\n\n<!-- provider-features-end -->\n');

    readable(mdx);
    expect(mdx).toContain('## Features');
    expect(mdx).toContain('{/* provider-features-start */}');
    expect(mdx).not.toContain('<!--');
  });

  // an HTML block holding a comment: the comment is that block's HTML, never rewritten inside it
  it('leaves a comment inside an element alone, and holds the page for review rather than garble it', () => {
    expect(() => convertPage('<div align="center">\n<!-- logo -->\n<img src="https://cdn.example/logo.png" alt="Logo">\n</div>\n')).toThrow();
  });

  // ReadMe's escape of a tag it cannot close is not applied to GitBook; GitBook's own reading of a tag
  // in prose is unchanged from before
  it('reads a tag named in prose as it did before', () => {
    expect(convertPage('Press <key> to sign.\n')).toContain('Press &lt;key> to sign.');
  });

  // language-reference/domain-modifiers/NAPTR.md
  it('reads a < that opens no tag as the character it is', () => {
    const mdx = convertPage('A 16 bit number (2^16 i.e. <= 65535) which determines the order.\n');

    readable(mdx);
    // written as a character reference, which every reader sees as <
    expect(mdx).toContain('i.e. &lt;= 65535');
  });

  // getting-started/getting-started.md
  it('writes a hint styled "warn" as the warning it is', () => {
    const mdx = convertPage('{% hint style="warn" %}\n**Nervous?** The first push can be nervous-making.\n{% endhint %}\n');

    readable(mdx);
    expect(mdx).toContain('<Callout kind="alert">');
  });

  // language-reference/domain-modifiers/OPENPGPKEY.md: a titled code block inside a numbered step
  it('keeps a titled code block between the steps it is indented into', () => {
    const mdx = convertPage([
      '1.  By using gpg:',
      '',
      '    {% code title="Shell Transcript" %}',
      '    ```shell-session',
      '    $ gpg --export example-1@example.com',
      '    ```',
      '    {% endcode %}',
      '2.  By using openpgpkey.',
    ].join('\n'));

    readable(mdx);
    expect(mdx).toContain('title="Shell Transcript"');
    expect(mdx).toMatch(/1\. By using gpg:[\s\S]*\$ gpg --export[\s\S]*2\. By using openpgpkey\./);
  });
});
