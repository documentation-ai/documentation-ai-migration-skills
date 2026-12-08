/**
 * A live Mintlify page is read from the MDX it was built from. Mintlify now publishes each page's .md
 * with its components flattened (a page's Steps came out as bold "1." lines, its Info as "> [!NOTE]",
 * its cards as "> [card] Android"), and its HTML
 * draws a card's link as a click handler, so neither copy says what the author wrote. The compiled MDX
 * every page carries in its manifest still does; it is read without being run, converted as a Mintlify
 * repository's file is, and the source-truth gate certifies the output against it.
 *
 * The fixtures below keep the shape Mintlify's build gives those pages (a card group with brand
 * icons and an inline SVG, tabs holding code groups, Shiki-highlighted code) with neutral words: no
 * customer's content is committed here.
 */
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { validateMdx } from '@dai/content-contract';
import { livePageBody, mintlifyCompiledPage, UnreadableCompiledMdxError } from '../src/ir/from-mintlify-compiled.js';
import { mintlifyHeadingId } from '../src/urls/slugger.js';
import { markdownToIr } from '../src/ir/from-markdown.js';
import { docToMdx } from '../src/ir/to-dai-mdx.js';
import { RulesEngine, embedPlayerUrl, loadMappings } from '../src/components/rules-engine.js';
import { Ledger } from '../src/ledger/dispositions.js';
import { DecisionLog } from '../src/log/decisions.js';
import { ensureWorkspace } from '../src/session/workspace.js';
import { rawSourceIr, sourceContentExact } from '../src/verify/source-truth.js';
import { walkBlocks, type DocIR } from '../src/ir/types.js';

const HOST = 'acme.example';
const ORIGIN = `https://${HOST}`;
const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');

// Mintlify's build output, in its shape: Shiki spans in code, a generated heading id, `mint-` classes,
// a page-declared component, a Prompt's body kept as the Markdown written, a twoslash hover's popup.
const COMPILED = `"use strict";const{Fragment:_Fragment,jsx:_jsx,jsxs:_jsxs}=arguments[0];const{useMDXComponents:_provideComponents}=arguments[0];
const Video=({id})=>{return _jsx(\`iframe\`,{className:\`mint-w-full\`,src:\`https://www.youtube.com/embed/\${id}\`,title:\`Video\`})};
function _createMdxContent(props){const _components={a:\`a\`,code:\`code\`,p:\`p\`,pre:\`pre\`,span:\`span\`,strong:\`strong\`,thead:\`thead\`,tbody:\`tbody\`,tr:\`tr\`,th:\`th\`,td:\`td\`,..._provideComponents(),...props.components},{Card,CardGroup,CodeBlock,CodeGroup,Heading,Info,OptimizedImage,Popup,PopupContent,PopupTrigger,Prompt,Step,Steps,Table,_MdxComponentBoundary}=_components;
return _jsxs(_Fragment,{children:[
_jsxs(_components.p,{children:[\`Start with an \`,_jsx(_components.a,{href:\`/keys\`,children:\`API key\`}),\`.\`]}),\`
\`,_jsx(Info,{children:_jsx(_components.p,{children:\`You need a verified domain.\`})}),\`
\`,_jsx(Heading,{level:\`2\`,id:\`set-up\`,children:\`Set up\`}),\`
\`,_jsxs(Steps,{children:[_jsx(Step,{title:\`Open the dashboard.\`}),_jsxs(Step,{title:\`Install\`,children:[_jsx(_components.p,{children:\`Get the SDK.\`}),_jsxs(CodeGroup,{children:[
_jsx(CodeBlock,{filename:\`npm\`,numberOfLines:\`1\`,language:\`shellscript\`,children:_jsx(_components.pre,{className:\`shiki\`,language:\`shellscript\`,children:_jsxs(_components.code,{language:\`shellscript\`,children:[_jsxs(_components.span,{className:\`line\`,children:[_jsx(_components.span,{style:{color:\`#6F42C1\`},children:\`npm\`}),_jsx(_components.span,{children:\` install acme\`})]}),\`
\`]})})}),
_jsx(CodeBlock,{filename:\`yarn\`,highlight:\`[1]\`,numberOfLines:\`1\`,language:\`shellscript\`,children:_jsx(_components.pre,{className:\`shiki\`,language:\`shellscript\`,children:_jsx(_components.code,{language:\`shellscript\`,children:_jsx(_components.span,{className:\`line\`,children:\`yarn add acme\`})})})})]})]})]}),\`
\`,_jsx(CodeBlock,{filename:\`types.ts\`,numberOfLines:\`1\`,language:\`ts\`,children:_jsx(_components.pre,{children:_jsx(_components.code,{children:_jsxs(_components.span,{className:\`line\`,children:[\`const \`,_jsxs(Popup,{children:[_jsx(PopupTrigger,{children:\`pet\`}),_jsx(PopupContent,{children:\`const pet: string\`})]}),\` = "cat";\`]})})})}),\`
\`,_jsxs(CardGroup,{cols:2,children:[_jsx(Card,{title:\`Domains\`,icon:\`globe\`,href:\`/domains/introduction\`,children:_jsx(_components.p,{children:\`Manage your domains.\`})}),_jsx(Card,{title:\`Examples\`,icon:\`code\`,href:\`https://github.com/acme/examples\`,children:_jsx(_components.p,{children:\`Sample apps.\`})})]}),\`
\`,_jsxs(Table,{children:[_jsx(_components.thead,{children:_jsxs(_components.tr,{children:[_jsx(_components.th,{style:{textAlign:\`left\`},children:\`Field\`}),_jsx(_components.th,{style:{textAlign:\`right\`},children:\`Limit\`})]})}),_jsx(_components.tbody,{children:_jsxs(_components.tr,{children:[_jsx(_components.td,{style:{textAlign:\`left\`},children:_jsx(_components.code,{children:\`to\`})}),_jsx(_components.td,{style:{textAlign:\`right\`},children:\`50\`})]})})]}),\`
\`,_jsx(OptimizedImage,{src:\`https://cdn.example/light.png\`,alt:\`Dashboard\`,className:\`mint-block dark:mint-hidden\`,width:\`800\`,srcset:\`https://cdn.example/light.png?w=400 400w\`}),\`
\`,_jsx(_MdxComponentBoundary,{name:\`Video\`,children:_jsx(Video,{id:\`abc123\`})}),\`
\`,_jsx(Prompt,{description:\`Use this prompt.\`,icon:\`microchip\`,children:\`# Send an email

Use **acme.send()** with an API key.\`})]})}
function MDXContent(props={}){const{wrapper:MDXLayout}={..._provideComponents(),...props.components};return MDXLayout?_jsx(MDXLayout,{...props,children:_jsx(_createMdxContent,{...props})}):_createMdxContent(props)}return{default:MDXContent};`;

