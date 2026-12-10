/**
 * A site that builds its pages in the browser (docs.transactworld.com, on Paymentz's white-label
 * engine) serves a template: the brand's name, the sections a brand has, and every code sample
 * exist only once the page's script has run, and most samples only once a reader picks them.
 * Fetched, such a page migrates without its samples and the exactness gates still pass, because
 * they compare with what was captured. `--fetcher chrome` reads it as its readers see it.
 */
import { describe, it, expect } from 'vitest';
import { createServer, type Server } from 'node:http';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { htmlToIr } from '../src/ir/from-html.js';
import { getProfile, htmlAdapterOptions } from '../src/scrape/profiles.js';
import { extractSectionTabs, sectionOfUrl } from '../src/scrape/discovery.js';
import { fingerprint } from '../src/scrape/fingerprint.js';
import { captureNotesOf, openSourceRenderer, pageCaptureScript } from '../src/scrape/rendered-capture.js';
import { findChrome } from '../src/verify/browser.js';
import type { Block } from '../src/ir/types.js';

const ORIGIN = 'https://docs.example-brand.com';
const paymentz = getProfile('paymentz');

describe('the recorded states of a choice box', () => {
  const page = (box: string) => htmlToIr(`<html><body><div class="content-page"><div class="content"><h1>Payments</h1>${box}<footer>Copyright © Brand 2026</footer></div></div></body></html>`, htmlAdapterOptions(paymentz, { platform: 'paymentz', file: 'integration/payments.php' }));
  const box = `<div id="syncSnippets"><div data-dai-choices="tabs" data-dai-choices-label="Brand:">
    <div data-dai-choice="VISA"><div data-dai-choices="code"><pre data-dai-choice="curl">curl visa</pre><pre data-dai-choice="python2.7">print("visa")</pre></div></div>
    <div data-dai-choice="MC"><div data-dai-choices="code"><pre data-dai-choice="curl">curl mc</pre><pre data-dai-choice="node.js">mc()</pre></div></div>
  </div></div>`;

  it('reads a drop-down list as tabs and its language tabs as a code group of titled blocks', () => {
    const blocks = page(box).children;
    const tabs = blocks.find((block): block is Extract<Block, { type: 'component' }> => block.type === 'component' && block.name === 'Tabs')!;
    expect(tabs).toBeDefined();
    const [visa, mc] = tabs.children as Array<Extract<Block, { type: 'component' }>>;
    expect([visa.name, visa.props.title, mc.props.title]).toEqual(['Tab', 'VISA', 'MC']);
    const group = visa.children[0] as Extract<Block, { type: 'component' }>;
    expect(group.name).toBe('CodeGroup');
    expect(group.children).toMatchObject([
      { type: 'code', title: 'curl', lang: 'bash', value: 'curl visa' },
      { type: 'code', title: 'python2.7', lang: 'python', value: 'print("visa")' },
    ]);
    expect((mc.children[0] as Extract<Block, { type: 'component' }>).children[1]).toMatchObject({ title: 'node.js', lang: 'javascript' });
  });

  it('leaves the brand\'s copyright line out', () => {
    expect(JSON.stringify(page(box).children)).not.toContain('Copyright');
  });

  it('keeps the address of a section wrapper a link on the page lands on, and no other', () => {
    const html = page('<p><a href="#button">3.2 Apple Pay Button</a></p><div id="button"><p>3.2 Apple Pay Button</p></div><div id="layout"><p>Text</p></div>');
    const anchors = JSON.stringify(html.children).match(/<a id=\\"[^\\]+\\"><\/a>/g);
    expect(anchors).toEqual(['<a id=\\"button\\"></a>']);
  });

  it('keeps a code block no choice recorded as it was', () => {
    const [, code] = page('<pre>plain sample</pre>').children;
    expect(code).toMatchObject({ type: 'code', value: 'plain sample' });
    expect(code).not.toHaveProperty('title');
  });
});

