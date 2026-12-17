/**
 * The site plan (`plan/site.yaml`): how the migrated site presents itself.
 *
 * Everything the other plans hold is content or structure, and must be the source's. This one is
 * presentation, which may differ and which a person decides: whether the site carries the source's
 * brand colour, logo and favicon; what its top bar links to; which template it uses; whether the
 * migration's own finishing stylesheet ships with it. `plan` proposes it from what the source
 * states about itself, a person reviews it at gate 2 with the other plans, and `nav` writes it into
 * documentation.json through the platform's own settings, checked against the platform's own schema.
 *
 * A logo or favicon is written only as a URL the migration hosts. In exact mode nothing in the
 * output points at the source host, so an image that could not be hosted is left out and said so.
 */
import { existsSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Document, isMap, isScalar } from 'yaml';
import { PLAN_YAML, readEditedYaml } from '../session/edited-files.js';
import type { NavbarLink, SiteBackground, SiteBranding } from '../scrape/site-branding.js';
import { BACKGROUND_DECORATIONS, BACKGROUND_IMAGE_STAND_IN, hexColor } from '../scrape/site-branding.js';
import { ICON_LIBRARIES, type IconLibrary } from '@dai/content-contract';
import { ICON_POLICIES, type IconPolicy } from './icon-suggest.js';

export interface SitePlan {
  /**
   * The site's name in browser tab titles and the link-preview card. Unset, the name the source
   * states about itself is written (og:site_name, or the suffix its page titles share). A site that
   * states its name only on its home page, as a script-built one can, names it here.
   */
  name?: string;
  branding: {
    /** false writes none of the source's brand: the site opens in the platform's default colours under its name as text. */
    carry: boolean;
    colors?: { light?: string; dark?: string };
    logo?: { light?: string; dark?: string };
    favicon?: { light?: string; dark?: string };
  };
  navbar?: { primary?: NavbarLink; links?: NavbarLink[] };
  /** The page background: a colour per scheme and a decoration (gradient, grid or windows). Travels with the brand. */
  background?: Omit<SiteBackground, 'image'>;
  /** The text the search box and search dialog show before the reader types. */
  search?: { placeholder?: string };
  seo?: Record<string, string | boolean>;
  /**
   * The theme readers start in, and with `strict` the only one they get. A source that draws itself
   * only in light (a logo with black lettering and no other version) reads badly in dark.
   */
  appearance?: { default?: 'system' | 'light' | 'dark'; strict?: boolean };
  /**
   * CSS the person adds for the site's look (the source's theme, its gradients), shipped after the
   * migration's own stylesheet. Presentation only: no rule here may change what a page says.
   */
  css?: string;
  /** `classic` (sidebar layout) or `atlas` (denser navigation, content on a card). */
  template?: 'classic' | 'atlas';
  /**
   * Sidebar icons. `suggested` proposes one from an entry's own title wherever the source states
   * none, which is how documentation written on the platform reads; `source` writes only what the
   * source states; `none` writes no icon at all.
   */
  icons?: IconPolicy;
  /**
   * The site's icons.library: which library icons written by name alone are drawn from. Proposed
   * from the source (Font Awesome for Mintlify, GitBook, ReadMe and Fern), so their icon names carry
   * over as written. Unset in a workspace planned before there was a choice, which reads as Lucide.
   */
  iconLibrary?: IconLibrary;
  /** Ship `styles/migration.css`: the few rules that finish what the migration wrote (badges, images without captions, framed images). */
  stylesheet: boolean;
  /** Old addresses redirect to the pages that replace them, through the platform's own `redirects` setting. */
  redirects: boolean;
  /** What the source states that the platform has no setting for. For the reviewer; never written. */
  notCarried?: string[];
}

export const SITE_PLAN_FILE = 'site.yaml';
export const MIGRATION_STYLESHEET = 'styles/migration.css';