const manifest = (compiledSource: string, href: string, title: string) => JSON.stringify({
  docsConfig: { name: 'Acme', navigation: { pages: [] } },
  nav: { global: null, tabs: [{ tab: 'Guides', groups: [{ group: 'Get started', pages: [{ title: 'Quickstart', href: '/quickstart' }, { title: 'Domains', href: '/domains/introduction' }] }] }] },
  page: { pageMetadata: { title, description: `${title} description.`, href }, mdx: { mdxSource: { compiledSource, frontmatter: {}, scope: {} } } },
});

// what the rendered HTML states: the flattened text, with no link on the card
const html = (path: string, compiledSource: string, title: string) => `<html><head><title>${title} - Acme</title><link rel="sitemap" href="/docs/sitemap.xml"></head><body>
  <div id="sidebar-content"><a href="/docs/quickstart">Quickstart</a><a href="/docs/domains/introduction">Domains</a></div>
  <div id="content-area"><h1 id="page-title">${title}</h1><p>Start with an API key.</p><div class="card" role="link"><svg><use href="#icon-sprite"/></svg><h2 data-component-part="card-title">Domains</h2></div></div>
  <template data-mint="manifest">${manifest(compiledSource, path.replace(/^\/docs/, ''), title)}</template></body></html>`;

