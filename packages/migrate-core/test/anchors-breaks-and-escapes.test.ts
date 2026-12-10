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

describe('a grid of tiles', () => {
  it('reads a row nested in the grid as more tiles of that grid, not a grid squeezed into one cell', () => {
    const tile = (label: string) => `<div class="col-sm-4"><a href="${label}.php"><h2>${label}</h2></a></div>`;
    const page = `<div class="content-page"><div class="container"><div class="row">${tile('Login')}${tile('Signup')}<div class="row">${tile('Specifications')}${tile('Codes')}</div></div></div></div>`;
    const blocks = htmlToIr(`<html><body>${page}</body></html>`, htmlAdapterOptions(getProfile('paymentz'), { platform: 'paymentz', file: 'index.php' })).children;
    const grid = blocks.find((block) => block.type === 'component' && block.name === 'CardGroup') as Extract<Block, { type: 'component' }>;
    expect(grid.children.map((child) => (child as Extract<Block, { type: 'component' }>).name)).toEqual(['Card', 'Card', 'Card', 'Card']);
  });

  it('reads a gallery tile as the full picture it opens, captioned with its words, in a grid as wide as its pictures', () => {
    const shot = (file: string, caption: string) => `<div class="col-sm-4"><a href="images/${file}" class="gallery-item"><img src="images/thumbnail/${file}" height="150"></a><h5>${caption}</h5></div>`;
    const read = (row: string) => htmlToIr(`<html><body><div class="content-page"><div class="container"><div class="row">${row}</div></div></div></body></html>`, htmlAdapterOptions(getProfile('paymentz'), { platform: 'paymentz', file: 'user-guide/merchant-transactions.php' }));
    const two = read(shot('capture_1.png?v=1', 'Transactions to be captured') + shot('capture_2.png?v=1', 'Capture'));
    const grid = two.children[0] as Extract<Block, { type: 'component' }>;
    expect(grid).toMatchObject({ name: 'CardGroup', props: { cols: 2 } });
    expect(grid.children).toMatchObject([
      { type: 'figure', image: { url: 'images/capture_1.png?v=1', alt: 'Transactions to be captured' }, caption: [{ value: 'Transactions to be captured' }] },
      { type: 'figure', image: { url: 'images/capture_2.png?v=1' }, caption: [{ value: 'Capture' }] },
    ]);
    expect(two.images.map((image) => image.url)).toEqual(['images/capture_1.png?v=1', 'images/capture_2.png?v=1']);
    // one picture stands alone, and a tile with no words is the picture with no caption
    const one = read(`<div class="col-sm-4"><a href="images/marketplace-onboarding.png"><img src="images/thumbnail/marketplace-onboarding.png"></a></div>`);
    expect(one.children).toMatchObject([{ type: 'image', url: 'images/marketplace-onboarding.png' }]);
    // a tile that links to a page stays a card
    expect(read(`<div class="col-sm-4"><a href="login.php"><img src="icon.png"><h2>Login</h2></a></div>`).children[0]).toMatchObject({ name: 'CardGroup', props: { cols: 3 } });
  });

  it('reads the landing page as its banner text, then each section\'s heading and its pages as cards', () => {
    const html = `<html><head><title>Transactworld Documentation</title></head><body><div id="preloader_container">
      <header class="preloader_header"><svg></svg></header>
      <section class="hero_fullscreen"><div class="container top_bar"><div class="row"><h1 id="logoWL"><a href=""><img src="images_launch/logo.png" alt="Logo"></a></h1></div></div>
        <div id="particles-js"><div class="container align-center" id="main_content"><div class="content_container row">
          <h2 class="slogan">Transactworld Documentation</h2><h6 id="head_content">Welcome to Transactworld Documentation.<br class="hidden-xs">Let's jump right in!</h6>
          <div class="newsletter_form"><nav class="cl-effect-20"><a href="integration/index.php"><span>Get Started</span></a></nav></div>
        </div></div><canvas></canvas></div></section>
      <section class="price-item"><div class="row" id="rowid">
        <div class="col-md-4 col-sm-4"><div class="panel"><div class="panel-body"><h4>User Guide</h4><ul><li><a href="user-guide/index.php"><span>Getting Started</span></a></li></ul></div></div></div>
        <div class="col-md-4 col-sm-4"><div class="panel"><div class="panel-body"><h4>Integration</h4><ul><li><a href="integration/index.php"><span>Getting Started</span></a></li></ul></div></div></div>
      </div></section></div></body></html>`;
    const blocks = htmlToIr(html, htmlAdapterOptions(getProfile('paymentz'), { platform: 'paymentz', file: 'index.php' })).children;
    expect(blocks.map((block) => block.type === 'component' ? block.name : block.type)).toEqual(['heading', 'paragraph', 'paragraph', 'heading', 'CardGroup', 'heading', 'CardGroup']);
    expect(blocks[4]).toMatchObject({ props: { cols: 3 }, children: [{ name: 'Card', props: { title: 'Getting Started', href: 'user-guide/index.php' } }] });
    expect(blocks[6]).toMatchObject({ children: [{ name: 'Card', props: { title: 'Getting Started', href: 'integration/index.php' } }] });
  });

  it('reads a row that holds no tile (a figure and its caption) in place, not as a grid squeezing it into one cell', () => {
    const page = `<div class="content-page"><p>Select the file.</p><section class="services-block"><div class="container"><div class="row zoom-gallery"><div class="col-sm-12"><div title="Figure 1" class="gallery-item"><img src="../images/plugins/new/prestashop1v8.png"></div><h5><strong>Figure 1</strong></h5></div></div></div></section></div>`;
    const blocks = htmlToIr(`<html><body>${page}</body></html>`, htmlAdapterOptions(getProfile('paymentz'), { platform: 'paymentz', file: 'integration/third-party-plugins.php' })).children;
    expect(blocks.map((block) => block.type)).toEqual(['paragraph', 'image', 'heading']);
  });

  it('reads the standard kit\'s tiles as cards titled by their label, each keeping its download link', () => {
    const tile = (label: string, repo: string) => `<div class="plugin shadow"><div class="int"></div><div class="row title">${label}</div><br><a class="btn pagelinks" href="https://github.com/plugin-repo/${repo}"><i class="fa fa-github"></i>&nbsp;DOWNLOAD</a></div>`;
    const page = `<div class="content-page"><div class="container padding"><div class="plugins-container has-columns">${tile('PHP', 'standard-checkout-php')}${tile('JAVA', 'standard-checkout-java')}</div></div></div>`;
    const blocks = htmlToIr(`<html><body>${page}</body></html>`, htmlAdapterOptions(getProfile('paymentz'), { platform: 'paymentz', file: 'integration/standard-kit.php' })).children;
    expect(blocks).toMatchObject([{ name: 'CardGroup', props: { cols: 3 }, children: [
      { name: 'Card', props: { title: 'PHP' }, children: [{ type: 'paragraph', children: [{ type: 'link', url: 'https://github.com/plugin-repo/standard-checkout-php' }] }] },
      { name: 'Card', props: { title: 'JAVA' } },
    ] }]);
  });

  it('writes no grid for an empty row between two sections', () => {
    const page = `<div class="content-page"><h2>Cards</h2><div class="container"><div class="row">\n  </div></div><h2>QR Integration</h2></div>`;
    const blocks = htmlToIr(`<html><body>${page}</body></html>`, htmlAdapterOptions(getProfile('paymentz'), { platform: 'paymentz', file: 'integration.php' })).children;
    expect(blocks.some((block) => block.type === 'component')).toBe(false);
    expect(blocks.filter((block) => block.type === 'heading')).toHaveLength(2);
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
