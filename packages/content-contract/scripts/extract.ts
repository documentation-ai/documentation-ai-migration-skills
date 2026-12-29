/**
 * Initial extraction of the Documentation.AI content contract from the product
 * repositories. This is Phase 0 step 1: it reads current behaviour from three
 * surfaces that disagree and writes `contract.json`, applying the human
 * reconciliation decisions recorded in `decisions.yaml`.
 *
 * After Phase 0 the package is authoritative and the product repos test
 * against it; this script then only exists to detect drift (`--check`).
 *
 * Usage:
 *   tsx packages/content-contract/scripts/extract.ts \
 *     --app /path/documentation-ai-app \
 *     --backend /path/documentation-ai-backend \
 *     --dashboard /path/documentation-ai-dashboard [--check]
 *
 * It also copies the platform's published `documentation.json` JSON Schema beside the contract
 * (`documentation.schema.json`), summarises the navigation grammar and page-entry properties from
 * it, and records the icon sets the renderer's installed packages draw (Lucide, Font Awesome Free
 * and Tabler, with their older names): an icon name no set has renders nothing, silently.
 */
import { parseArgs } from 'node:util';
import { createRequire } from 'node:module';
import { readFileSync, readdirSync, writeFileSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse as parseYaml } from 'yaml';
import { ICON_CONTRACT_VERSION } from '../src/icon-contract/icon-contract.js';

const here = dirname(fileURLToPath(import.meta.url));
const pkgRoot = join(here, '..');

/** A platform repository beside this one, unless an environment variable or a flag says otherwise. */
const siblingRepo = (name: string) => join(here, '..', '..', '..', '..', name);

const { values } = parseArgs({
  options: {
    app: { type: 'string', default: process.env.DAI_APP_REPO ?? siblingRepo('documentation-ai-app') },
    backend: { type: 'string', default: process.env.DAI_BACKEND_REPO ?? siblingRepo('documentation-ai-backend') },
    dashboard: { type: 'string', default: process.env.DAI_DASHBOARD_REPO ?? siblingRepo('documentation-ai-dashboard') },
    check: { type: 'boolean', default: false },
  },
});

interface PropSchema {
  type?: string | string[];
  enum?: unknown[];
  /** A space-separated value, each part of which must be one of these. */
  tokens?: string[];
  default?: unknown;
  description?: string;
  required?: boolean;
}

interface ComponentContract {
  name: string;
  /** Which product surfaces know this name. */
  sources: { renderer: boolean; deploymentValidator: boolean; editorSchema: boolean };
  /** Canonical public MDX name. Names that only exist in the editor map to another public name. */
  publicName: string;
  props: Record<string, PropSchema>;
  /** Child rules from the editor schema, when present. */
  children?: { allowed?: string[]; min?: number };
  /** Reconciliation notes. */
  notes: string[];
}

interface Decisions {
  version: string;
  aliases: Record<string, string>;
  propOverrides: Record<string, Record<string, PropSchema>>;
  valueMaps: Record<string, Record<string, Record<string, string>>>;
  editorOnly: string[];
  notes: Record<string, string>;
}

/** Where the app lists every component a page can use, for the published site and the live preview alike. */
const RENDERER_COMPONENTS_FILE = 'src/components/mdx-components/createMdxComponents.tsx';

function readText(p: string): string {
  return readFileSync(p, 'utf8');
}

/** Renderer: PascalCase keys of the object `createMdxComponents` returns. */
function extractRendererComponents(appRepo: string): string[] {
  const src = readText(join(appRepo, RENDERER_COMPONENTS_FILE));
  const start = src.indexOf('return {', src.indexOf('export function createMdxComponents('));
  const end = src.indexOf('\n  };', start);
  const body = src.slice(start, end);
  const names = new Set<string>();
  for (const line of body.split('\n')) {
    const m = line.match(/^\s*([A-Za-z][A-Za-z0-9]*)\s*(?::|,|$)/);
    if (m && /^[A-Z]/.test(m[1])) names.add(m[1]);
  }
  // The list moved once, and every component was then recorded as one the renderer does not know.
  if (!names.size) throw new Error(`${RENDERER_COMPONENTS_FILE} lists no component: the renderer's component list has moved, so point this script at its new place`);
  return [...names].sort();
}

/** Deployment validator: entries of ALLOWED_CUSTOM_COMPONENTS. */
function extractValidatorAllowlist(backendRepo: string): string[] {
  const src = readText(join(backendRepo, 'src/trigger/services/deployment/mdxValidation.service.ts'));
  const start = src.indexOf('ALLOWED_CUSTOM_COMPONENTS = new Set([');
  const end = src.indexOf(']);', start);
  const body = src.slice(start, end);
  return [...body.matchAll(/'([A-Za-z0-9]+)'/g)].map((m) => m[1]).sort();
}