describe('a Mintlify page read from the MDX it was built from', () => {
  const page = () => mintlifyCompiledPage(html('/docs/quickstart', COMPILED, 'Quickstart'), `${ORIGIN}/docs/quickstart`)!;

  it('writes back the components the author wrote, with every prop', () => {
    const { mdx } = page();

    expect(mdx).toContain('<Info>\n  You need a verified domain.\n</Info>');
    expect(mdx).toContain('<Step title="Open the dashboard." />');
    expect(mdx).toContain('<Card title="Domains" icon="globe" href="https://acme.example/docs/domains/introduction">');
    expect(mdx).toContain('<CardGroup cols={2}>');
  });

  it('undoes what the build added: highlighting, generated ids, optimised copies, its own class prefix', () => {
    const { mdx } = page();

    expect(mdx).toContain('## Set up');
    expect(mdx).not.toContain('set-up');
    expect(mdx).toMatch(/```bash npm\n +npm install acme\n +```/);
    expect(mdx).toContain('```bash yarn {1}');
    expect(mdx).toContain('const pet = "cat";');
    expect(mdx).not.toContain('const pet: string');
    expect(mdx).toContain('<img src="https://cdn.example/light.png" alt="Dashboard" className="block dark:hidden" />');
    expect(mdx).toContain('| :---');
    expect(mdx).toContain('---: |');
  });

  it('reads a site-relative link under the docs root the page is served from', () => {
    expect(page().mdx).toContain('[API key](https://acme.example/docs/keys)');
  });

  it('expands a component the page declares into the markup it draws', () => {
    expect(page().mdx).toContain('<iframe src="https://www.youtube.com/embed/abc123" title="Video" />');
  });

  it('keeps a body Mintlify leaves as written Markdown as it was written', () => {
    expect(page().mdx).toContain('  # Send an email\n\n  Use **acme.send()** with an API key.');
  });

  it('refuses a page whose content only running it would give', () => {
    const computed = COMPILED.replace('_jsx(Info,{', '_jsx(Info,{hidden:props.hidden,');

    expect(() => mintlifyCompiledPage(html('/docs/quickstart', computed, 'Quickstart'), `${ORIGIN}/docs/quickstart`)).toThrow(UnreadableCompiledMdxError);
  });
});


/** The page as the migration writes it: the body livePageBody chooses, read and converted as a Mintlify repository's file is. */
function convertLive(page: string, published: string, url = `${ORIGIN}/docs/quickstart`): { mdx: string; doc: DocIR; refused?: string } {
  const w = mkdtempSync(join(tmpdir(), 'dai-mintlify-compiled-')); ensureWorkspace(w);
  const engine = new RulesEngine({ platform: 'mintlify', mappings: loadMappings([join(repoRoot, 'skills/migrate-mintlify-to-documentation-ai/mappings/mintlify.yaml'), join(repoRoot, 'skills/migrate-generic-to-documentation-ai/mappings/generic.yaml')]), ledger: new Ledger(w), log: new DecisionLog(w) });
  const live = livePageBody('mintlify', published, page, url, new Set());
  const doc = markdownToIr(live.body, { platform: 'mintlify', file: url, pageId: 'p', title: 'Quickstart' });
  return { mdx: docToMdx(engine.resolveDoc(doc)), doc, refused: live.refused };
}

const FLATTENED = '**1. Open the dashboard.**\n\n> [!NOTE]\n> You need a verified domain.\n';
const deployable = (mdx: string): void => {
  expect(validateMdx(mdx).filter((issue) => issue.severity === 'error')).toEqual([]);
};

describe('a live Mintlify page converted from its compiled MDX', () => {
  it('converts from the compiled MDX, not the flattened .md', () => {
    const { mdx } = convertLive(html('/docs/quickstart', COMPILED, 'Quickstart'), FLATTENED);

    expect(mdx).toContain('<Steps>');
    expect(mdx).toContain('<Callout kind="info">');
    expect(mdx).toMatch(/<Card title="Domains" href="[^"]*domains\/introduction" icon="globe">/);
    expect(mdx).not.toContain('[!NOTE]');
  });

  it('reads a page whose compiled MDX it cannot write back from its published Markdown, and says why', () => {
    const { mdx, refused } = convertLive(html('/docs/quickstart', COMPILED.replace('_jsx(Info,{', '_jsx(Info,{hidden:props.hidden,'), 'Quickstart'), FLATTENED);

    expect(refused).toMatch(/only running the page gives a value/);
    expect(mdx).toContain('Open the dashboard.');
  });

  it('reads a page whose HTML carries no manifest from its published Markdown, and says why', () => {
    expect(livePageBody('mintlify', FLATTENED, '<html><body><p>Open the dashboard.</p></body></html>', `${ORIGIN}/docs/quickstart`, new Set())).toEqual({ body: FLATTENED, refused: 'its frozen HTML carries no compiled page', notes: [] });
  });

  // a Prompt's body is written back as the Markdown it states; one naming a tag it never closes is no MDX
  it('reads a page whose written-back MDX does not parse from its published Markdown, and says why', () => {
    const live = livePageBody('mintlify', FLATTENED, html('/docs/quickstart', COMPILED.replace('Use **acme.send()** with an API key.', 'Press <key> to send.'), 'Quickstart'), `${ORIGIN}/docs/quickstart`, new Set());

    expect(live.body).toBe(FLATTENED);
    expect(live.refused).toMatch(/^the MDX written back from its compiled page does not parse/);
  });

  it('leaves every other platform on its published Markdown', () => {
    expect(livePageBody('gitbook', FLATTENED, html('/docs/quickstart', COMPILED, 'Quickstart'), `${ORIGIN}/docs/quickstart`, new Set())).toEqual({ body: FLATTENED, notes: [] });
  });

  // an endpoint page's operation is stated only in the OpenAPI section its published Markdown ends with
  it('keeps the OpenAPI section of an endpoint page\'s published Markdown after the compiled body, so its operation is read as before', () => {
    const published = '> Look up a domain.\n\n## OpenAPI\n\n````yaml api-reference/openapi.json get /domains/{id}\nopenapi: 3.0.3\ninfo:\n  title: Acme\n  version: 1.0.0\npaths: {}\n````\n';
    const { doc } = convertLive(html('/docs/api/domains/get', COMPILED, 'Get domain'), published, `${ORIGIN}/docs/api/domains/get`);

    expect(doc.frontmatter.openapi).toBe('api-reference/api-reference/openapi.json GET /domains/{id}');
    expect(JSON.stringify(doc.children)).not.toContain('OpenAPI');
  });

  it('is what the source-truth gate certifies the output against', () => {
    const page = { pageId: 'p', url: `${ORIGIN}/docs/quickstart`, path: '/docs/quickstart', route: 'quickstart', outputFile: '/nowhere.mdx', title: 'Quickstart', markdown: `# Quickstart\n\n${FLATTENED}`, html: html('/docs/quickstart', COMPILED, 'Quickstart') };
    const names: string[] = [];
    walkBlocks(rawSourceIr(page, 'mintlify')!.children, (block) => { if (block.type === 'component') names.push(block.name); });

    expect(names).toEqual(expect.arrayContaining(['Info', 'Steps', 'Step', 'CardGroup', 'Card']));
    expect(JSON.stringify(rawSourceIr({ ...page, html: undefined }, 'mintlify')!.children)).toContain('[!NOTE]');
  });
});