describe('sections drawn as panels on the landing page', () => {
  const home = `<html><body><section class="price-item">
    <div class="panel-body"><h4>User Guide</h4><ul><li><a href="user-guide/index.php"><span>Getting Started</span></a></li><li><a href="user-guide/merchant-signup.php">Merchant Signup</a></li></ul></div>
    <div class="panel-body"><h4>Integration</h4><ul><li><a href="integration/index.php"><span>Getting Started</span></a></li></ul></div>
  </section></body></html>`;

  it('names each section by its heading and opens it at its first page', () => {
    expect(extractSectionTabs(home, `${ORIGIN}/`, ORIGIN, paymentz)).toEqual([
      { label: 'User Guide', url: `${ORIGIN}/user-guide/index.php` },
      { label: 'Integration', url: `${ORIGIN}/integration/index.php` },
    ]);
  });

  it('places every page of a folder in the section opened at its index page', () => {
    const sections = extractSectionTabs(home, `${ORIGIN}/`, ORIGIN, paymentz)!;
    expect(sectionOfUrl(`${ORIGIN}/user-guide/merchant-signup.php`, sections)?.label).toBe('User Guide');
    expect(sectionOfUrl(`${ORIGIN}/integration/index.php`, sections)?.label).toBe('Integration');
    expect(sectionOfUrl(`${ORIGIN}/wallet/index.php`, sections)).toBeUndefined();
  });

  it('still reads a section switcher drawn as links by their own text', () => {
    const gitbook = getProfile('gitbook');
    const switcher = `<html><body><nav>${['Docs', 'API'].map((label) => `<a data-gb-section="true" href="/${label.toLowerCase()}">${label}</a>`).join('')}</nav></body></html>`;
    const stated = extractSectionTabs(switcher, `${ORIGIN}/`, ORIGIN, { ...gitbook, navSectionSelector: 'a[data-gb-section]' });
    expect(stated?.map((section) => section.label)).toEqual(['Docs', 'API']);
  });
});

describe('recognising the white-label engine', () => {
  it('names paymentz from the landing page the server sends', () => {
    const served = `<!DOCTYPE html><html><head id="dynamic-title"><link href="css_launch/main.css" rel="stylesheet"><script src="assets/js/script.js"></script>
      <script>var hostName = getHostName();</script></head><body><h1 id="logoWL"></h1><h2><script>document.write(hostName)</script> Documentation</h2></body></html>`;
    const result = fingerprint({ html: served });
    expect(result.best?.platform).toBe('paymentz');
    expect(result.ambiguous).toBe(false);
  });
});

