/**
 * How a source site presents itself: its brand colour, its logo and favicon, the links and the
 * call-to-action in its top bar, what it tells search engines about itself.
 *
 * None of this is documentation content, and none of it is the source *platform's* look. It is the
 * customer's own brand, stated in their own configuration, and a migrated site that drops it opens
 * in somebody else's colours under a text logo. It is read from bytes the capture already holds —
 * the configuration a Mintlify page embeds, the header and head a GitBook page renders — so it
 * costs no request, and it is proposed in `plan/site.yaml` for a person to review, never applied
 * unseen: whether a demo of a third party's documentation should wear their logo is a decision.
 */
import { parseDocument } from 'htmlparser2';
import { findAll, getAttributeValue, textContent } from 'domutils';
import type { Element } from 'domhandler';

export interface SiteBranding {
  /** Where this was read from, so a reviewer knows how far to trust it. */
  evidence: 'mintlify-config' | 'fern-config' | 'gitbook-rendered' | 'rendered-page';
  name?: string;
  description?: string;
  /** The brand colour per colour scheme, as `#rrggbb`. */
  colors?: { light?: string; dark?: string };
  logo?: { light?: string; dark?: string; href?: string };
  favicon?: { light?: string; dark?: string };
  navbar?: { primary?: NavbarLink; links?: NavbarLink[] };
  footer?: SiteFooter;
  /** Site-level SEO statements, in the platform's own keys (`twitter:site`, `og:locale`…). */
  seo?: Record<string, string | boolean>;
  /** What the source states that the platform has no place for; reported, never written. */
  unsupported?: string[];
  /** The library the source draws icons named alone from, when it states one the platform has. */
  iconLibrary?: 'lucide' | 'fontawesome' | 'tabler';
  /** The page background: a colour per scheme, a decoration the platform draws too, and whether the source paints an image there instead. */
  background?: SiteBackground;
}

/** The decorations Mintlify and Documentation.AI both draw at the top of a page, under the same names. */
export const BACKGROUND_DECORATIONS = ['gradient', 'grid', 'windows'] as const;
export type BackgroundDecoration = typeof BACKGROUND_DECORATIONS[number];

/** What the not-carried list says when a decoration stands in for a background image the source states with none, so the site plan can say so beside it. */
export const BACKGROUND_IMAGE_STAND_IN = 'a decoration is proposed in its place';

export interface SiteBackground {
  color?: { light?: string; dark?: string };
  decoration?: BackgroundDecoration;
  /** The picture the source paints behind every page, which the platform has no setting for. */
  image?: string;
}

export interface NavbarLink { title: string; link: string }

/** The site's footer, in the platform's own shape: link columns, social addresses by platform name, and a line of copyright. */
export interface SiteFooter {
  links?: FooterColumn[];
  socials?: Record<string, string>;
  copyright?: string;
}
export interface FooterColumn { header?: string; items: Array<{ label: string; href: string }> }

/** Social platforms a source spells another way than the footer setting does; every other name is the same. */
const SOCIAL_NAMES: Record<string, string> = { twitter: 'x', 'x-twitter': 'x', hackernews: 'hacker-news', 'earth-americas': 'website' };

/** What the not-carried list says of a source's fonts: the platform's setting takes a family from a fixed list, never a font file. */
const FONTS_FROM_A_LIST = 'the platform draws a fixed list of font families; choose the closest under fonts in documentation.json';

/** What the not-carried list says of an announcement: the platform has banners, and keeps them out of documentation.json. */
const BANNER_ELSEWHERE = 'the platform keeps banners outside documentation.json; add it in the dashboard (Banners) or with the MCP create_banner tool';

const HEX6 = /^#[0-9a-f]{6}$/i;