describe('a component the page declares, read for the props it was given', () => {
  // a site's own container picks each card's link by platform with a switch, and leaves one card out for some
  const container = `const LinksFor=({platform})=>{const{Card,CardGroup}=_provideComponents()||{};if(!Card)_missingMdxReference(\`Card\`,true);let preBuilt=\`\`;let headless=\`\`;switch(platform.toLowerCase()){case\`android\`:preBuilt=\`/android/pre-built\`;headless=\`/android/headless\`;break;case\`javascript\`:preBuilt=\`/js/pre-built\`;headless=\`/js/headless\`;break;default:other=\`\`}return _jsxs(CardGroup,{cols:2,children:[![\`javascript\`].includes(platform)&&_jsx(Card,{title:\`Pre-Built UI\`,href:preBuilt}),_jsx(Card,{title:\`Headless\`,href:headless})]})};`;
  const read = (declarations: string, content: string) => mintlifyCompiledPage(html('/docs/sdk', `"use strict";const{Fragment:_Fragment,jsx:_jsx,jsxs:_jsxs}=arguments[0];const{useMDXComponents:_provideComponents}=arguments[0];${declarations}function _createMdxContent(props){const _components={p:\`p\`,..._provideComponents(),...props.components};return _jsxs(_Fragment,{children:[${content}]})}return{default:_createMdxContent};`, 'SDK'), `${ORIGIN}/docs/sdk`)!;

  it('writes the cards a switch on its props chooses, with their links', () => {
    const { mdx } = read(container, `_jsx(LinksFor,{platform:\`javascript\`})`);
    expect(mdx).toContain('<Card title="Headless" href="https://acme.example/docs/js/headless" />');
    expect(mdx).not.toContain('Pre-Built UI');
    expect(read(container, `_jsx(LinksFor,{platform:\`Android\`})`).mdx).toContain('<Card title="Pre-Built UI" href="https://acme.example/docs/android/pre-built" />');
  });

  it('is not written as a component it draws with props of its own', () => {
    const drawn = `const Box=({label})=>{const[open]=useState(false);return _jsx(Card,{title:\`Fixed\`})};`;
    expect(read(drawn, `_jsx(Box,{label:\`x\`})`).mdx).toContain('<Box label="x" />');
  });

  it('leaves out one that draws nothing, only running code in the browser, and says so', () => {
    const redirect = `const RedirectTo=({to})=>{useEffect(()=>{window.location.replace(to)},[]);return null};`;
    const page = read(redirect, `_jsx(RedirectTo,{to:\`quick-start\`}),_jsx(_components.p,{children:\`Taking you to Quick Start.\`})`);
    expect(page.mdx.trim()).toBe('Taking you to Quick Start.');
    expect(page.notes).toEqual([expect.stringContaining('<RedirectTo> draws nothing on the page')]);
  });
});