/** Editor: UCC JSON schemas; title = component name, properties = props. */
function extractEditorSchemas(dashboardRepo: string): Record<string, { props: Record<string, PropSchema>; children?: { allowed?: string[]; min?: number } }> {
  const dir = join(dashboardRepo, 'src/components/ucc');
  const out: Record<string, { props: Record<string, PropSchema>; children?: { allowed?: string[]; min?: number } }> = {};
  for (const f of readdirSync(dir).filter((f) => f.endsWith('.json'))) {
    const schema = JSON.parse(readText(join(dir, f)));
    const name: string = schema.title;
    const props: Record<string, PropSchema> = {};
    const required = new Set<string>(schema.required ?? []);
    for (const [k, v] of Object.entries<any>(schema.properties ?? {})) {
      if (k === 'type' || k === 'uid' || k === 'children') continue;
      props[k] = {
        type: v.type,
        enum: v.enum,
        default: v.default,
        description: v.description,
        required: required.has(k),
      };
    }
    let children: { allowed?: string[]; min?: number } | undefined;
    const ch = schema.properties?.children;
    if (ch) {
      const refs: string[] = [];
      const items = ch.items;
      if (items?.$ref?.endsWith('.json')) refs.push(items.$ref.replace('.json', ''));
      const block = schema.$defs?.block?.oneOf ?? [];
      for (const b of block) if (b.$ref?.endsWith('.json')) refs.push(b.$ref.replace('.json', ''));
      children = { allowed: refs.length ? refs : undefined, min: ch.minItems };
    }
    out[name] = { props, children };
  }
  return out;
}

