/**
 * Links between the pages of a migrated site. A source page links other pages by the source site's paths,
 * site-relative (`/docs/setup`) or absolute on the source's own host. A link to a page this migration writes
 * follows that page to its new route. A link to anything else is not the migration's to resolve: by default it
 * is kept as authored, and the URL plan may instead send links to pages the source is known to publish to the
 * source site, when that site stays up. Either way convert lists each one for review. Convert and the source
 * comparisons apply the same mapping, so the output is judged against the source as convert read it.
 */
import type { Tree } from '../nav/tree.js';
import { mapBlocks, type Block, type DocIR } from '../ir/types.js';

export interface SiteLinks {
  /** Source path → the route the migration writes that page at. */
  routes: Record<string, string>;
  /** Source document location/path → the base path its relative links resolve against. */
  sourceBases: Record<string, string>;
  /** Paths the source is known to publish: its page index, llms.txt, and the tree's pages and aliases. */
  sourcePages: string[];
  /** Hostnames the source site answers on; empty for repository and export sources. */
  hosts: string[];
  /** The live source's origin, where `source` sends a link to a page the migration does not write. */
  origin?: string;
  /** Where a repository source is published, from the URL plan: `source` sends links there, and nothing else reads it. */
  sourceSite?: string;
  /**
   * The path every known source page sits under (`/docs` for a site published beside a marketing
   * site). A link on the source host outside it — `/pricing`, `/contact/sales` — is to the other
   * site, not to a page this migration could have written. Absent when nothing is known.
   */
  base?: string;
  /** `keep` leaves a link to a page the migration does not write as authored; `source` points it at the source site. */
  unmigrated: 'keep' | 'source';
  /**
   * Source path → source path the live site redirects it to on its server (source-cache/link-probes.json).
   * A link to such an address follows the redirect to the page it lands on, as a reader's browser did.
   */
  redirects?: Record<string, string>;
}

export interface SiteLinkOutcome {
  target: string;
  /** `route`: a page this migration writes. `kept`: left as authored. `source`: pointed at the source site. */
  kind: 'route' | 'kept' | 'source';
  /** Whether the source is known to publish the linked path. One it is not may never have existed. */
  knownSourcePage: boolean;
}

export type SiteLinkResolver = (url: string, source?: string) => SiteLinkOutcome | undefined;

const LINK_PROPS = new Set(['href', 'to', 'link', 'url']);

function normalisePath(path: string): string {
  let decoded = path;
  try { decoded = decodeURI(path); } catch { /* a malformed escape is kept as written */ }
  decoded = decoded.replace(/\\/g, '/');
  if (!decoded.startsWith('/')) decoded = `/${decoded}`;
  return decoded.replace(/\/+$/, '') || '/';
}