const HEADER = `# How the migrated site presents itself. None of this is content: change anything here freely.
# Proposed from what the source states about itself; reviewed at gate 2 with the other plans.
#
#   name             the site's name in browser tab titles and the link-preview card; leave it out for the
#                    name the source's pages state (og:site_name, or the suffix their titles share)
#   branding.carry   false leaves the source's colours, logo and favicon out (the platform's defaults apply).
#                    Decide this for a demo of someone else's documentation.
#   branding.colors  the brand colour per colour scheme, as #rrggbb
#   branding.logo / favicon   source URLs or repository paths; the assets stage hosts them, and nav writes the hosted URL
#   navbar           primary is the call-to-action button; links are the top bar's other links
#   search.placeholder  the text the search box shows before the reader types; leave it out for the platform's "Search"
#   background       color per colour scheme (#rrggbb) and decoration: gradient | grid | windows (leave it out for none)
#   appearance       default: system | light | dark, the theme readers start in; strict: true keeps them in it
#                    (for a source drawn only in light, such as a logo with no version for dark backgrounds)
#   css              CSS for the site's look (the source's theme), shipped after the migration's stylesheet;
#                    it may use the platform's stable dai-* classes and data-component attributes
#   template         classic | atlas
#   iconLibrary      lucide | fontawesome | tabler: where icons written by name alone come from. The source's
#                    library is proposed, so its icon names carry over as written.
#   icons            sidebar icons: suggested | source | none
#                    suggested proposes one from each entry's own title where the source states none,
#                    which is how documentation written on the platform reads. An icon the source
#                    states is always kept as it states it. Set source to carry only those, or none
#                    for a sidebar of plain text. Edit any icon below in documentation.json after nav.
#   stylesheet       ship styles/migration.css with the site (badges, images the source shows without a caption or in a frame)
#   redirects        write the old-address redirects into documentation.json
`;

/**
 * The library a platform draws icons named alone from. Mintlify, GitBook, ReadMe and Fern write
 * Font Awesome names, so a site moved from them keeps those names under Font Awesome.
 */
export function sourceIconLibrary(platform: string): IconLibrary {
  return ['mintlify', 'gitbook', 'readme', 'fern'].includes(platform) ? 'fontawesome' : 'lucide';
}

/** The plan `plan` proposes: the source's own statements, with nothing a person has yet decided. */
export function proposeSitePlan(branding: SiteBranding | undefined, chosen: { template?: 'classic' | 'atlas'; iconLibrary?: IconLibrary } = {}): SitePlan {
  const navbar = branding?.navbar && (branding.navbar.primary || branding.navbar.links?.length) ? branding.navbar : undefined;
  const background = proposedBackground(branding?.background);
  return {
    branding: {
      carry: true,
      ...(branding?.colors ? { colors: branding.colors } : {}),
      ...(branding?.logo?.light || branding?.logo?.dark ? { logo: { ...(branding.logo.light ? { light: branding.logo.light } : {}), ...(branding.logo.dark ? { dark: branding.logo.dark } : {}) } } : {}),
      ...(branding?.favicon ? { favicon: branding.favicon } : {}),
    },
    ...(navbar ? { navbar } : {}),
    ...(background ? { background } : {}),
    ...(branding?.searchPrompt ? { search: { placeholder: branding.searchPrompt } } : {}),
    ...(branding?.seo && Object.keys(branding.seo).length ? { seo: branding.seo } : {}),
    template: chosen.template ?? 'classic',
    iconLibrary: branding?.iconLibrary ?? chosen.iconLibrary ?? 'lucide',
    icons: 'suggested',
    stylesheet: true,
    redirects: true,
    ...(branding?.unsupported?.length ? { notCarried: branding.unsupported } : {}),
  };
}

/** The decoration proposed where the source paints a picture behind its pages and states no decoration. */
const IMAGE_STAND_IN: SiteBackground['decoration'] = 'gradient';

/**
 * The background the plan proposes: the colour and decoration the source states, as it states them.
 * A source that paints a picture behind its pages instead is proposed the gradient, which stands in
 * for that picture (the picture itself is listed as not carried).
 */
function proposedBackground(background: SiteBackground | undefined): SitePlan['background'] {
  if (!background) return undefined;
  const decoration = background.decoration ?? (background.image ? IMAGE_STAND_IN : undefined);
  return background.color || decoration ? { ...(background.color ? { color: background.color } : {}), ...(decoration ? { decoration } : {}) } : undefined;
}

export function sitePlanPath(workspace: string): string {
  return join(workspace, 'plan', SITE_PLAN_FILE);
}