describe('the capture script', () => {
  it('is one expression the browser evaluates, carrying the profile\'s choice boxes and sidebar', () => {
    const script = pageCaptureScript(paymentz);
    expect(script.startsWith('(async (config) =>')).toBe(true);
    expect(script).toContain('"widget":"div:has(> .cp-tabs)"');
    expect(script).toContain('"nav":"#sidebar-menu"');
    // nothing in it is left for a template to fill in
    expect(script).not.toMatch(/\$\{/);
  });

  it('reads back the record a capture leaves in the page', () => {
    const notes = { hidden: [{ element: 'li#partnermenu', text: 'PARTNER BACKOFFICE -- Login' }], choices: [] };
    const record = JSON.stringify(notes).split('-').join('\\u002d');
    expect(captureNotesOf(`<html><body><p>x</p><!-- dai-capture ${record} --></body></html>`)).toEqual(notes);
    expect(captureNotesOf('<html><body>fetched</body></html>')).toBeUndefined();
  });
});

const chrome = findChrome();
describe.skipIf(!chrome)('a page read in a real browser', () => {
  const listen = async (pages: Record<string, { type: string; body: string }>): Promise<{ base: string; server: Server }> => {
    const server = createServer((request, response) => {
      const page = pages[(request.url ?? '').split('?')[0]];
      response.writeHead(page ? 200 : 404, { 'content-type': page?.type ?? 'text/html' });
      // the samples answer slowly, as a real server does, so a capture that does not wait for them reads the old one
      setTimeout(() => response.end(page?.body ?? 'missing'), (request.url ?? '').startsWith('/samples') ? 120 : 0);
    });
    await new Promise<void>((ready) => server.listen(0, '127.0.0.1', ready));
    return { base: `http://127.0.0.1:${(server.address() as { port: number }).port}`, server };
  };

  // The white-label engine in miniature: the brand's name written by script, another brand's
  // section and sidebar group hidden, a collapsed sidebar group a reader opens, and a sample box
  // whose code block is refilled from the server on every choice.
  const page = `<!DOCTYPE html><html><head><style>#sidebar-menu ul ul { display: none; } .onlyForMobile { display: none; } .tile-icon { width: 100px; height: 100px; } .tab-pane { display: none; } .tab-pane.active { display: block; } .modal { display: none; }</style></head><body>
    <div class="side-menu"><div id="sidebar-menu"><ul>
      <li class="has_sub"><a href="javascript:void(0);"><span>AUTH API</span></a><ul><li><a href="/auth.php">Auth Token API</a></li></ul></li>
      <li class="has_sub" id="partnermenu"><a href="javascript:void(0);"><span>PARTNER BACKOFFICE</span></a><ul><li><a href="/partner.php">Partner Login</a></li></ul></li>
    </ul></div></div>
    <div class="content-page"><div class="content">
      <p>The <script>document.write('Brand')</script> platform provides APIs.</p>
      <div id="walletdiv"><h2>Wallet API</h2></div>
      <img class="tile-icon" src="/icon.png">
      <div class="widget-tabbed"><ul class="nav-tabs"><li><a href="#api">Through API</a></li><li><a href="#url">Through URL</a></li></ul>
        <div class="tab-content"><div class="tab-pane active" id="api"><p>Post the parameters.</p></div><div class="tab-pane" id="url"><p>Open the login page.</p></div></div></div>
      <div id="guide" class="modal"><h4 class="modal-title">Plugin Guide</h4><div class="modal-body"><p>Upload the module.</p></div></div>
      <div id="snippets">
        <div class="selectedStylePt"><span>Brand:</span> <select id="brand"><option value="VISA">VISA</option><option value="MC">MC</option></select></div>
        <div class="selectedStylePt onlyForMobile"><span>Language:</span> <select><option>curl</option><option>php</option></select></div>
        <div class="cp-tabs"><ul class="nav-tabs"><li data-ptype="curl">curl</li><li data-ptype="php">php</li></ul><pre></pre></div>
      </div>
    </div></div>
    <script>
      document.getElementById('walletdiv').style.display = 'none';
      document.getElementById('partnermenu').style.display = 'none';
      const state = { brand: 'VISA', language: 'curl' };
      const refill = () => { const request = new XMLHttpRequest(); request.open('GET', '/samples/' + state.brand + '/' + state.language); request.onload = () => { document.querySelector('pre').textContent = request.responseText; }; request.send(); };
      document.getElementById('brand').addEventListener('change', (event) => { state.brand = event.target.value; refill(); });
      document.querySelectorAll('.cp-tabs .nav-tabs li').forEach((tab) => tab.addEventListener('click', () => { state.language = tab.dataset.ptype; refill(); }));
      document.querySelectorAll('.widget-tabbed .nav-tabs li').forEach((tab) => tab.addEventListener('click', () => {
        document.querySelectorAll('.widget-tabbed .tab-pane').forEach((pane) => pane.classList.toggle('active', '#' + pane.id === tab.querySelector('a').getAttribute('href')));
      }));
      refill();
    </script></body></html>`;
  // a 1x1 transparent picture the stylesheet draws at 100 pixels
  const icon = { type: 'image/png', body: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=', 'base64') as unknown as string };
  const samples = Object.fromEntries(['VISA', 'MC'].flatMap((brand) => ['curl', 'php'].map((language) => [`/samples/${brand}/${language}`, { type: 'text/plain', body: `${language} sample for ${brand}` }])));

  it('records every choice, leaves out what no reader sees and keeps the collapsed sidebar group', async () => {
    process.env.DAI_ALLOW_LOCAL_PREVIEW = '1';
    const { base, server } = await listen({ '/guide.php': { type: 'text/html', body: page }, '/icon.png': icon, ...samples });
    const workspace = mkdtempSync(join(tmpdir(), 'dai-rendered-'));
    const renderer = await openSourceRenderer(workspace, `${base}/guide.php`, paymentz, { concurrency: 1 });
    try {
      const html = await renderer.render(`${base}/guide.php`);
      const notes = captureNotesOf(html)!;
      expect(notes.error).toBeUndefined();
      expect(notes.choices).toEqual([{ widget: 'div#snippets', labels: ['Brand:'], states: 4 }, { widget: 'div.widget-tabbed', labels: [], states: 2 }]);
      // a picture the stylesheet sizes keeps the size readers see
      expect(html).toMatch(/<img class="tile-icon" src="\/icon.png" width="100" height="100">/);
      expect(notes.hidden.map((entry) => entry.element)).toEqual(expect.arrayContaining(['li#partnermenu.has_sub', 'div#walletdiv']));

      const blocks = htmlToIr(html, htmlAdapterOptions(paymentz, { platform: 'paymentz', file: 'guide.php' })).children;
      const text = JSON.stringify(blocks);
      // the words a reader reads, joined across the text nodes the script's write splits them into
      const words = [...text.matchAll(/"value":"([^"]*)"/g)].map((match) => match[1]).join('');
      expect(words).toContain('The Brand platform provides APIs.');
      for (const brand of ['VISA', 'MC']) for (const language of ['curl', 'php']) expect(text).toContain(`${language} sample for ${brand}`);
      expect(text).not.toContain('Wallet API');
      // both panes of a tab set, as tabs; the dialog a button opens, as a collapsible section
      expect(words).toContain('Post the parameters.');
      expect(words).toContain('Open the login page.');
      expect(blocks).toEqual(expect.arrayContaining([expect.objectContaining({ name: 'Tabs' }), expect.objectContaining({ name: 'details', props: { summary: 'Plugin Guide' } })]));
      expect(text).not.toContain('Language:');
      // a collapsed group stays in the sidebar for discovery; another brand's group does not
      expect(html).toContain('href="/auth.php"');
      expect(html).not.toContain('href="/partner.php"');
    } finally {
      await renderer.close();
      server.close();
      rmSync(workspace, { recursive: true, force: true });
    }
  }, 120_000);
});