describe('an embedded video\'s address', () => {
  it('keeps the query an embed address states, a start time included', () => {
    expect(embedPlayerUrl('https://www.youtube.com/embed/6eNk?si=fM4&start=30')).toBe('https://www.youtube.com/embed/6eNk?si=fM4&start=30');
    expect(embedPlayerUrl('https://www.youtube.com/watch?v=6eNk')).toBe('https://www.youtube.com/embed/6eNk');
  });
});

describe('the ids a compiled page carries', () => {
  const fields = otherMdx(`_jsxs(Tabs,{children:[_jsx(Tab,{title:\`Security & Compliance\`,id:\`security-%26-compliance\`,children:\`One.\`})]}),_jsx(ParamField,{header:\`clientId\`,type:\`string\`,id:\`param-client-id\`,children:\`Id.\`}),_jsx(ResponseField,{name:\`requestId\`,type:\`string\`,id:\`param-request-id\`,children:\`First.\`}),_jsx(ResponseField,{name:\`requestId\`,type:\`string\`,id:\`param-request-id-1\`,children:\`Second.\`})`);

  it('leaves out the ids the build gives a field and a tab whose title it encodes', () => {
    expect(fields).not.toMatch(/\bid="/);
  });

  const ids = otherMdx(`_jsx(Heading,{level:\`2\`,id:\`what-is-sso\`,children:\`What is SSO?\`}),_jsx(Heading,{level:\`2\`,id:\`what-is-sso-2\`,children:\`What is SSO?\`}),_jsx(Heading,{level:\`2\`,id:\`setup\`,children:\`Install the SDK\`}),_jsxs(Tabs,{children:[_jsx(Tab,{title:\`Android\`,id:\`android\`,children:\`One.\`}),_jsx(Tab,{title:\`Android\`,id:\`android-2\`,children:\`Two.\`}),_jsx(Tab,{title:\`iOS\`,id:\`apple\`,children:\`Three.\`})]}),_jsx(Update,{label:\`v1.1.1\`,id:\`v1-1-1\`,children:\`Fixed.\`})`);

  it('leaves out the ids Mintlify\'s build generates, a repeat\'s number included', () => {
    expect(ids).not.toMatch(/#what-is-sso|id="android|v1-1-1/);
  });

  it('writes a callout given on the line after a sentence as a block of its own after that sentence', () => {
    const mdx = otherMdx(`_jsxs(_components.p,{children:[\`Add this intent filter:\n\`,_jsx(Note,{children:\`Only needed for deep links.\`}),\`\n\`]})`);
    expect(mdx).toContain('Add this intent filter:\n\n<Note>');
    expect(mdx).toMatch(/<Note>\s*Only needed for deep links\.\s*<\/Note>/);
  });

  it('reads an id kept on a heading inside a component as its anchor, never as part of its text', () => {
    const doc = markdownToIr('<Tabs>\n  <Tab title="Kotlin">\n    ### Verify the code {/* #1b-verify-—-code-/-email */}\n\n    Body.\n  </Tab>\n</Tabs>\n', { platform: 'mintlify', file: 'x', pageId: 'x' });
    let heading: any;
    const walk = (blocks: any[]): void => { for (const block of blocks) { if (block.type === 'heading') heading = block; if (block.children) walk(block.children); } };
    walk(doc.children);
    expect(heading.sourceId).toBe('1b-verify-—-code-/-email');
    expect(JSON.stringify(heading.children)).not.toContain('/*');
  });

  it('gives "(Optional): Verify Email" the id Mintlify gives it, so it is read as generated', () => {
    expect(mintlifyHeadingId('(Optional): Verify Email')).toBe('optional--verify-email');
    expect(otherMdx(`_jsx(Heading,{level:\`3\`,id:\`optional--verify-email\`,children:\`(Optional): Verify Email\`}),_jsx(Heading,{level:\`3\`,id:\`optional--verify-email-2\`,children:\`(Optional): Verify Email\`})`)).not.toContain('{/*');
  });

  it('leaves out a heading id the build generated, whether it states a slash as written or percent-encoded', () => {
    const slashes = otherMdx(`_jsx(Heading,{level:\`3\`,id:\`fixes-%2F-build-cleanup\`,children:\`Fixes / Build Cleanup\`}),_jsx(Heading,{level:\`3\`,id:\`1b-error-in-sync-start-—-pre-check-/-vendor-failed-http-200\`,children:\`1b. Error in Sync Start — Pre-check / Vendor failed (HTTP 200)\`})`);
    expect(slashes).not.toContain('{/*');
  });

  it('keeps an id the author chose: a heading\'s as an anchor, a component\'s as written', () => {
    expect(ids).toContain('## Install the SDK {/* #setup */}');
    expect(ids).toContain('<Tab title="iOS" id="apple">');
    expect(markdownToIr(ids, { platform: 'mintlify', file: 'x', pageId: 'x' }).children.some((block) => block.type === 'heading' && block.sourceId === 'setup')).toBe(true);
  });
});

describe('the published Markdown of a page read from its compiled MDX', () => {
  const compiledSource = `"use strict";const{Fragment:_Fragment,jsx:_jsx,jsxs:_jsxs}=arguments[0];const{useMDXComponents:_provideComponents}=arguments[0];function _createMdxContent(props){const _components={p:\`p\`,..._provideComponents(),...props.components},{Heading}=_components;return _jsxs(_Fragment,{children:[_jsx(Heading,{level:\`2\`,id:\`install\`,children:\`Install\`}),_jsx(_components.p,{children:\`Run the installer.\`})]})}return{default:_createMdxContent};`;
  const check = (markdown: string, output: string) => {
    const outputFile = join(mkdtempSync(join(tmpdir(), 'dai-published-witness-')), 'page.mdx');
    writeFileSync(outputFile, output);
    return sourceContentExact({ pageId: 'p', url: `${ORIGIN}/docs/install`, path: '/docs/install', route: 'install', outputFile, title: 'Install', markdown, html: html('/docs/install', compiledSource, 'Install') }, 'mintlify');
  };

  it('is a second witness: every code block, image and heading it states must be in the output', () => {
    const result = check('# Install\n\n## Install\n\nRun the installer.\n\n> [card] Domains\n\n## Verify\n\n![Dashboard](https://cdn.example/dash.png)\n\n```bash\nacme verify\n```\n', '---\ntitle: Install\n---\n\n## Install\n\nRun the installer.\n');

    expect(result.pass).toBe(false);
    expect(result.detail).toContain('code block "acme verify"');
    expect(result.detail).toContain('image https://cdn.example/dash.png');
    expect(result.detail).toContain('heading "Verify"');
  });

  it('fails only its own page, with the reason, when it does not parse as MDX', () => {
    const result = check('# Install\n\n## Install\n\nRun the <installer.\n', '---\ntitle: Install\n---\n\n## Install\n\nRun the installer.\n');
    expect(result.pass).toBe(false);
    expect(result.detail).toContain('does not parse as MDX');
  });

  it('tolerates what it flattens, and the spaces a blank code line held', () => {
    const result = check('# Install\n\n## Install\n\n> [!NOTE]\n> Run the installer.\n', '---\ntitle: Install\n---\n\n## Install\n\nRun the installer.\n');
    expect(result.detail ?? '').not.toContain('published Markdown states');
  });
});

/** The MDX written back from compiled content holding these elements. */
function otherMdx(content: string): string {
  const source = `"use strict";const{Fragment:_Fragment,jsx:_jsx,jsxs:_jsxs}=arguments[0];const{useMDXComponents:_provideComponents}=arguments[0];function _createMdxContent(props){const _components={p:\`p\`,..._provideComponents(),...props.components},{Heading,ParamField,ResponseField,Tab,Tabs,Update}=_components;return _jsxs(_Fragment,{children:[${content}]})}return{default:_createMdxContent};`;
  return mintlifyCompiledPage(html('/docs/ids', source, 'Ids'), `${ORIGIN}/docs/ids`)!.mdx;
}

/** A page in the shape Mintlify's build gives a real site, its words replaced. */
const realShaped = (components: string, content: string): string => `"use strict";const{Fragment:_Fragment,jsx:_jsx,jsxs:_jsxs}=arguments[0];const{useMDXComponents:_provideComponents}=arguments[0];function _createMdxContent(props){const _components={code:\`code\`,p:\`p\`,path:\`path\`,pre:\`pre\`,span:\`span\`,svg:\`svg\`,..._provideComponents(),...props.components},{${components}}=_components;if(!Heading)_missingMdxReference(\`Heading\`,true);return _jsxs(_Fragment,{children:[${content}]})}function MDXContent(props={}){const{wrapper:MDXLayout}={..._provideComponents(),...props.components};return MDXLayout?_jsx(MDXLayout,{...props,children:_jsx(_createMdxContent,{...props})}):_createMdxContent(props)}return{default:MDXContent};`;
const shikiCode = (filename: string, language: string, words: string[]) => `_jsx(CodeBlock,{filename:\`${filename}\`,numberOfLines:\`1\`,language:\`${language}\`,children:_jsx(_components.pre,{className:\`shiki shiki-themes github-light-default dark-plus\`,style:{backgroundColor:\`#ffffff\`,"--shiki-dark-bg":\`#0B0C0E\`},language:\`${language}\`,children:_jsx(_components.code,{language:\`${language}\`,numberOfLines:\`1\`,children:_jsxs(_components.span,{className:\`line\`,children:[${words.map((word, index) => `_jsx(_components.span,{style:{color:\`#CF222E\`,"--shiki-dark":\`#569CD6\`},children:\`${index ? ' ' : ''}${word}\`})`).join(',')}]})})})})`;

describe('pages in the shape a real Mintlify site serves', () => {
  // quick-start: a card group with brand icons, one card drawing an inline SVG
  it('writes a card group as Columns of cards, each with its link and icon', () => {
    const cards = realShaped('Card,CardGroup,Heading', `_jsx(Heading,{level:\`2\`,id:\`mobile-sdks\`,children:\`Mobile SDKs\`}),\`
\`,_jsx(_components.p,{children:\`Add sign-in to a mobile app.\`}),\`
\`,_jsxs(CardGroup,{cols:4,children:[_jsx(Card,{title:\`Android\`,icon:\`android\`,iconType:\`brands\`,color:\`#3ddc84\`,href:\`/sdks/android\`}),_jsx(Card,{title:\`React Native\`,icon:\`react\`,iconType:\`brands\`,href:\`/sdks/react-native\`}),_jsx(Card,{title:\`Flutter\`,icon:_jsxs(_components.svg,{xmlns:\`http://www.w3.org/2000/svg\`,viewBox:\`0 0 24 25\`,children:[_jsx(_components.path,{d:\`M0 0h24v24H0z\`,fill:\`#47C5FB\`})]}),href:\`/sdks/flutter\`})]})`);
    const { mdx } = convertLive(html('/docs/quick-start', cards, 'Quick Start'), '## Mobile SDKs\n\n> [card] [Android](https://acme.example/docs/sdks/android.md)\n', `${ORIGIN}/docs/quick-start`);

    deployable(mdx);
    expect(mdx).toContain('## Mobile SDKs');
    expect(mdx).toContain('<Columns cols={4}>');
    expect(mdx).toContain('<Card title="Android" href="https://acme.example/docs/sdks/android" icon="fa-brands:android" />');
    expect(mdx).toContain('<Card title="React Native" href="https://acme.example/docs/sdks/react-native" icon="fa-brands:react" />');
    expect(mdx).toContain('<Card title="Flutter" href="https://acme.example/docs/sdks/flutter"');
    expect(mdx).not.toContain('[card]');
  });

  // sdklogin: one tab per sign-in channel, each holding a code group, beside a note
  it('writes tabs and the code groups inside them, without the ids the build stamps on them', () => {
    const tabs = realShaped('CodeBlock,CodeGroup,Heading,Note,Tab,Tabs', `_jsx(Note,{children:_jsx(_components.p,{children:\`Set up the SDK first.\`})}),\`
\`,_jsxs(Tabs,{children:[_jsxs(Tab,{title:\`Google\`,id:\`google\`,"data-child-heading-ids":\`["request"]\`,children:[_jsx(Heading,{level:\`2\`,id:\`request\`,children:\`Request\`}),_jsxs(_components.p,{children:[\`Set the channel to \`,_jsx(_components.code,{children:\`GOOGLE_SDK\`}),\`.\`]}),_jsxs(CodeGroup,{children:[${shikiCode('Java', 'java', ['final', 'Request', 'request', '=', 'new', 'Request();'])},${shikiCode('Kotlin', 'kotlin', ['val', 'request', '=', 'Request()'])}]})]}),_jsx(Tab,{title:\`Facebook\`,id:\`facebook\`,children:_jsx(_components.p,{children:\`Add the app ID.\`})})]})`);
    const { mdx } = convertLive(html('/docs/sdks/android/sdklogin', tabs, 'SDK Login'), '> [!NOTE]\n> Set up the SDK first.\n', `${ORIGIN}/docs/sdks/android/sdklogin`);

    deployable(mdx);
    expect(mdx).toContain('<Callout kind="info">');
    expect(mdx).toContain('<Tabs>');
    expect(mdx).toContain('<Tab title="Google">');
    expect(mdx).toContain('<Tab title="Facebook">');
    expect(mdx).toContain('<CodeGroup>');
    expect(mdx).toMatch(/```java Java\n\s*final Request request = new Request\(\);\n\s*```/);
    expect(mdx).toMatch(/```kotlin Kotlin\n\s*val request = Request\(\)\n\s*```/);
    expect(mdx).not.toMatch(/data-child-heading-ids|shiki/);
  });

  // google-phone-hint: a code group alone, one block per language
  it('writes a code group of highlighted blocks as the fences the author wrote', () => {
    const group = realShaped('CodeBlock,CodeGroup,Heading', `_jsx(Heading,{level:\`2\`,id:\`register\`,children:\`Register\`}),\`
\`,_jsxs(CodeGroup,{children:[${shikiCode('Kotlin', 'kotlin', ['PhoneHint.register(this)'])},${shikiCode('Java', 'java', ['PhoneHint.register(this);'])}]})`);
    const { mdx } = convertLive(html('/docs/sdks/android/phone-hint', group, 'Phone Hint'), '## Register\n\n```kotlin Kotlin\nPhoneHint.register(this)\n```\n', `${ORIGIN}/docs/sdks/android/phone-hint`);

    deployable(mdx);
    expect(mdx).toMatch(/<CodeGroup>\n\s*```kotlin Kotlin\n\s*PhoneHint\.register\(this\)\n\s*```\n\n\s*```java Java\n\s*PhoneHint\.register\(this\);\n\s*```\n<\/CodeGroup>/);
  });
});

