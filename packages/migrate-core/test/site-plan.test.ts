/**
 * A migrated site used to open in the platform's default colours under a text logo, with none of
 * the top bar's links and every old address answering 404: the migration wrote `name`,
 * `initialRoute` and `navigation`, and nothing else the platform can be told. How a site presents
 * itself is not content, so it is a plan a person reviews (plan/site.yaml) — proposed from what
 * the source states about itself, written through the platform's own settings, checked against
 * the platform's own schema.
 */
import { describe, it, expect } from 'vitest';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { validateSiteConfig } from '@dai/content-contract';
import { fernBranding, hexColor, mintlifyBranding, renderedBranding, siteBrandingFromPage } from '../src/scrape/site-branding.js';
import { keptExternalByDecision, type AssetManifest } from '../src/assets/manifest.js';
import { documentationSiteSettings, proposeSitePlan, readSitePlan, sitePlanImages, writeSitePlan, MIGRATION_STYLESHEET, MIGRATION_STYLESHEET_CSS } from '../src/nav/site-plan.js';

const DOCS_JSON = {
  name: 'Acme', description: 'Acme developer documentation.',
  colors: { primary: '#166E3F', light: '#26BD6C', dark: '#0D4A2A' },
  logo: { light: 'https://cdn.acme.test/logo/light.svg', dark: 'https://cdn.acme.test/logo/dark.svg', href: 'https://acme.test' },
  favicon: 'https://cdn.acme.test/favicon.svg',
  navbar: { links: [{ label: 'Talk to us', href: 'https://acme.test/contact' }], primary: { type: 'button', label: 'Get started', href: 'https://acme.test/start' } },
  footer: { socials: { twitter: 'https://x.com/acme', github: 'https://github.com/acme' }, links: [{ header: 'Company', items: [{ label: 'About', href: 'https://acme.test/about' }, { label: 'No address' }] }, { header: 'Empty', items: [] }] },
  fonts: { family: 'Inter' }, banner: { content: 'New!' },
  seo: { metatags: { 'twitter:site': '@acme', 'og:locale': 'en_US', canonical: 'https://acme.test/docs' } },
};