export function writeSitePlan(workspace: string, plan: SitePlan): void {
  const document = new Document(plan, PLAN_YAML);
  // a decoration proposed where the source paints a picture says so beside it, for the person reviewing it
  const background = document.get('background', true);
  const decoration = isMap(background) ? background.items.find((pair) => isScalar(pair.key) && pair.key.value === 'decoration') : undefined;
  if (decoration && isScalar(decoration.key) && plan.notCarried?.some((line) => line.endsWith(BACKGROUND_IMAGE_STAND_IN))) decoration.key.commentBefore = ' stands in for the background image the source paints behind its pages (presentation: change or remove it freely)';
  writeFileSync(sitePlanPath(workspace), `${HEADER}${document.toString()}`, { mode: 0o600 });
}

/** The reviewed plan, or undefined for a workspace planned before there was one (nothing beyond the name is then written). */
export function readSitePlan(workspace: string): SitePlan | undefined {
  const path = sitePlanPath(workspace);
  if (!existsSync(path)) return undefined;
  const parsed = readEditedYaml<Partial<SitePlan> | null>(path);
  if (!parsed || typeof parsed !== 'object') throw new Error(`${path} is not a YAML mapping`);
  if (parsed.template !== undefined && parsed.template !== 'classic' && parsed.template !== 'atlas') throw new Error(`${path}: template must be classic or atlas`);
  if (parsed.icons !== undefined && !ICON_POLICIES.includes(parsed.icons)) throw new Error(`${path}: icons must be ${ICON_POLICIES.join(', ')}`);
  if (parsed.iconLibrary !== undefined && !ICON_LIBRARIES.includes(parsed.iconLibrary)) throw new Error(`${path}: iconLibrary must be ${ICON_LIBRARIES.join(' or ')}`);
  for (const scheme of ['light', 'dark'] as const) {
    const colour = parsed.branding?.colors?.[scheme];
    if (colour !== undefined && !hexColor(colour)) throw new Error(`${path}: branding.colors.${scheme} "${String(colour)}" is not a colour; write it as #rrggbb`);
    const background = parsed.background?.color?.[scheme];
    if (background !== undefined && !hexColor(background)) throw new Error(`${path}: background.color.${scheme} "${String(background)}" is not a colour; write it as #rrggbb`);
  }
  if (parsed.background?.decoration !== undefined && !BACKGROUND_DECORATIONS.includes(parsed.background.decoration)) throw new Error(`${path}: background.decoration must be ${BACKGROUND_DECORATIONS.join(', ')}`);
  if (parsed.appearance?.default !== undefined && !['system', 'light', 'dark'].includes(parsed.appearance.default)) throw new Error(`${path}: appearance.default must be system, light or dark`);
  if (parsed.appearance?.strict !== undefined && typeof parsed.appearance.strict !== 'boolean') throw new Error(`${path}: appearance.strict must be true or false`);
  if (parsed.name !== undefined && (typeof parsed.name !== 'string' || !parsed.name.trim())) throw new Error(`${path}: name must be the site's name as text`);
  if (parsed.search?.placeholder !== undefined && typeof parsed.search.placeholder !== 'string') throw new Error(`${path}: search.placeholder must be the search box's text`);
  if (parsed.css !== undefined && typeof parsed.css !== 'string') throw new Error(`${path}: css must be a block of CSS text`);
  if (parsed.css !== undefined && parsed.stylesheet === false) throw new Error(`${path}: css ships inside styles/migration.css, so it needs stylesheet: true`);
  // A workspace planned before there was an icons setting reads as `source`: a re-run of nav on it
  // must write the same file it wrote before, rather than quietly restyling a reviewed sidebar.
  return { ...parsed, branding: { ...parsed.branding, carry: parsed.branding?.carry !== false }, icons: parsed.icons ?? 'source', stylesheet: parsed.stylesheet !== false, redirects: parsed.redirects !== false } as SitePlan;
}

/**
 * Every image the plan asks the site to show, so the assets stage can host it with the pages' own
 * media: an address a live site serves it at, or a path in the repository a configuration names it by.
 */