function main() {
  const decisions = parseYaml(readText(join(pkgRoot, 'decisions.yaml'))) as Decisions;
  const renderer = new Set(extractRendererComponents(values.app!));
  const validator = new Set(extractValidatorAllowlist(values.backend!));
  const editor = extractEditorSchemas(values.dashboard!);

  const allNames = new Set<string>([...renderer, ...validator, ...Object.keys(editor)]);
  const components: ComponentContract[] = [];

  for (const name of [...allNames].sort()) {
    const inRenderer = renderer.has(name);
    const inValidator = validator.has(name);
    const inEditor = name in editor;
    const publicName = decisions.aliases[name] ?? name;
    const notes: string[] = [];
    if (decisions.editorOnly.includes(name)) notes.push('editor-only node; never emitted by the migrator');
    if (publicName !== name) notes.push(`alias of ${publicName} (decision)`);
    if (inRenderer && !inValidator) notes.push('renderer knows it but the deployment validator would reject it');
    if (inValidator && !inRenderer) notes.push('validator allows it but the renderer has no component');
    if (decisions.notes[name]) notes.push(decisions.notes[name]);

    const props: Record<string, PropSchema> = { ...(editor[name]?.props ?? {}) };
    for (const [k, v] of Object.entries(decisions.propOverrides[name] ?? {})) props[k] = { ...(props[k] ?? {}), ...v };

    components.push({
      name,
      publicName,
      sources: { renderer: inRenderer, deploymentValidator: inValidator, editorSchema: inEditor },
      props,
      children: editor[name]?.children,
      notes,
    });
  }

  /** Emittable = public names the deployment validator accepts (after aliasing). */
  const emittable = [...new Set(components.map((c) => c.publicName))]
    .filter((n) => validator.has(n) || ['h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'table', 'pre', 'blockquote', 'a'].includes(n))
    .sort();

  const siteConfig = siteConfigFrom(join(values.dashboard!, 'public', 'documentation.json'));
  const icons = iconSetsFrom(values.app!);

  const contract = {
    contractVersion: decisions.version,
    generatedAt: new Date().toISOString(),
    inputs: {
      renderer: `documentation-ai-app/${RENDERER_COMPONENTS_FILE}`,
      deploymentValidator: 'documentation-ai-backend/src/trigger/services/deployment/mdxValidation.service.ts',
      editorSchemas: 'documentation-ai-dashboard/src/components/ucc/*.json',
      siteConfigSchema: 'documentation-ai-dashboard/public/documentation.json',
      icons: 'documentation-ai-app/node_modules/{lucide-react/dist/esm/icons/*.js,@fortawesome/free-{solid,regular,brands}-svg-icons,@tabler/icons-react}',
    },
    emittable,
    components,
    valueMaps: decisions.valueMaps,
    frontmatter: {
      required: ['title'],
      optional: ['description', 'metaTitle', 'metaDescription', 'ogImage', 'canonical', 'jsonLd', 'noindex'],
    },
    navigation: {
      rootKeys: siteConfig.rootKeys,
      childKeys: siteConfig.childKeys,
      pageProps: siteConfig.pageProps,
      containerProps: siteConfig.containerProps,
      httpMethods: siteConfig.httpMethods,
      rule: 'exactly one child collection per container, nested in schema order products > versions > languages > tabs > dropdowns > groups > pages; pages are objects { title, path | href } or nested groups, never bare strings (schema: app.documentation.ai/documentation.json)',
    },
    siteConfig: { schema: 'documentation.schema.json', topLevelKeys: siteConfig.topLevelKeys, required: siteConfig.required },
    icons,
    redirects: {
      supported: { exact: true, namedParam: true, wildcard: true, partialWildcard: true },
      defaultStatus: 308,
      caseSensitive: true,
      oneWildcardPerSource: true,
      processingOrder: ['exact', 'partialWildcard', 'parameterOrWildcard'],
    },
    anchors: { customIds: false, slugger: 'rehype-slug (github-slugger), dashes collapsed' },
    images: { relativeSourcesResolve: false, note: 'loader accepts relative paths but deployment uploads no repo assets; use ingested absolute URLs' },
    snippets: { mdx: true, jsx: { allowed: true, executable: true, migratorEmits: false } },
  };

  const outPath = join(pkgRoot, 'contract.json');
  const schemaPath = join(pkgRoot, 'documentation.schema.json');
  const next = JSON.stringify(contract, null, 2) + '\n';
  if (values.check) {
    if (!existsSync(outPath)) throw new Error('contract.json missing');
    const prev = JSON.parse(readText(outPath));
    const strip = (c: any) => JSON.stringify({ ...c, generatedAt: undefined });
    const schemaDrift = !existsSync(schemaPath) || readText(schemaPath) !== siteConfig.schemaText;
    if (strip(prev) !== strip(contract) || schemaDrift) {
      console.error('Contract drift detected between product repos and contract.json');
      process.exit(1);
    }
    console.log('contract in sync');
    return;
  }
  writeFileSync(outPath, next);
  writeFileSync(schemaPath, siteConfig.schemaText);
  console.log(`wrote ${outPath}: ${components.length} components, ${emittable.length} emittable, ${Object.values(icons.sets).map((set) => set.names.length).join('/')} icon names (lucide/solid/regular/brands/tabler/tabler-filled), ${siteConfig.topLevelKeys.length} site settings`);
}

/**
 * The navigation grammar and the site settings, read from the platform's own JSON Schema rather
 * than written by hand: which child collection each container may hold, which properties a page
 * entry and a container accept, and the HTTP methods a page entry may state.
 */
function siteConfigFrom(schemaFile: string): {
  schemaText: string; topLevelKeys: string[]; required: string[]; rootKeys: string[];
  childKeys: Record<string, string[]>; pageProps: string[]; containerProps: Record<string, string[]>; httpMethods: string[];
} {
  const schemaText = readText(schemaFile);
  const schema = JSON.parse(schemaText) as { properties: Record<string, unknown>; required?: string[]; $defs: Record<string, any> };
  const defs = schema.$defs;
  const COLLECTIONS = ['products', 'versions', 'languages', 'tabs', 'dropdowns', 'menus', 'groups', 'pages'];
  const variants = (def: any): any[] => def?.oneOf ?? def?.allOf?.flatMap((part: any) => part.oneOf ?? []) ?? [def];
  const childKeys: Record<string, string[]> = {};
  const containerProps: Record<string, string[]> = {};
  for (const kind of ['product', 'version', 'language', 'tab', 'dropdown', 'menu', 'group']) {
    const branches = variants(defs[kind]);
    const props = new Set<string>();
    const children = new Set<string>();
    for (const branch of branches) for (const key of Object.keys(branch.properties ?? {})) (COLLECTIONS.includes(key) ? children : props).add(key);
    // `dropdown` states its shared properties on a base definition
    for (const key of Object.keys(defs[`${kind}Base`]?.properties ?? {})) props.add(key);
    childKeys[kind] = COLLECTIONS.filter((key) => children.has(key));
    containerProps[kind] = [...props].filter((key) => key !== kind).sort();
  }
  const rootKeys = COLLECTIONS.filter((key) => variants(defs.navigation).some((branch) => key in (branch.properties ?? {})));
  return {
    schemaText,
    topLevelKeys: Object.keys(schema.properties),
    required: schema.required ?? [],
    rootKeys,
    childKeys,
    pageProps: Object.keys(defs.page.properties ?? {}),
    containerProps,
    httpMethods: defs.httpMethod.enum as string[],
  };
}

interface IconSetRecord {
  package: string;
  version: string;
  names: string[];
  aliases?: Record<string, string>;
}

/**
 * The icon sets the renderer draws, read from the app's installed packages: every Lucide name
 * lucide-react exports a file for (aliases included), each Font Awesome Free style's names with
 * the older names it still answers to, and Tabler's outline and filled sets.
 */
function iconSetsFrom(appDir: string): { contract: string; sets: Record<string, IconSetRecord> } {
  const lucideDir = join(appDir, 'node_modules', 'lucide-react');
  const iconsDir = join(lucideDir, 'dist', 'esm', 'icons');
  if (!existsSync(iconsDir)) {
    // The app's dependencies are not installed here: keep what the last extraction recorded.
    const previous = existsSync(join(pkgRoot, 'contract.json')) ? JSON.parse(readText(join(pkgRoot, 'contract.json'))).icons : undefined;
    if (previous?.sets) return previous;
    throw new Error(`${iconsDir} is missing: run npm install in the app repository so the drawable icon names can be read`);
  }
  const versionOf = (pkg: string) => JSON.parse(readText(join(appDir, 'node_modules', pkg, 'package.json'))).version as string;
  const appRequire = createRequire(join(appDir, 'package.json'));
  const fontAwesome = (pkg: string, pack: string): IconSetRecord => {
    const definitions = Object.values(appRequire(pkg)[pack] as Record<string, { iconName: string; icon: [number, number, Array<string | number>] }>);
    const names = [...new Set(definitions.map((definition) => definition.iconName))].sort();
    const canonical = new Set(names);
    const aliases: Record<string, string> = {};
    for (const { iconName, icon } of definitions) {
      for (const alias of icon[2]) if (typeof alias === 'string' && !canonical.has(alias)) aliases[alias] ??= iconName;
    }
    return { package: pkg, version: versionOf(pkg), names, aliases: Object.fromEntries(Object.entries(aliases).sort(([a], [b]) => a.localeCompare(b))) };
  };
  /**
   * Read as the renderer reads them: each @tabler/icons-react component's class names the icon and
   * its fill says outline or filled. A filled icon's name drops its `-filled`, kept as an alias, and
   * a renamed icon's other exports (`Icon12Hours` for `hours-12`) become kebab-case aliases.
   */
  const tabler = (): Record<'tabler' | 'tabler-filled', IconSetRecord> => {
    const pkg = '@tabler/icons-react';
    type Component = { displayName?: string; render?: (props: object, ref: null) => { props: { className?: string; fill?: string } } };
    const exportsOf = new Map<Component, string[]>();
    for (const [exportName, component] of Object.entries(appRequire(pkg) as Record<string, Component>)) {
      if (typeof component?.render !== 'function' || !component.displayName) continue;
      exportsOf.set(component, [...(exportsOf.get(component) ?? []), exportName]);
    }
    const built = { tabler: { names: new Set<string>(), aliases: {} as Record<string, string> }, 'tabler-filled': { names: new Set<string>(), aliases: {} as Record<string, string> } };
    const kebab = (exportName: string) => exportName.slice('Icon'.length).replace(/([a-z])([0-9])/g, '$1-$2').replace(/([a-z0-9])([A-Z])/g, '$1-$2').toLowerCase();
    for (const [component, exportNames] of exportsOf) {
      const { className = '', fill } = component.render!({}, null).props;
      const tablerName = className.split(' ').filter((c) => c.startsWith('tabler-icon-')).pop()?.slice('tabler-icon-'.length);
      if (!tablerName) continue;
      const set = fill === 'none' ? 'tabler' : 'tabler-filled';
      const canonical = set === 'tabler-filled' ? tablerName.replace(/-filled$/, '') : tablerName;
      built[set].names.add(canonical);
      const spellings = [tablerName, ...(exportNames.length > 1 ? exportNames.map(kebab) : [])];
      for (const spelling of spellings.flatMap((s) => (set === 'tabler-filled' ? [s, s.replace(/-filled$/, '')] : [s]))) {
        if (spelling !== canonical) built[set].aliases[spelling] ??= canonical;
      }
    }
    const record = ({ names, aliases }: { names: Set<string>; aliases: Record<string, string> }): IconSetRecord => ({
      package: pkg,
      version: versionOf(pkg),
      names: [...names].sort(),
      aliases: Object.fromEntries(Object.entries(aliases).filter(([alias]) => !names.has(alias)).sort(([a], [b]) => a.localeCompare(b))),
    });
    return { tabler: record(built.tabler), 'tabler-filled': record(built['tabler-filled']) };
  };
  return {
    contract: ICON_CONTRACT_VERSION,
    sets: {
      lucide: {
        package: 'lucide-react',
        version: versionOf('lucide-react'),
        names: readdirSync(iconsDir).filter((file) => file.endsWith('.js') && file !== 'index.js').map((file) => file.slice(0, -3)).sort(),
      },
      'fa-solid': fontAwesome('@fortawesome/free-solid-svg-icons', 'fas'),
      'fa-regular': fontAwesome('@fortawesome/free-regular-svg-icons', 'far'),
      'fa-brands': fontAwesome('@fortawesome/free-brands-svg-icons', 'fab'),
      ...tabler(),
    },
  };
}

main();