describe('what a source states about how it presents itself', () => {
  it('reads a Mintlify configuration: light-mode and dark-mode brand colour, logo pair, favicon, top bar, SEO statements', () => {
    expect(mintlifyBranding(DOCS_JSON)).toEqual({
      evidence: 'mintlify-config', name: 'Acme', description: 'Acme developer documentation.',
      // Mintlify draws with `primary` in light mode and with `light` in dark mode; `dark` is a hover shade
      colors: { light: '#166e3f', dark: '#26bd6c' },
      logo: { light: 'https://cdn.acme.test/logo/light.svg', dark: 'https://cdn.acme.test/logo/dark.svg', href: 'https://acme.test' },
      favicon: { light: 'https://cdn.acme.test/favicon.svg' },
      navbar: { primary: { title: 'Get started', link: 'https://acme.test/start' }, links: [{ title: 'Talk to us', link: 'https://acme.test/contact' }] },
      seo: { 'twitter:site': '@acme', 'og:locale': 'en_US' },
      // Mintlify's shape is the platform's own; `twitter` is its older name for x, and a link with no address is none
      footer: { links: [{ header: 'Company', items: [{ label: 'About', href: 'https://acme.test/about' }] }], socials: { x: 'https://x.com/acme', github: 'https://github.com/acme' } },
      unsupported: [expect.stringMatching(/^fonts: .*fixed list/), expect.stringMatching(/^banner: .*outside documentation\.json/)],
      // docs.json states no icons.library, and Mintlify's default is Font Awesome
      iconLibrary: 'fontawesome',
    });
  });

  it('reads the icon library a Mintlify site draws from, Tabler included', () => {
    expect(mintlifyBranding({ icons: { library: 'lucide' } })?.iconLibrary).toBe('lucide');
    const tabler = mintlifyBranding({ icons: { library: 'tabler' } });
    expect(tabler?.iconLibrary).toBe('tabler');
    expect(tabler?.unsupported ?? []).toEqual([]);
  });

  it('proposes the source platform\'s icon library, and Lucide for a site with none', () => {
    expect(proposeSitePlan(undefined, { iconLibrary: 'fontawesome' }).iconLibrary).toBe('fontawesome');
    expect(proposeSitePlan(undefined).iconLibrary).toBe('lucide');
  });

  it('reads a rendered page: per-scheme favicons, the header\'s logo pair, the brand colour a platform publishes as a variable, the header\'s links out', () => {
    const html = `<html><head>
      <link rel="icon" href="/~img/icon-light.png" media="(prefers-color-scheme: light)"><link rel="icon" href="/~img/icon-dark.png" media="(prefers-color-scheme: dark)">
      <link rel="apple-touch-icon" href="/touch.png"><meta property="og:site_name" content="Acme Docs"><meta name="twitter:site" content="@acme">
      <style>:root{--primary-original: 254 85 27;}</style></head><body>
      <header><a href="https://acme.test/"><img alt="Logo" class="block dark:hidden" src="/~img/logo-light.svg"><img alt="Logo" class="hidden dark:block" src="/~img/logo-dark.svg"></a>
        <a href="https://acme.test/pricing">Pricing</a><a class="button" href="https://app.acme.test/join">Sign up</a><a href="/docs/guides">Guides</a></header></body></html>`;
    expect(siteBrandingFromPage('gitbook', html, 'https://acme.test/docs')).toEqual({
      evidence: 'gitbook-rendered', name: 'Acme Docs',
      colors: { light: '#fe551b', dark: '#fe551b' },
      logo: { light: 'https://acme.test/~img/logo-light.svg', dark: 'https://acme.test/~img/logo-dark.svg' },
      favicon: { light: 'https://acme.test/~img/icon-light.png', dark: 'https://acme.test/~img/icon-dark.png' },
      // a link into the documentation is navigation, not a top-bar link; the button is the call to action
      navbar: { primary: { title: 'Sign up', link: 'https://app.acme.test/join' }, links: [{ title: 'Pricing', link: 'https://acme.test/pricing' }] },
      seo: { 'twitter:site': '@acme' },
    });
    expect(renderedBranding('<html><head></head><body><p>nothing stated</p></body></html>', 'https://x.test/')).toBeUndefined();
  });

  it('reads the footer a rendered page draws: social icons, columns under a heading, the copyright line', () => {
    const html = `<html><body><article><footer><a href="/next">Next page</a></footer></article>
      <footer><a href="https://www.linkedin.com/company/acme"><svg></svg></a><a href="https://twitter.com/intent/tweet?url=x">Share</a><a href="https://twitter.com/acme"></a>
        <div><h4>Company</h4><ul><li><a href="/about">About</a></li><li><a href="https://acme.test/jobs"> Jobs
          </a></li></ul></div><ul><li><a href="/loose">No heading</a></li></ul>
        <p>Copyright © 2026 Acme Inc.</p></footer></body></html>`;
    expect(renderedBranding(html, 'https://acme.test/docs')?.footer).toEqual({
      links: [{ header: 'Company', items: [{ label: 'About', href: 'https://acme.test/about' }, { label: 'Jobs', href: 'https://acme.test/jobs' }] }],
      // a link that shares the page is no profile
      socials: { linkedin: 'https://www.linkedin.com/company/acme', x: 'https://twitter.com/acme' },
      copyright: 'Copyright © 2026 Acme Inc.',
    });
  });

  it('reads the social addresses a Fern docs.yml states, and says its footer component is not carried', () => {
    expect(fernBranding({ 'footer-links': { hackernews: 'https://news.ycombinator.com/user?id=acme', github: 'https://github.com/acme' } })?.footer).toEqual({ socials: { 'hacker-news': 'https://news.ycombinator.com/user?id=acme', github: 'https://github.com/acme' } });
    expect(fernBranding({ footer: './components/Footer.tsx' })?.unsupported).toEqual([expect.stringContaining('footer component (./components/Footer.tsx)')]);
  });

  it('states a colour as the #rrggbb the platform accepts, or not at all', () => {
    expect(hexColor('#ABC')).toBe('#aabbcc');
    expect(hexColor('254 85 27')).toBe('#fe551b');
    expect(hexColor('rgb(22, 110, 63)')).toBe('#166e3f');
    expect(hexColor('tomato')).toBeUndefined();
  });
});