function pathOf(location: string): string {
  try { return /^https?:\/\//i.test(location) ? new URL(location).pathname : location; } catch { return location; }
}

/** Public-path spellings a source repository may use for one page file. */
/**
 * The paths a link may spell this page as. In a repository `foo/index.md` and `foo/readme.md` are
 * both the page at `foo`, so the bare directory is one of its spellings.
 *
 * A crawled site has no filenames: the URL is the route. Mintlify's docs publish an overview at
 * `/docs/migration` and a page about migrating from ReadMe at `/docs/migration/readme`, and
 * stripping the last segment there would claim one page answers to the other's address - which is
 * how two real pages collided on a path neither of them shares.
 */
function pathCandidates(path: string, fromFilenames: boolean): string[] {
  const exact = normalisePath(path);
  const withoutExtension = normalisePath(exact.replace(/\.(?:mdx?|html?)$/i, ''));
  if (!fromFilenames) return [...new Set([exact, withoutExtension])];
  const withoutIndex = normalisePath(withoutExtension.replace(/\/(?:index|readme)$/i, ''));
  return [...new Set([exact, withoutExtension, withoutIndex])];
}

/** The longest directory prefix shared by every path: `/docs` for `/docs`, `/docs/a` and `/docs/b/c`; `/` when they share none. */
function commonBase(paths: readonly string[]): string {
  let prefix: string[] | undefined;
  for (const path of paths) {
    const segments = normalisePath(path).split('/').filter(Boolean);
    if (!prefix) { prefix = segments; continue; }
    let shared = 0;
    while (shared < prefix.length && shared < segments.length && prefix[shared] === segments[shared]) shared++;
    prefix = prefix.slice(0, shared);
    if (!prefix.length) break;
  }
  return `/${(prefix ?? []).join('/')}`;
}

/** Whether a link on the source host names something under the site's own base; `/` confines nothing. */
export function withinSourceBase(pathname: string, base: string | undefined): boolean {
  if (!base || base === '/') return true;
  const path = normalisePath(pathname);
  return path === base || path.startsWith(`${base}/`);
}

/** A path that names a served file rather than a page: a sitemap, `llms.txt`, a page's `.md` export, a PDF. */
export function isSourceResource(pathname: string): boolean {
  return /\.(?:xml|txt|md|mdx|json|ya?ml|pdf|zip|csv|rss|atom)$/i.test(normalisePath(pathname));
}

function sourceKey(location: string): string {
  if (/^https?:\/\//i.test(location)) {
    try { const url = new URL(location); url.hash = ''; url.search = ''; return url.toString(); } catch { /* use the literal value */ }
  }
  return location.replace(/\\/g, '/');
}

function sourceBase(page: Tree['pages'][number]): string | undefined {
  if (/^https?:\/\//i.test(page.source)) {
    try { return new URL(page.source).pathname; } catch { return page.oldPath; }
  }
  // Repository links are relative to the source file, not its eventual public route.
  if (!/^[A-Za-z][A-Za-z0-9+.-]*:/.test(page.source)) return normalisePath(page.source);
  return page.oldPath ? normalisePath(page.oldPath) : undefined;
}

export function siteLinksFor(tree: Tree, options: { unmigrated?: 'keep' | 'source'; sourcePages?: string[]; hosts?: string[]; sourceSite?: string; redirects?: ReadonlyArray<{ from: string; to: string }> } = {}): SiteLinks {
  const routes: Record<string, string> = {};
  const sourceBases: Record<string, string> = {};
  // How directly each address was claimed: a page's own address, its address without the extension,
  // then the folder its index stands for, then the one its readme stands for. `foo/index` and
  // `foo/readme` both shorten to `foo`; in a GitBook repository that is one page, in Mintlify's docs
  // `migration/readme` is a page of its own beside the section's index. The more direct claim wins,
  // whatever order the pages come in; two claims as direct as each other are an error.
  const claims: Record<string, number> = {};
  const addRoute = (path: string, route: string, fromFilenames: boolean): void => {
    const exact = normalisePath(pathOf(path));
    const withoutExtension = normalisePath(exact.replace(/\.(?:mdx?|html?)$/i, ''));
    for (const candidate of pathCandidates(pathOf(path), fromFilenames)) {
      const claim = candidate === exact ? 0 : candidate === withoutExtension ? 1 : /\/index$/i.test(withoutExtension) ? 2 : 3;
      const existing = routes[candidate];
      if (existing !== undefined && existing !== route) {
        if (claim > claims[candidate]) continue;
        if (claim === claims[candidate]) throw new Error(`source path ${candidate} maps to both ${existing} and ${route}`);
      }
      routes[candidate] = route;
      // the same page reaching an address twice keeps its stronger claim to it
      claims[candidate] = existing === route ? Math.min(claim, claims[candidate] ?? claim) : claim;
    }
  };
  for (const page of tree.pages) {
    const base = sourceBase(page);
    if (base) {
      sourceBases[sourceKey(page.source)] = base;
      if (page.oldPath) sourceBases[normalisePath(page.oldPath)] = base;
    }
    if (!page.migrate || !page.newPath || !page.oldPath) continue;
    // A page crawled from a URL has no filename to read an index convention out of.
    const fromFilenames = !/^https?:\/\//i.test(page.source);
    addRoute(page.oldPath, page.newPath, fromFilenames);
    for (const alias of page.aliases ?? []) addRoute(alias, page.newPath, fromFilenames);
    // A repository page is linked by its file as often as by its address (`./create-a-page.mdx`, a
    // Docusaurus or GitBook author's usual link). The file never takes an address another page has.
    if (fromFilenames) for (const candidate of pathCandidates(`/${page.source.replace(/^\/+/, '')}`, true)) routes[candidate] ??= page.newPath;
  }
  const live = tree.pages.find((page) => /^https?:\/\//i.test(page.source))?.source;
  const origin = live ? new URL(live).origin : undefined;
  const listed = [...(options.sourcePages ?? []), ...tree.pages.flatMap((page) => [page.oldPath, ...(page.aliases ?? []), ...(/^https?:\/\//i.test(page.source) ? [] : [`/${page.source.replace(/^\/+/, '')}`])])];
  const sourcePages = [...new Set(listed.filter((path): path is string => !!path).flatMap((path) => pathCandidates(pathOf(path), !live)))];
  const hosts = origin ? [...new Set([new URL(origin).hostname, ...(options.hosts ?? []).map((host) => (/^https?:\/\//i.test(host) ? new URL(host).hostname : host))].map((host) => host.toLowerCase()))] : [];
  // From the tree's own pages, not the sitemap: a site's sitemap lists the marketing pages beside
  // the docs too, which would widen the base to `/` and make every link on the host a docs link.
  const base = live ? commonBase(tree.pages.flatMap((page) => (page.oldPath ? [page.oldPath, ...(page.aliases ?? [])] : []))) : undefined;
  // An origin, never a path: the links sent there are already rooted at the source's own basepath.
  let sourceSite: string | undefined;
  if (options.sourceSite !== undefined) {
    const stated = /^https?:\/\//i.test(options.sourceSite) ? options.sourceSite : `https://${options.sourceSite}`;
    try { sourceSite = new URL(stated).origin; } catch { throw new Error(`plan/urls.yaml sourceSite ${JSON.stringify(options.sourceSite)} is not a site address`); }
  }
  const redirects = options.redirects?.length ? Object.fromEntries(options.redirects.map((redirect) => [normalisePath(pathOf(redirect.from)), normalisePath(pathOf(redirect.to))])) : undefined;
  return { routes, sourceBases, sourcePages, hosts, ...(origin ? { origin } : {}), ...(sourceSite ? { sourceSite } : {}), ...(base !== undefined ? { base } : {}), unmigrated: options.unmigrated ?? 'keep', ...(redirects ? { redirects } : {}) };
}

/** How a link written in a source page resolves in the migrated site; undefined for a link that is not to the source site. */
export function siteLinkResolver(links: SiteLinks): SiteLinkResolver {
  const written = new Set(Object.values(links.routes));
  const known = new Set(links.sourcePages);
  // Look a path up the same way it was stored, or a link to a page whose last segment is `readme`
  // would also try the parent and could resolve to a different page than the one it names.
  const fromFilenames = !links.origin;
  const hosts = new Set(links.hosts.map((host) => host.toLowerCase()));
  const routeFor = (path: string): string | undefined => pathCandidates(path, fromFilenames).map((candidate) => links.routes[candidate]).find((route) => route !== undefined);
  const knownPath = (path: string): boolean => pathCandidates(path, fromFilenames).some((candidate) => known.has(candidate));
  const redirectedRoute = (path: string): string | undefined => {
    let at = path;
    for (let hop = 0; hop < 5 && links.redirects?.[at]; hop++) at = links.redirects[at];
    return at === path ? undefined : routeFor(at);
  };
  const baseFor = (source: string | undefined): string | undefined => {
    if (!source) return undefined;
    const exact = links.sourceBases[sourceKey(source)];
    if (exact) return exact;
    const path = pathOf(source);
    return links.sourceBases[normalisePath(path)] ?? (/^\//.test(path) ? path : undefined);
  };
  return (url, source) => {
    let path: string;
    let suffix: string;
    let absolute = false;
    if (url.startsWith('/') && !url.startsWith('//')) {
      path = url.match(/^[^?#]*/)![0];
      suffix = url.slice(path.length);
    } else if (hosts.size && /^(?:https?:)?\/\//i.test(url)) {
      let parsed: URL;
      try { parsed = new URL(url, links.origin ?? 'https://source.invalid/'); } catch { return undefined; }
      if (!hosts.has(parsed.hostname.toLowerCase())) return undefined;
      path = parsed.pathname;
      suffix = `${parsed.search}${parsed.hash}`;
      absolute = true;
    } else if (!url.startsWith('#') && !url.startsWith('?') && !/^[A-Za-z][A-Za-z0-9+.-]*:/.test(url)) {
      const base = baseFor(source);
      if (!base) return undefined;
      let parsed: URL;
      try { parsed = new URL(url, `https://source.invalid${base.startsWith('/') ? base : `/${base}`}`); } catch { return undefined; }
      path = parsed.pathname;
      suffix = `${parsed.search}${parsed.hash}`;
    } else return undefined;
    const normalised = normalisePath(path);
    // an address the live site redirects on its server is linked to the page it lands on
    const route = routeFor(normalised) ?? redirectedRoute(normalised);
    if (route !== undefined) return { target: `${route === 'index' ? '/' : `/${route}`}${suffix}`, kind: 'route', knownSourcePage: true };
    if (!absolute && written.has(normalised.replace(/^\//, ''))) return { target: `${normalised}${suffix}`, kind: 'route', knownSourcePage: true };
    const knownSourcePage = knownPath(normalised);
    // `source` is the operator's statement that the source site stays up and serves whatever this
    // migration does not write — a linked PDF as much as a page. Left relative, such a link resolves
    // to nothing inside the migrated site; sent to the source it lands exactly where it did before.
    // `knownSourcePage` still travels with the outcome, so a path the source never declared is
    // reported rather than silently blessed.
    // a repository's relative link resolves against a file path, which is no address on the published site
    const site = links.origin ?? (url.startsWith('/') ? links.sourceSite : undefined);
    if (!absolute && links.unmigrated === 'source' && site) return { target: `${site}${normalised}${suffix}`, kind: 'source', knownSourcePage };
    return { target: url, kind: 'kept', knownSourcePage };
  };
}

/** Where a link written in a source page lands in the migrated site. */
export function siteLinkTarget(links: SiteLinks): (url: string, source?: string) => string {
  const resolve = siteLinkResolver(links);
  return (url, source) => resolve(url, source)?.target ?? url;
}

/**
 * The document with every link retargeted: prose, list items, quotes, table cells, captions and a
 * component's link props. `keep` names links that stay exactly as written: the ones a rule wrote by
 * an operator's decision, which point at the source site on purpose.
 */
export function retargetDocLinks(doc: DocIR, resolve: (url: string, source?: string) => string, keep: ReadonlySet<string> = new Set()): DocIR {
  const target = (url: string, source?: string): string => (keep.has(url) ? url : resolve(url, source));
  // A canonical naming another page is a link between pages: it must follow that page to where it
  // was migrated, exactly as a body link does, or it keeps pointing at the site being left.
  const canonical = typeof doc.frontmatter?.canonical === 'string' ? target(doc.frontmatter.canonical, doc.source) : undefined;
  return {
    ...doc,
    ...(canonical ? { frontmatter: { ...doc.frontmatter, canonical } } : {}),
    children: mapBlocks(doc.children, {
      inline: (node) => (node.type === 'link' ? { ...node, url: target(node.url, doc.source) } : node),
      block: (block): Block => (block.type === 'dai' || block.type === 'component'
        ? { ...block, props: Object.fromEntries(Object.entries(block.props).map(([key, value]) => [key, LINK_PROPS.has(key) && typeof value === 'string' ? target(value, doc.source) : value])) }
        : block),
    }),
  };
}