describe('a component a Mintlify page declares itself', () => {
  const module = (declarations: string, content: string) => `"use strict";const{Fragment:_Fragment,jsx:_jsx,jsxs:_jsxs}=arguments[0];const{useMDXComponents:_provideComponents}=arguments[0];${declarations}
function _createMdxContent(props){const _components={p:\`p\`,..._provideComponents(),...props.components},{Mermaid,ParamField,_MdxComponentBoundary}=_components;return _jsxs(_Fragment,{children:[${content}]})}return{default:_createMdxContent};`;
  const read = (source: string) => mintlifyCompiledPage(html('/docs/api/list', source, 'List'), `${ORIGIN}/docs/api/list`)!;

  // a docs home page: a hero image for light mode only, with no alt, crashed the whole page
  it('writes a themed image that has no alt', () => {
    const { mdx } = read(module('', `_jsx(\`img\`,{src:\`https://cdn.example/rocket.png\`,className:\`mint-block dark:mint-hidden\`})`));

    expect(mdx).toContain('<img src="https://cdn.example/rocket.png" className="block dark:hidden" />');
  });

  // an API page's QueryParams states the limit field one way or the other
  it('is read for the props it was given, down the branch they choose', () => {
    const queryParams = `const QueryParams=({type,isRequired})=>{const _components={a:\`a\`,..._provideComponents()},{ParamField}=_components;if(!ParamField)_missingMdxReference(\`ParamField\`,true);return _jsxs(_Fragment,{children:[_jsx(\`h2\`,{children:\`Query Parameters\`}),isRequired?_jsxs(ParamField,{query:\`limit\`,type:\`number\`,children:[\`Number of \`,type,\` to retrieve.\`]}):_jsx(\`p\`,{children:[\`All \`,type,\` are returned.\`]})]})};`;

    const { mdx } = read(module(queryParams, `_jsx(_MdxComponentBoundary,{name:\`QueryParams\`,children:_jsx(QueryParams,{type:\`emails\`})})`));

    expect(mdx).toContain('## Query Parameters');
    expect(mdx).toContain('All emails are returned.');
    expect(mdx).not.toContain('<ParamField');
  });

  // a site's AcmeParamField camelCases a field's name in React state
  it('that only runs in the browser is written as the component it renders, and says what is not carried', () => {
    const wrapper = `const AcmeParamField=({children,body,...props})=>{const{ParamField}=_provideComponents()||{};const[lang]=useState(()=>localStorage.getItem(\`code\`));const resolvedBody=useMemo(()=>lang?body:body,[body,lang]);return _jsx(ParamField,{body:resolvedBody,...props,children})};`;

    const page = read(module(wrapper, `_jsx(AcmeParamField,{body:\`reply_to\`,type:\`string\`,children:_jsx(_components.p,{children:\`Reply-to address.\`})})`));

    expect(page.mdx).toContain('<ParamField body="reply_to" type="string">');
    expect(page.mdx).toContain('Reply-to address.');
    expect(page.notes).toEqual([expect.stringContaining('<AcmeParamField> is written as the <ParamField> it renders')]);
  });

  it('draws a diagram the author wrote as a mermaid fence', () => {
    const { mdx } = read(module('', `_jsx(Mermaid,{chart:\`sequenceDiagram
    A->>B: hello
\`})`));

    expect(mdx).toContain('```mermaid\nsequenceDiagram\n    A->>B: hello\n```');
  });
});