export function sitePlanImages(plan: SitePlan | undefined): string[] {
  if (!plan?.branding.carry) return [];
  const usable = (url: unknown): url is string => typeof url === 'string' && !!url.trim() && (/^https?:\/\//i.test(url) || !/^[a-z][a-z0-9+.-]*:/i.test(url));
  return [...new Set([plan.branding.logo?.light, plan.branding.logo?.dark, plan.branding.favicon?.light, plan.branding.favicon?.dark].filter(usable))];
}

export interface SiteSettingsInput {
  name?: unknown;
  plan?: SitePlan;
  /** The hosted URL of a source image, or undefined when the migration does not host it. */
  hosted?: (sourceUrl: string) => string | undefined;
  redirects?: ReadonlyArray<{ source: string; destination: string; statusCode?: number }>;
}

/** SEO keys the platform's schema accepts for site-level statements a source makes about itself. */
const SEO_KEYS = new Set(['twitter:site', 'twitter:creator', 'twitter:card', 'og:locale', 'og:type', 'siteName', 'defaultDescription']);

/**
 * The top-level documentation.json settings for this migration, and what was left out and why. The
 * name always travels: the plan's, or the one the source states. The rest is the reviewed site plan, written under the platform's own keys:
 * `colors.{light,dark}.brand`, `logo-light`/`logo-dark`, `favicon` (one, or `{ light, dark }`), `navbar.actions`,
 * `search.placeholder`, `seo`, `template`, `customCss`, `redirects`.
 */
export function documentationSiteSettings(input: SiteSettingsInput): { settings: Record<string, unknown>; leftOut: string[] } {
  const settings: Record<string, unknown> = {};
  const leftOut: string[] = [];
  if (typeof input.name === 'string' && input.name) settings.name = input.name;
  const plan = input.plan;
  if (!plan) return { settings, leftOut };
  if (plan.name) settings.name = plan.name;
  if (plan.template) settings.template = plan.template;
  if (plan.appearance) settings.appearance = { ...plan.appearance };
  // Said even for Lucide, the default: publishing into a project merges settings, and one already
  // set to another library would otherwise draw every bare name from it.
  if (plan.iconLibrary) settings.icons = { library: plan.iconLibrary };
  if (plan.branding.carry) {
    const light = hexColor(plan.branding.colors?.light); const dark = hexColor(plan.branding.colors?.dark);
    if (light || dark) settings.colors = { ...(light ? { light: { brand: light } } : {}), ...(dark ? { dark: { brand: dark } } : {}) };
    const backgroundLight = hexColor(plan.background?.color?.light); const backgroundDark = hexColor(plan.background?.color?.dark);
    const backgroundColor = backgroundLight || backgroundDark ? { ...(backgroundLight ? { light: backgroundLight } : {}), ...(backgroundDark ? { dark: backgroundDark } : {}) } : undefined;
    if (backgroundColor || plan.background?.decoration) settings.background = { ...(backgroundColor ? { color: backgroundColor } : {}), ...(plan.background?.decoration ? { decoration: plan.background.decoration } : {}) };
    const hostImage = (source: string | undefined, what: string): string | undefined => {
      if (!source) return undefined;
      const url = input.hosted?.(source);
      if (!url) leftOut.push(`${what}: ${source} is not hosted by this migration, so it is not written (run assets with a hosting provider)`);
      return url;
    };
    const image = (key: string, source: string | undefined, what: string): void => {
      const url = hostImage(source, what);
      if (url) settings[key] = url;
    };
    // one logo serves both schemes when the source draws only one
    image('logo-light', plan.branding.logo?.light ?? plan.branding.logo?.dark, 'logo (light)');
    image('logo-dark', plan.branding.logo?.dark ?? plan.branding.logo?.light, 'logo (dark)');
    // a dark favicon travels only beside a light one: the platform's { light, dark } needs both
    const faviconLightSource = plan.branding.favicon?.light ?? plan.branding.favicon?.dark;
    const faviconDarkSource = plan.branding.favicon?.dark !== faviconLightSource ? plan.branding.favicon?.dark : undefined;
    const faviconLight = hostImage(faviconLightSource, 'favicon');
    const faviconDark = faviconLight ? hostImage(faviconDarkSource, 'favicon (dark)') : undefined;
    if (faviconLight) settings.favicon = faviconDark ? { light: faviconLight, dark: faviconDark } : faviconLight;
  }
  const primary = plan.navbar?.primary; const links = plan.navbar?.links?.filter((link) => link.title && link.link) ?? [];
  if (primary?.title && primary.link || links.length) settings.navbar = { actions: { ...(primary?.title && primary.link ? { primary: { title: primary.title, link: primary.link } } : {}), ...(links.length ? { links: links.map(({ title, link }) => ({ title, link })) } : {}) } };
  const searchPlaceholder = plan.search?.placeholder?.trim();
  if (searchPlaceholder) settings.search = { placeholder: searchPlaceholder };
  const seo = Object.fromEntries(Object.entries(plan.seo ?? {}).filter(([key, value]) => SEO_KEYS.has(key) && (typeof value === 'string' ? value.trim() : typeof value === 'boolean')));
  if (Object.keys(seo).length) settings.seo = seo;
  if (plan.stylesheet) settings.customCss = [{ src: MIGRATION_STYLESHEET }];
  if (plan.redirects && input.redirects?.length) {
    // The site's root is `initialRoute`'s to open. A rule whose source is the root would answer every
    // visit to the site with a permanent redirect, which browsers remember, to say what the
    // platform already does.
    const redirects = input.redirects.filter((rule) => rule.source !== rule.destination && rule.source.replace(/\/+$/, '') !== '').map((rule) => ({ source: rule.source, destination: rule.destination, ...(rule.statusCode && rule.statusCode !== 308 ? { statusCode: rule.statusCode } : {}) }));
    if (redirects.length) settings.redirects = redirects;
  }
  return { settings, leftOut };
}

/**
 * The stylesheet that finishes what the migration wrote. Every rule is scoped to a `dai-mig-` hook
 * the migration itself emits, so nothing here restyles the platform or a page written later in the
 * editor; a badge takes the site's brand colour, and a frame its neutral greys per mode.
 */
export const MIGRATION_STYLESHEET_CSS = `/*
 * Finishing rules for content written by the Documentation.AI migrator.
 * Scoped to dai-mig-* hooks the migration emits. Safe to edit or remove.
 */

/* A badge the source drew inline (Mintlify <Badge>, a "Deprecated" pill). */
.dai-mig-badge {
  display: inline-flex;
  align-items: center;
  padding: 0.05em 0.6em;
  margin: 0 0.15em;
  border-radius: 999px;
  font-size: 0.75em;
  font-weight: 600;
  line-height: 1.7;
  letter-spacing: 0.01em;
  white-space: nowrap;
  vertical-align: middle;
  color: var(--brand);
  background: color-mix(in srgb, var(--brand) 12%, transparent);
  border: 1px solid color-mix(in srgb, var(--brand) 25%, transparent);
}

/* The source showed this image without a caption: its alt text is for screen readers, not for print. */
figure.dai-mig-no-caption > figcaption {
  display: none;
}

/* A picture the source drew behind its landing page's heading: decoration, not an illustration. */
figure.dai-mig-decorative {
  margin: 0 !important;
  pointer-events: none;
  user-select: none;
}
figure.dai-mig-decorative [data-rmiz-content] {
  cursor: default;
}

/* A picture the source framed (Mintlify <Frame>): a rounded, bordered box with a faint grid behind
   the picture, fading towards the top. The picture keeps its own size. */
figure.dai-mig-frame {
  position: relative;
  isolation: isolate;
  overflow: hidden;
  padding: 0.5rem;
  border: 1px solid rgb(3 7 18 / 0.1);
  border-radius: 1rem;
}
figure.dai-mig-frame::before {
  content: "";
  position: absolute;
  inset: 0;
  z-index: -1;
  pointer-events: none;
  background-image:
    repeating-linear-gradient(to right, rgb(229 229 229 / 0.2) 0 1px, transparent 1px 32px),
    repeating-linear-gradient(to bottom, rgb(229 229 229 / 0.2) 0 1px, transparent 1px 32px);
  -webkit-mask-image: linear-gradient(0deg, #fff, rgb(255 255 255 / 0.6));
  mask-image: linear-gradient(0deg, #fff, rgb(255 255 255 / 0.6));
}
figure.dai-mig-frame img {
  border-radius: 0.75rem;
}
.dark figure.dai-mig-frame {
  border-color: rgb(255 255 255 / 0.1);
}
.dark figure.dai-mig-frame::before {
  background-image:
    repeating-linear-gradient(to right, rgb(255 255 255 / 0.05) 0 1px, transparent 1px 32px),
    repeating-linear-gradient(to bottom, rgb(255 255 255 / 0.05) 0 1px, transparent 1px 32px);
  -webkit-mask-image: linear-gradient(0deg, rgb(255 255 255 / 0.1), rgb(255 255 255 / 0.5));
  mask-image: linear-gradient(0deg, rgb(255 255 255 / 0.1), rgb(255 255 255 / 0.5));
}
`;