describe('the site plan', () => {
  const plan = proposeSitePlan(mintlifyBranding(DOCS_JSON));

  it('is proposed from the source\'s own statements, names what the platform has no setting for, and survives the file a person edits', () => {
    expect(plan).toMatchObject({ branding: { carry: true, colors: { light: '#166e3f', dark: '#26bd6c' } }, template: 'classic', stylesheet: true, redirects: true, footer: { socials: { x: 'https://x.com/acme' } }, notCarried: [expect.stringContaining('fonts'), expect.stringContaining('banner')] });
    const workspace = mkdtempSync(join(tmpdir(), 'dai-site-plan-')); mkdirSync(join(workspace, 'plan'));
    expect(readSitePlan(workspace)).toBeUndefined();
    writeSitePlan(workspace, plan);
    expect(readSitePlan(workspace)).toEqual(plan);
    writeFileSync(join(workspace, 'plan', 'site.yaml'), 'branding:\n  carry: true\nfooter:\n  links:\n    - header: Company\n');
    expect(() => readSitePlan(workspace)).toThrow(/footer must hold links/);
    writeFileSync(join(workspace, 'plan', 'site.yaml'), 'branding:\n  carry: true\n  colors:\n    light: tomato\n');
    expect(() => readSitePlan(workspace)).toThrow(/branding.colors.light "tomato" is not a colour/);
  });

  it('opens with the template a person chose at init, and classic when they chose none', () => {
    expect(proposeSitePlan(undefined, { template: 'atlas' }).template).toBe('atlas');
    expect(proposeSitePlan(undefined).template).toBe('classic');
  });

  it('asks the assets stage to host every image it shows', () => {
    expect(sitePlanImages(plan)).toEqual(['https://cdn.acme.test/logo/light.svg', 'https://cdn.acme.test/logo/dark.svg', 'https://cdn.acme.test/favicon.svg']);
    expect(sitePlanImages({ ...plan, branding: { ...plan.branding, carry: false } })).toEqual([]);
  });

  it('is written under the platform\'s own keys, with hosted images only, and the platform\'s schema accepts it', () => {
    const hosted = (url: string): string | undefined => (url.includes('/logo/') ? url.replace('cdn.acme.test', 'media.documentation.test') : undefined);
    const { settings, leftOut } = documentationSiteSettings({ name: 'Acme', plan, hosted, redirects: [{ source: '/old', destination: '/new', statusCode: 308 }, { source: '/same', destination: '/same' }, { source: '/temp', destination: '/t', statusCode: 307 }, { source: '/', destination: '/index' }] });
    expect(settings).toEqual({
      name: 'Acme', template: 'classic', icons: { library: 'fontawesome' },
      colors: { light: { brand: '#166e3f' }, dark: { brand: '#26bd6c' } },
      'logo-light': 'https://media.documentation.test/logo/light.svg', 'logo-dark': 'https://media.documentation.test/logo/dark.svg', 'logo-href': 'https://acme.test',
      navbar: { actions: { primary: { title: 'Get started', link: 'https://acme.test/start' }, links: [{ title: 'Talk to us', link: 'https://acme.test/contact' }] } },
      footer: { links: [{ header: 'Company', items: [{ label: 'About', href: 'https://acme.test/about' }] }], socials: { x: 'https://x.com/acme', github: 'https://github.com/acme' } },
      seo: { 'twitter:site': '@acme', 'og:locale': 'en_US' },
      customCss: [{ src: MIGRATION_STYLESHEET }],
      redirects: [{ source: '/old', destination: '/new' }, { source: '/temp', destination: '/t', statusCode: 307 }],
    });
    // the favicon could not be hosted: it is left out and said so, never written as a link to the source host
    expect(leftOut).toEqual([expect.stringContaining('favicon: https://cdn.acme.test/favicon.svg is not hosted')]);
    expect(validateSiteConfig({ ...settings, navigation: { pages: [] } })).toEqual([]);
  });

  // DAI-498: the platform takes favicon: { light, dark }, as Mintlify does.
  it('writes a light and dark favicon pair when the source has two, and the platform\'s schema accepts it', () => {
    const hosted = (url: string): string => url.replace('cdn.acme.test', 'media.documentation.test');
    const twoFavicons = { ...plan, branding: { ...plan.branding, favicon: { light: 'https://cdn.acme.test/favicon.svg', dark: 'https://cdn.acme.test/favicon-dark.svg' } } };
    const { settings, leftOut } = documentationSiteSettings({ name: 'Acme', plan: twoFavicons, hosted });
    expect(settings.favicon).toEqual({ light: 'https://media.documentation.test/favicon.svg', dark: 'https://media.documentation.test/favicon-dark.svg' });
    expect(leftOut).toEqual([]);
    expect(validateSiteConfig({ ...settings, navigation: { pages: [] } })).toEqual([]);
  });

  it('writes one favicon when the source\'s two are the same file, or when the dark one is not hosted', () => {
    const same = { ...plan, branding: { ...plan.branding, favicon: { light: 'https://cdn.acme.test/favicon.svg', dark: 'https://cdn.acme.test/favicon.svg' } } };
    expect(documentationSiteSettings({ name: 'Acme', plan: same, hosted: (url) => url }).settings.favicon).toBe('https://cdn.acme.test/favicon.svg');
    const twoFavicons = { ...plan, branding: { ...plan.branding, favicon: { light: 'https://cdn.acme.test/favicon.svg', dark: 'https://cdn.acme.test/favicon-dark.svg' } } };
    const lightOnlyHosted = (url: string): string | undefined => (url.endsWith('/favicon.svg') ? url : undefined);
    const { settings, leftOut } = documentationSiteSettings({ name: 'Acme', plan: twoFavicons, hosted: lightOnlyHosted });
    expect(settings.favicon).toBe('https://cdn.acme.test/favicon.svg');
    expect(leftOut).toEqual(expect.arrayContaining([expect.stringContaining('favicon (dark): https://cdn.acme.test/favicon-dark.svg is not hosted')]));
  });

  it('states Lucide too, so publishing into a project set to another library cannot redraw the icons', () => {
    expect(documentationSiteSettings({ name: 'Acme', plan: { ...plan, iconLibrary: 'lucide' } }).settings.icons).toEqual({ library: 'lucide' });
  });

  it('writes the name alone when a person left the source\'s brand out, and nothing at all it was not asked for', () => {
    const { settings } = documentationSiteSettings({ name: 'Acme', plan: { branding: { carry: false, colors: { light: '#166e3f' } }, stylesheet: false, redirects: false }, redirects: [{ source: '/old', destination: '/new' }] });
    expect(settings).toEqual({ name: 'Acme' });
    expect(documentationSiteSettings({ name: 'Acme' }).settings).toEqual({ name: 'Acme' });
  });

  it('carries the background a Mintlify source states, and stands a gradient in for a background image it cannot carry', () => {
    const stated = proposeSitePlan(mintlifyBranding({ name: 'Acme', background: { decoration: 'grid', color: { light: '#F9F9F9', dark: '#0c101f' } } }));
    expect(stated.background).toEqual({ color: { light: '#f9f9f9', dark: '#0c101f' }, decoration: 'grid' });
    expect(stated.notCarried ?? []).toEqual([]);
    const pictured = proposeSitePlan(mintlifyBranding({ name: 'Acme', background: { image: 'https://cdn.acme.test/bg.png', color: { light: '#F9F9F9', dark: '#0c101f' } } }));
    expect(pictured.background).toEqual({ color: { light: '#f9f9f9', dark: '#0c101f' }, decoration: 'gradient' });
    expect(pictured.notCarried).toEqual(['background image (https://cdn.acme.test/bg.png): the platform has no background image; a decoration is proposed in its place']);

    const workspace = mkdtempSync(join(tmpdir(), 'dai-site-background-')); mkdirSync(join(workspace, 'plan'));
    writeSitePlan(workspace, pictured);
    expect(readFileSync(join(workspace, 'plan', 'site.yaml'), 'utf8')).toMatch(/# stands in for the background image[^\n]*\n\s+decoration: gradient/);
    const { settings } = documentationSiteSettings({ name: 'Acme', plan: readSitePlan(workspace) });
    expect(settings.background).toEqual({ color: { light: '#f9f9f9', dark: '#0c101f' }, decoration: 'gradient' });
    expect(validateSiteConfig({ ...settings, navigation: { pages: [] } })).toEqual([]);
    // the brand left out leaves its background out too
    expect(documentationSiteSettings({ name: 'Acme', plan: { ...pictured, branding: { carry: false } } }).settings.background).toBeUndefined();
  });

  it('writes a logo and favicon kept at their source addresses by a named decision, as the pages\' pictures are', () => {
    const logo = 'https://cdn.acme.test/logo/light.svg'; const favicon = 'https://cdn.acme.test/favicon.svg';
    const entry = (url: string) => ({ hash: url, sourceUrls: [url], references: [], status: 'kept-external' as const, altMissing: false });
    const manifest = { byUrl: { [logo]: logo, [favicon]: favicon }, entries: { [logo]: entry(logo), [favicon]: entry(favicon) }, keptExternal: { by: 'Krishna', at: '2026-12-08T00:00:00Z' } } as unknown as AssetManifest;
    expect(keptExternalByDecision(manifest, manifest.entries[logo])).toBe(true);
    expect(keptExternalByDecision({ ...manifest, keptExternal: undefined }, manifest.entries[logo])).toBe(false);
    const hosted = (url: string) => (keptExternalByDecision(manifest, manifest.entries[manifest.byUrl[url]]) ? url : undefined);
    const { settings, leftOut } = documentationSiteSettings({ name: 'Acme', plan: { branding: { carry: true, logo: { light: logo }, favicon: { light: favicon } }, stylesheet: false, redirects: false }, hosted });
    expect(settings).toMatchObject({ 'logo-light': logo, 'logo-dark': logo, favicon });
    expect(leftOut).toEqual([]);
    expect(validateSiteConfig({ ...settings, navigation: { pages: [] } })).toEqual([]);
  });

  it('ships a stylesheet that touches only what the migration itself wrote', () => {
    const selectors = [...MIGRATION_STYLESHEET_CSS.matchAll(/^([^\s/@{}][^{]*)\{/gm)].map((match) => match[1].trim());
    expect(selectors.length).toBeGreaterThan(0);
    for (const selector of selectors) expect(selector, `${selector} is not scoped to a dai-mig- hook`).toMatch(/dai-mig-/);
  });
});

describe('the platform\'s schema, as the migration applies it', () => {
  it('refuses a setting the platform does not have, where the platform itself would only ignore it', () => {
    expect(validateSiteConfig({ name: 'Acme', navigation: { pages: [] }, announcement: { text: 'New' } })[0].message).toMatch(/additional properties.*"announcement"/);
    expect(validateSiteConfig({ name: 'Acme', navigation: { pages: [] }, colors: { light: { brand: 'green' } } })[0].message).toMatch(/\/colors\/light\/brand/);
    expect(validateSiteConfig({ name: 'Acme', navigation: { pages: [] }, template: 'fancy' })[0].message).toMatch(/\/template/);
  });
});

describe('the theme readers start in', () => {
  // A source drawn only in light (TransactWorld's logo has black lettering and no other version)
  // reads badly in dark mode; the plan can keep readers in light, as the source does.
  it('reads appearance from the plan and writes it into documentation.json, where the schema accepts it', () => {
    const workspace = mkdtempSync(join(tmpdir(), 'dai-site-appearance-')); mkdirSync(join(workspace, 'plan'));
    writeFileSync(join(workspace, 'plan', 'site.yaml'), 'branding:\n  carry: true\nappearance:\n  default: light\n  strict: true\n');
    const plan = readSitePlan(workspace)!;
    expect(plan.appearance).toEqual({ default: 'light', strict: true });
    const { settings } = documentationSiteSettings({ name: 'Acme', plan });
    expect(settings.appearance).toEqual({ default: 'light', strict: true });
    expect(validateSiteConfig({ name: 'Acme', navigation: { pages: [] }, ...settings })).toEqual([]);
  });

  it('ships the CSS the person chose for the look after the migration stylesheet, and refuses anything but text', () => {
    const workspace = mkdtempSync(join(tmpdir(), 'dai-site-css-')); mkdirSync(join(workspace, 'plan'));
    writeFileSync(join(workspace, 'plan', 'site.yaml'), 'css: |\n  [data-component="Card"] { border-top: 3px solid #ec8720; }\n');
    expect(readSitePlan(workspace)!.css).toContain('border-top: 3px solid #ec8720');
    writeFileSync(join(workspace, 'plan', 'site.yaml'), 'css:\n  - a\n');
    expect(() => readSitePlan(workspace)).toThrow(/css must be a block of CSS text/);
    writeFileSync(join(workspace, 'plan', 'site.yaml'), 'stylesheet: false\ncss: |\n  a { color: red; }\n');
    expect(() => readSitePlan(workspace)).toThrow(/needs stylesheet: true/);
  });

  it('writes the name the plan gives over the one the source states, and refuses a name that is not text', () => {
    // TransactWorld's script writes its name into the home page's title only; every other page has its own
    const workspace = mkdtempSync(join(tmpdir(), 'dai-site-name-')); mkdirSync(join(workspace, 'plan'));
    writeFileSync(join(workspace, 'plan', 'site.yaml'), 'name: Transactworld Documentation\n');
    expect(documentationSiteSettings({ name: 'Documentation', plan: readSitePlan(workspace)! }).settings.name).toBe('Transactworld Documentation');
    writeFileSync(join(workspace, 'plan', 'site.yaml'), 'branding:\n  carry: true\n');
    expect(documentationSiteSettings({ name: 'Acme', plan: readSitePlan(workspace)! }).settings.name).toBe('Acme');
    writeFileSync(join(workspace, 'plan', 'site.yaml'), 'name: 42\n');
    expect(() => readSitePlan(workspace)).toThrow(/name must be the site's name as text/);
  });

  it('refuses a theme the platform does not have', () => {
    const workspace = mkdtempSync(join(tmpdir(), 'dai-site-appearance-')); mkdirSync(join(workspace, 'plan'));
    writeFileSync(join(workspace, 'plan', 'site.yaml'), 'appearance:\n  default: sepia\n');
    expect(() => readSitePlan(workspace)).toThrow(/appearance.default must be system, light or dark/);
  });
});