/** `#abc`, `#aabbcc`, `rgb(1 2 3)`, `1 2 3` → `#rrggbb`; anything else is not a colour this can state. */
export function hexColor(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const text = value.trim();
  if (HEX6.test(text)) return text.toLowerCase();
  const short = /^#([0-9a-f])([0-9a-f])([0-9a-f])$/i.exec(text);
  if (short) return `#${short[1]}${short[1]}${short[2]}${short[2]}${short[3]}${short[3]}`.toLowerCase();
  const rgb = /^(?:rgba?\()?\s*(\d{1,3})[\s,]+(\d{1,3})[\s,]+(\d{1,3})/i.exec(text);
  if (rgb && rgb.slice(1, 4).every((part) => Number(part) <= 255)) return `#${rgb.slice(1, 4).map((part) => Number(part).toString(16).padStart(2, '0')).join('')}`;
  return undefined;
}

const text = (node: Record<string, unknown> | undefined, key: string): string | undefined => {
  const value = node?.[key];
  return typeof value === 'string' && value.trim() ? value.trim() : undefined;
};
const record = (value: unknown): Record<string, unknown> | undefined => (value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : undefined);
const compact = <T extends Record<string, unknown>>(value: T): T | undefined => {
  const kept = Object.fromEntries(Object.entries(value).filter((entry) => entry[1] !== undefined && !(Array.isArray(entry[1]) && !entry[1].length)));
  return Object.keys(kept).length ? kept as T : undefined;
};

/** A light/dark pair that a config states either as one URL or as `{ light, dark }`. */
function pair(value: unknown): { light?: string; dark?: string } | undefined {
  if (typeof value === 'string' && value.trim()) return { light: value.trim() };
  const node = record(value);
  if (!node) return undefined;
  return compact({ light: text(node, 'light') ?? text(node, 'default'), dark: text(node, 'dark') });
}

/** Social addresses by the platform's names, from a source's map of name to address. */
function socialLinks(value: unknown): Record<string, string> | undefined {
  const socials: Record<string, string> = {};
  for (const [name, address] of Object.entries(record(value) ?? {})) {
    if (typeof address === 'string' && address.trim()) socials[SOCIAL_NAMES[name] ?? name] ??= address.trim();
  }
  return Object.keys(socials).length ? socials : undefined;
}

/** Link columns as Mintlify states them, which is the platform's own shape: a header over its links. */
function footerColumns(value: unknown): FooterColumn[] {
  return (Array.isArray(value) ? value as unknown[] : []).flatMap((item): FooterColumn[] => {
    const column = record(item);
    const items = (Array.isArray(column?.items) ? column!.items as unknown[] : []).flatMap((entry) => {
      const link = record(entry);
      const label = text(link, 'label'); const href = text(link, 'href');
      return label && href ? [{ label, href }] : [];
    });
    const header = text(column, 'header');
    return items.length ? [{ ...(header ? { header } : {}), items }] : [];
  });
}

/**
 * Branding from a Mintlify `docs.json`, whether read from the repository or from the copy every
 * live page embeds. Mintlify's `colors.primary` is what it draws with in light mode and
 * `colors.light` what it draws with in dark mode (a lighter shade, for a dark background);
 * `colors.dark` is a hover shade with no counterpart.
 */
export function mintlifyBranding(config: Record<string, unknown>): SiteBranding | undefined {
  const colors = record(config.colors);
  const navbar = record(config.navbar);
  const links = (Array.isArray(navbar?.links) ? navbar!.links as unknown[] : []).flatMap((item): NavbarLink[] => {
    const link = record(item);
    const title = text(link, 'label') ?? text(link, 'name'); const href = text(link, 'href') ?? text(link, 'url');
    return title && href ? [{ title, link: href }] : [];
  });
  // Links Mintlify pins above every sidebar (`navigation.global`): shown on every page, as the top bar's links are
  const global = record(record(config.navigation)?.global);
  for (const key of ['anchors', 'tabs'] as const) {
    for (const item of Array.isArray(global?.[key]) ? global![key] as unknown[] : []) {
      const entry = record(item);
      const title = text(entry, 'anchor') ?? text(entry, 'tab') ?? text(entry, 'name'); const href = text(entry, 'href');
      if (title && href && !links.some((link) => link.link === href)) links.push({ title, link: href });
    }
  }
  const primaryNode = record(navbar?.primary) ?? record(config.topbarCtaButton);
  // a `github` primary states only the repository; its label is the platform's, not the site's
  const primary = primaryNode && (text(primaryNode, 'label') ?? text(primaryNode, 'name')) && (text(primaryNode, 'href') ?? text(primaryNode, 'url'))
    ? { title: (text(primaryNode, 'label') ?? text(primaryNode, 'name'))!, link: (text(primaryNode, 'href') ?? text(primaryNode, 'url'))! } : undefined;
  const metatags = record(record(config.seo)?.metatags) ?? record(config.metadata);
  const seo: Record<string, string | boolean> = {};
  for (const key of ['twitter:site', 'twitter:creator', 'twitter:card', 'og:locale', 'og:type'] as const) { const value = text(metatags, key); if (value) seo[key] = value; }
  const logo = pair(config.logo);
  const logoHref = text(record(config.logo), 'href');
  const unsupported: string[] = [];
  const footer = record(config.footer);
  if (config.fonts) unsupported.push(`fonts: ${FONTS_FROM_A_LIST}`);
  if (record(config.banner)) unsupported.push(`banner: ${BANNER_ELSEWHERE}`);
  // Mintlify's background states a colour per scheme and a decoration, which the platform has under
  // the same names; a background image it has no setting for
  const backgroundNode = record(config.background);
  const decoration = BACKGROUND_DECORATIONS.find((name) => name === text(backgroundNode, 'decoration'));
  const backgroundImage = pair(backgroundNode?.image);
  const background = compact({
    color: compact({ light: hexColor(record(backgroundNode?.color)?.light), dark: hexColor(record(backgroundNode?.color)?.dark) }),
    decoration,
    image: backgroundImage?.light ?? backgroundImage?.dark,
  });
  if (background?.image) unsupported.push(`background image (${background.image}): the platform has no background image${decoration ? '' : `; ${BACKGROUND_IMAGE_STAND_IN}`}`);
  // Mintlify draws icons named alone from Font Awesome unless docs.json says otherwise.
  const statedLibrary = text(record(config.icons), 'library');
  const iconLibrary = statedLibrary === 'lucide' || statedLibrary === 'tabler' ? statedLibrary : 'fontawesome';
  const branding = compact({
    name: text(config, 'name'),
    description: text(config, 'description'),
    colors: compact({ light: hexColor(colors?.primary), dark: hexColor(colors?.light) ?? hexColor(colors?.primary) }),
    logo: logo || logoHref ? compact({ ...logo, href: logoHref }) : undefined,
    favicon: pair(config.favicon),
    navbar: compact({ primary, links }),
    footer: compact({ links: footerColumns(footer?.links), socials: socialLinks(footer?.socials) }),
    seo: Object.keys(seo).length ? seo : undefined,
    unsupported,
    background,
  });
  return { evidence: 'mintlify-config', ...(branding ?? {}), iconLibrary };
}

/**
 * Branding from a Fern `docs.yml`: its title, `colors.accent-primary` (one colour, or one per
 * scheme), logo and favicon (paths relative to docs.yml, hosted by the assets stage like any page
 * image), the top bar's `navbar-links`, and the social addresses in `footer-links`.
 */
export function fernBranding(config: Record<string, unknown>): SiteBranding | undefined {
  const colors = record(config.colors);
  const accent = colors?.['accent-primary'] ?? colors?.accentPrimary;
  const accentPair = typeof accent === 'string' ? { light: hexColor(accent), dark: hexColor(accent) } : compact({ light: hexColor(record(accent)?.light), dark: hexColor(record(accent)?.dark) ?? hexColor(record(accent)?.light) });
  const logo = record(config.logo);
  const links = (Array.isArray(config['navbar-links']) ? config['navbar-links'] as unknown[] : []).flatMap((item): NavbarLink[] => {
    const link = record(item);
    if (text(link, 'type') === 'github') {
      const value = link?.value; const href = typeof value === 'string' ? value : text(record(value), 'url');
      return href ? [{ title: 'GitHub', link: href }] : [];
    }
    const title = text(link, 'text'); const href = text(link, 'href') ?? text(link, 'url');
    return title && href ? [{ title, link: href }] : [];
  });
  const unsupported: string[] = [];
  if (config.typography) unsupported.push(`typography: ${FONTS_FROM_A_LIST}`);
  if (typeof config.footer === 'string') unsupported.push(`footer component (${config.footer}): its links are written by hand under footer`);
  if (config.css || config.js) unsupported.push('custom CSS and JavaScript files: carried by hand into documentation.json settings if still wanted');
  if (config['background-image']) unsupported.push('background image: no counterpart');
  if (config.announcement) unsupported.push(`announcement banner: ${BANNER_ELSEWHERE}`);
  const branding = compact({
    name: typeof config.title === 'string' ? config.title.trim() || undefined : undefined,
    colors: accentPair,
    logo: logo ? compact({ light: text(logo, 'light') ?? text(logo, 'dark'), dark: text(logo, 'dark'), href: text(logo, 'href') }) : undefined,
    favicon: typeof config.favicon === 'string' && config.favicon.trim() ? { light: config.favicon.trim() } : undefined,
    navbar: compact({ links: links.length ? links : undefined }),
    footer: compact({ socials: socialLinks(config['footer-links']) }),
    unsupported,
  });
  // Fern draws icons named alone (`rocket`) from Font Awesome, as `fa-solid fa-rocket` writes it
  return { evidence: 'fern-config', ...(branding ?? {}), iconLibrary: 'fontawesome' };
}

const attr = (node: Element, name: string): string => (getAttributeValue(node, name) ?? '').trim();
const absolute = (href: string, base: string): string | undefined => { try { return new URL(href.replace(/&amp;/g, '&'), base).toString(); } catch { return undefined; } };
const classTokens = (node: Element): Set<string> => new Set(attr(node, 'class').split(/\s+/).filter(Boolean));
/** Whose address a link is, by its host: the social platforms the footer draws an icon for. */
const SOCIAL_HOSTS: ReadonlyArray<[string, RegExp]> = [
  ['x', /^(?:x|twitter)\.com$/], ['github', /^github\.com$/], ['linkedin', /^linkedin\.com$/], ['discord', /^discord\.(?:gg|com)$/], ['slack', /(?:^|\.)slack\.com$/],
  ['youtube', /^youtube\.com$/], ['facebook', /^facebook\.com$/], ['instagram', /^instagram\.com$/], ['reddit', /^reddit\.com$/], ['telegram', /^t\.me$/],
  ['medium', /(?:^|\.)medium\.com$/], ['bluesky', /^bsky\.app$/], ['threads', /^threads\.(?:net|com)$/],
];
/** Addresses that post the page a reader is on, on hosts that also hold the site's own profile. */
const SHARE_PATH = /^\/(?:intent|share|sharer|shareArticle|submit|home|sharing)\b/i;

/**
 * The footer a page draws: the last `<footer>` on it. A link to a social platform is that platform's icon;
 * a list under a heading is a column. Anything else in a footer (a newsletter form, a feedback prompt, the
 * previous and next page) is not a setting and is left where it is.
 */
function renderedFooter(footer: Element | undefined, pageUrl: string): SiteFooter | undefined {
  if (!footer) return undefined;
  const words = (node: Element): string => textContent(node).replace(/\s+/g, ' ').trim();
  const linksIn = (node: Element) => findAll((child) => child.name === 'a', node.children).flatMap((anchor) => {
    const href = absolute(attr(anchor, 'href'), pageUrl);
    return href ? [{ label: words(anchor), href }] : [];
  });
  const socials: Record<string, string> = {};
  const platformOf = (href: string): string | undefined => {
    const url = new URL(href);
    return SHARE_PATH.test(url.pathname) ? undefined : SOCIAL_HOSTS.find(([, host]) => host.test(url.hostname.replace(/^www\./, '')))?.[0];
  };
  for (const { href } of linksIn(footer)) { const platform = platformOf(href); if (platform) socials[platform] ??= href; }
  const links = findAll((node) => node.name === 'ul', footer.children).flatMap((list): FooterColumn[] => {
    let above = list.prev;
    while (above && above.type !== 'tag') above = above.prev;
    const header = above && /^(?:h[1-6]|p|strong|span|div)$/.test((above as Element).name) && !findAll((node) => node.name === 'a', (above as Element).children).length ? words(above as Element) : '';
    const items = linksIn(list).filter((link) => link.label && !platformOf(link.href));
    return header && items.length ? [{ header, items }] : [];
  });
  const copyright = /(?:©|\bcopyright\b)[^\n]{0,160}/i.exec(findAll((node) => !node.children.some((child) => child.type === 'tag') && /©|\bcopyright\b/i.test(words(node)), footer.children).map(words)[0] ?? '')?.[0].trim();
  return compact({ links, socials: Object.keys(socials).length ? socials : undefined, copyright });
}

/** Which colour scheme a picture is drawn for, by the utility classes every Tailwind-built theme uses for a light/dark pair. */
const schemeOf = (node: Element): 'light' | 'dark' | undefined => {
  const classes = classTokens(node);
  if (classes.has('dark:hidden')) return 'light';
  if (classes.has('hidden') && (classes.has('dark:block') || classes.has('dark:inline') || classes.has('dark:flex'))) return 'dark';
  return undefined;
};

/**
 * Branding a rendered page states about its site: the favicon its head links (per colour scheme
 * where it says so), the logo its header draws, the theme colour, its Open Graph and Twitter site
 * statements. `primaryVariable` names a CSS custom property holding the brand colour on platforms
 * that publish one (GitBook's `--primary-original`).
 */
export function renderedBranding(html: string, pageUrl: string, options: { evidence?: SiteBranding['evidence']; primaryVariable?: string; headerLinks?: boolean } = {}): SiteBranding | undefined {
  const dom = parseDocument(html);
  const all = (name: string): Element[] => findAll((node) => node.name === name, dom.children);
  const favicon: { light?: string; dark?: string } = {};
  for (const link of all('link')) {
    if (!/(?:^|\s)icon(?:\s|$)/i.test(attr(link, 'rel')) || /apple-touch/i.test(attr(link, 'rel'))) continue;
    const href = absolute(attr(link, 'href'), pageUrl);
    if (!href) continue;
    const scheme = /dark/i.test(attr(link, 'media')) ? 'dark' : 'light';
    favicon[scheme] ??= href;
  }
  const meta = (key: string): string | undefined => {
    const node = all('meta').find((item) => attr(item, 'name').toLowerCase() === key || attr(item, 'property').toLowerCase() === key);
    const value = node ? attr(node, 'content') : '';
    return value || undefined;
  };
  // The logo is the picture the header draws: alone in the header, or called a logo by its alt or class.
  const header = all('header')[0];
  const logo: { light?: string; dark?: string; href?: string } = {};
  if (header) {
    const images = findAll((node) => node.name === 'img', header.children).filter((img) => /logo/i.test(`${attr(img, 'alt')} ${attr(img, 'class')} ${attr(img, 'src')}`));
    for (const img of images) {
      const src = absolute(attr(img, 'src'), pageUrl);
      if (!src) continue;
      logo[schemeOf(img) ?? 'light'] ??= src;
    }
  }
  let brand: string | undefined;
  if (options.primaryVariable) {
    const match = new RegExp(`${options.primaryVariable.replace(/[-]/g, '\\-')}\\s*:\\s*([^;}]+)`).exec(html);
    brand = hexColor(match?.[1]);
  }
  brand ??= hexColor(meta('theme-color'));
  const seo: Record<string, string | boolean> = {};
  for (const key of ['twitter:site', 'twitter:creator', 'og:locale'] as const) { const value = meta(key); if (value) seo[key] = value; }
  // The header's own links out of the documentation: the top bar's links, its last button-like one the call to action.
  let navbar: SiteBranding['navbar'];
  if (header && options.headerLinks) {
    const origin = new URL(pageUrl).origin;
    const links = findAll((node) => node.name === 'a', header.children).flatMap((anchor): Array<NavbarLink & { button: boolean }> => {
      const href = absolute(attr(anchor, 'href'), pageUrl);
      const title = textContent(anchor).replace(/\s+/g, ' ').trim();
      if (!href || !title || href.startsWith(`${origin}/`) && new URL(href).pathname.startsWith(new URL(pageUrl).pathname.split('/').slice(0, 2).join('/'))) return [];
      if (findAll((node) => node.name === 'img', anchor.children).length) return [];
      return [{ title, link: href, button: /\bbutton\b|bg-primary|btn/i.test(attr(anchor, 'class')) }];
    });
    const unique = links.filter((link, index) => links.findIndex((other) => other.link === link.link) === index);
    const primary = [...unique].reverse().find((link) => link.button);
    navbar = compact({
      primary: primary ? { title: primary.title, link: primary.link } : undefined,
      links: unique.filter((link) => link !== primary).map(({ title, link }) => ({ title, link })),
    });
  }
  const branding = compact({
    name: meta('og:site_name'),
    colors: brand ? { light: brand, dark: brand } : undefined,
    logo: compact(logo),
    favicon: compact(favicon),
    navbar,
    footer: renderedFooter(all('footer').at(-1), pageUrl),
    seo: Object.keys(seo).length ? seo : undefined,
  });
  return branding ? { evidence: options.evidence ?? 'rendered-page', ...branding } : undefined;
}

/** Branding for a live site of a given platform, from one of its rendered pages (the home page). */
export function siteBrandingFromPage(platform: string, html: string, pageUrl: string, mintlifyConfig?: Record<string, unknown>): SiteBranding | undefined {
  if (platform === 'mintlify' && mintlifyConfig) {
    const stated = mintlifyBranding(mintlifyConfig);
    // what the config leaves out, the rendered page may still state (a favicon, a social handle)
    const rendered = renderedBranding(html, pageUrl);
    return stated ? { ...rendered, ...stated, seo: { ...rendered?.seo, ...stated.seo }, favicon: stated.favicon ?? rendered?.favicon, evidence: 'mintlify-config' } : rendered;
  }
  if (platform === 'gitbook') return renderedBranding(html, pageUrl, { evidence: 'gitbook-rendered', primaryVariable: '--primary-original', headerLinks: true });
  return renderedBranding(html, pageUrl);
}
