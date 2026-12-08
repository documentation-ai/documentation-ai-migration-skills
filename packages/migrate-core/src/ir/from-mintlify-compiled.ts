/**
 * A live Mintlify page read from the MDX it was built from. Every page Mintlify serves carries its
 * compiled MDX in the manifest (`<template data-mint="manifest">`, at `page.mdx.mdxSource.compiledSource`):
 * the author's components with every prop (a Card's icon and link, a CodeGroup's tab names), which
 * neither of the other copies still states. The rendered HTML draws a card's link as a click handler,
 * and the published .md now flattens Steps into bold lines and a Note into "> [!NOTE]".
 *
 * The module is parsed, never run, and written back as the MDX source it compiles from, so the page
 * is then converted exactly as a Mintlify repository's file is. What Mintlify's build added is undone
 * on the way: a heading's or a component's generated id (one the author chose is kept), Shiki's highlighting, an
 * image's optimised copies, the `mint-` prefix on classes, a site-relative link's missing docs root.
 * A page holding anything else, code that only running the module would give a value, is refused
 * whole, and read from its published Markdown instead, as before (livePageBody).
 */
import { parse } from 'acorn';
import { fromMarkdown } from 'mdast-util-from-markdown';
import { gfmFromMarkdown, gfmToMarkdown } from 'mdast-util-gfm';
import { mdxFromMarkdown, mdxToMarkdown } from 'mdast-util-mdx';
import { toMarkdown } from 'mdast-util-to-markdown';
import { gfm } from 'micromark-extension-gfm';
import { mdxjs } from 'micromark-extension-mdxjs';
import { join } from 'node:path';
import { mintlifyManifest } from '../scrape/discovery.js';
import { decodedAnchorId, mintlifyComponentId, mintlifyFieldId, mintlifyHeadingId } from '../urls/slugger.js';
import { preprocessPlatformMarkdown, themeClassOf } from './from-markdown.js';

export interface MintlifyCompiledPage {
  /** The page body as MDX source, without frontmatter. */
  mdx: string;
  /** What the page's own components did that the MDX written back does not carry. */
  notes: string[];
  /** The address of the OpenAPI file an endpoint page renders from, as its manifest states it. */
  specUrl?: string;
}

/** A compiled page this reader cannot write back as the MDX it came from. */
export class UnreadableCompiledMdxError extends Error {}

interface Node { type: string; [key: string]: any }
type Mdast = { type: string; [key: string]: unknown };
type Scope = ReadonlyMap<string, unknown>;

/** The content a page-declared component was given as `children`, read with the caller's props. */
class ChildrenBinding {
  constructor(readonly nodes: Node[], readonly scope: Scope) {}
}

/** A node with the props it is read with. */
interface Placed { node: Node; scope: Scope }

/**
 * The lines MDX compiles ahead of a component's markup: looking up the components it uses (as
 * `const {ParamField} = _provideComponents() || {}`, or through the element map
 * `const _components = {a: "a", ..._provideComponents()}, {Info} = _components`) and guarding each
 * (`if (!ParamField) _missingMdxReference(…)`).
 */
function isMdxPreamble(statement: Node): boolean {
  const providesComponents = (node: Node | undefined): boolean => node?.type === 'CallExpression' && node.callee.type === 'Identifier' && node.callee.name === '_provideComponents';
  const elementMap = (node: Node | undefined): boolean => node?.type === 'ObjectExpression' && (node.properties as Node[]).every((property) => (property.type === 'SpreadElement' ? providesComponents(property.argument) : property.value?.type === 'Literal' || property.value?.type === 'TemplateLiteral'));
  if (statement.type === 'VariableDeclaration') {
    return (statement.declarations as Node[]).every((declarator) => (declarator.id.type === 'ObjectPattern'
      && (providesComponents(declarator.init) || (declarator.init?.type === 'LogicalExpression' && providesComponents(declarator.init.left)) || (declarator.init?.type === 'Identifier' && declarator.init.name === '_components')))
      || (declarator.id.type === 'Identifier' && declarator.id.name === '_components' && elementMap(declarator.init)));
  }
  const guarded = statement.type === 'IfStatement' ? (statement.consequent.type === 'ExpressionStatement' ? statement.consequent.expression : undefined) : undefined;
  return guarded?.type === 'CallExpression' && guarded.callee.type === 'Identifier' && guarded.callee.name === '_missingMdxReference';
}

interface Element {
  name: string;
  /** An HTML element (`_components.p`, a raw `<br>`); otherwise a component the author wrote, or one the build put there. */
  html: boolean;
  props: Record<string, Node>;
  children: Node[];
}

/** Elements Markdown writes as blocks; everything else inside a block is inline content. */
const BLOCK_TAGS = new Set(['p', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'ul', 'ol', 'li', 'pre', 'blockquote', 'table', 'thead', 'tbody', 'tr', 'hr', 'div', 'section', 'figure', 'iframe', 'video', 'details', 'summary', 'dl', 'dt', 'dd']);
/** Components an author writes inside a sentence. */
const INLINE_COMPONENTS = new Set(['Tooltip', 'Icon', 'Badge', 'Latex', 'Kbd']);
/** Components Mintlify's build draws a Markdown image or an `<iframe>` with: read as the element the author wrote. */
const BUILD_ELEMENTS: Readonly<Record<string, string>> = { OptimizedImage: 'img', OptimizedFrame: 'iframe' };
/** Components whose `id` Mintlify's build generates from their title; the author never wrote one. */
const GENERATED_ID = new Set(['Accordion', 'Tab', 'ResponseField', 'ParamField', 'Update', 'Expandable']);
/** Props Mintlify's build stamps on a component for its own use (a Tab's headings, for the page's contents); the author never wrote one. */
const GENERATED_PROPS = new Set(['data-child-heading-ids']);
/** Methods with no effect beyond their value, which a page-declared component may call on what it was given. */
const PURE_METHODS = new Set(['toLowerCase', 'toUpperCase', 'trim', 'includes']);
/** Components whose id Mintlify's build makes from the field they document (`param-client-id`), not from a title. */
const FIELD_COMPONENTS = new Set(['ParamField', 'ResponseField']);
/** The props a field component names its field in. */
const FIELD_NAME_PROPS = ['query', 'path', 'body', 'header', 'cookie', 'name'];
/** Languages Mintlify's build renames, written back as authors spell them. */
const LANGUAGE_SPELLING: Record<string, string> = { shellscript: 'bash' };

export function mintlifyCompiledPage(html: string, pageUrl: string): MintlifyCompiledPage | undefined {
  const page = mintlifyManifest(html)?.page as { mdx?: { mdxSource?: { compiledSource?: unknown } }; pageMetadata?: { href?: unknown }; openApiReferenceData?: { originalFileLocation?: unknown } } | undefined;
  const source = page?.mdx?.mdxSource?.compiledSource;
  if (typeof source !== 'string') return undefined;
  const metadata = page?.pageMetadata ?? {};
  const root = docsRoot(pageUrl, metadata.href);
  const { blocks, notes } = readCompiledContent(source, root);
  // the spec file an endpoint page renders from, relative to the docs root as llms.txt lists it
  const specFile = page?.openApiReferenceData?.originalFileLocation;
  const mdx = toMarkdown({ type: 'root', children: blocks } as never, { extensions: [mdxToMarkdown(), gfmToMarkdown()], bullet: '-', rule: '-' });
  return {
    mdx,
    notes,
    ...(typeof specFile === 'string' && specFile.trim() ? { specUrl: `${root}/${specFile.trim().replace(/^\/+/, '')}` } : {}),
  };
}

/**
 * Where the page's site-relative links are written from: its address less the path the manifest
 * gives it, so `/add-a-domain` on example.com/docs/add-a-domain is read under example.com/docs.
 */
function docsRoot(pageUrl: string, href: unknown): string {
  const url = new URL(pageUrl);
  const path = url.pathname.replace(/\/$/, '');
  if (typeof href !== 'string') return url.origin;
  const own = href.replace(/\/$/, '');
  const prefix = own === '' ? path : path.endsWith(own) ? path.slice(0, path.length - own.length) : '';
  return `${url.origin}${prefix}`;
}

function readCompiledContent(source: string, root: string): { blocks: Mdast[]; notes: string[] } {
  let program: Node;
  try { program = parse(source, { ecmaVersion: 'latest', sourceType: 'script', allowReturnOutsideFunction: true }) as unknown as Node; }
  catch (error) { throw new UnreadableCompiledMdxError(`the compiled page does not parse: ${(error as Error).message}`); }

  // components the page declares itself (a snippet's `export const YouTube = ({id}) => <iframe … />`)
  const locals = new Map<string, Node>();
  let content: Node | undefined;
  for (const statement of program.body as Node[]) {
    if (statement.type === 'VariableDeclaration') {
      for (const declarator of statement.declarations as Node[]) {
        if (declarator.id.type === 'Identifier' && /^(?:Arrow)?FunctionExpression$/.test(declarator.init?.type ?? '')) locals.set(declarator.id.name, declarator.init);
      }
    }
    if (statement.type === 'FunctionDeclaration' && statement.id?.name === '_createMdxContent') content = statement;
  }
  const returned = (content?.body.body as Node[] | undefined)?.find((statement) => statement.type === 'ReturnStatement')?.argument as Node | undefined;
  if (!returned) throw new UnreadableCompiledMdxError('the compiled page has no content');

  const notes = new Set<string>();
  const unread = (node: Node, what: string): never => { throw new UnreadableCompiledMdxError(`${what}: ${node.type} at ${node.start}, which only running the page gives a value`); };

  /** A literal value, or one read from the props a page-declared component was given. */
  const valueOf = (node: Node, scope: Scope): unknown => {
    switch (node.type) {
      case 'Literal': return node.value;
      case 'TemplateLiteral':
        return node.quasis.map((quasi: Node, index: number) => `${quasi.value.cooked}${index < node.expressions.length ? String(valueOf(node.expressions[index], scope)) : ''}`).join('');
      case 'UnaryExpression':
        if (node.operator === '-' && node.argument.type === 'Literal' && typeof node.argument.value === 'number') return -node.argument.value;
        if (node.operator === '!') return !valueOf(node.argument, scope);
        break;
      case 'Identifier':
        if (scope.has(node.name)) return scope.get(node.name);
        if (node.name === 'undefined') return undefined;
        break;
      case 'ArrayExpression': return node.elements.map((element: Node) => valueOf(element, scope));
      case 'CallExpression': {
        // a pure method of a string or a list the page states (`platform.toLowerCase()`,
        // `[…].includes(platform)`); never a call into the page's own code
        const method = node.callee.type === 'MemberExpression' && !node.callee.computed ? node.callee.property.name : undefined;
        const target = method && PURE_METHODS.has(method) ? valueOf(node.callee.object, scope) : undefined;
        if (typeof target === 'string' && method !== 'includes') return method === 'trim' ? target.trim() : method === 'toUpperCase' ? target.toUpperCase() : target.toLowerCase();
        if ((Array.isArray(target) || typeof target === 'string') && method === 'includes') return target.includes(valueOf(node.arguments[0], scope) as never);
        break;
      }
      case 'ObjectExpression':
        return Object.fromEntries((node.properties as Node[]).map((property) => {
          if (property.type !== 'Property' || property.computed) unread(property, 'a prop');
          return [property.key.name ?? property.key.value, valueOf(property.value, scope)];
        }));
    }
    return unread(node, 'a value');
  };
  const stringOf = (node: Node | undefined, scope: Scope): string | undefined => {
    if (!node) return undefined;
    const value = valueOf(node, scope);
    return value === undefined || value === null ? undefined : String(value);
  };

  const elementOf = (node: Node): Element | undefined => {
    if (node.type !== 'CallExpression' || node.callee.type !== 'Identifier' || !/^_jsxs?$/.test(node.callee.name)) return undefined;
    const [callee, props] = node.arguments as Node[];
    let name: string; let html = false;
    if (callee.type === 'Identifier') name = callee.name;
    else if (callee.type === 'MemberExpression' && callee.object.type === 'Identifier' && callee.object.name === '_components') { name = callee.property.name ?? callee.property.value; html = true; }
    else if (callee.type === 'MemberExpression' && callee.object.type === 'Identifier') name = `${callee.object.name}.${callee.property.name ?? callee.property.value}`;
    else if (callee.type === 'Literal' || callee.type === 'TemplateLiteral') { name = String(valueOf(callee, new Map())); html = true; }
    else return unread(callee, 'an element');
    if (!html && BUILD_ELEMENTS[name]) { name = BUILD_ELEMENTS[name]; html = true; }
    const fields: Record<string, Node> = {};
    let children: Node[] = [];
    for (const property of (props?.type === 'ObjectExpression' ? props.properties : []) as Node[]) {
      if (property.type !== 'Property' || property.computed) unread(property, `a prop of ${name}`);
      const key = property.key.name ?? property.key.value;
      if (key === 'children') children = property.value.type === 'ArrayExpression' ? property.value.elements : [property.value];
      else fields[key] = property.value;
    }
    return { name, html, props: fields, children };
  };

  const isText = (node: Node): boolean => node.type === 'Literal' || node.type === 'TemplateLiteral';
  const isBlock = (element: Element): boolean => (element.html ? BLOCK_TAGS.has(element.name) : !INLINE_COMPONENTS.has(element.name));

  /**
   * Content as it is read: the `children` a page-declared component places in its markup are the
   * caller's, read with the caller's props, so each node travels with the scope it is read in.
   */
  const place = (nodes: Node[], scope: Scope): Placed[] => nodes.flatMap((node) => {
    // a choice a page-declared component makes on a prop it was given (`isRequired ? … : …`) is read
    // for the value given; one on anything only running the page knows refuses the page
    if (node.type === 'ConditionalExpression') return place([valueOf(node.test, scope) ? node.consequent : node.alternate], scope);
    if (node.type === 'LogicalExpression' && node.operator === '&&') return valueOf(node.left, scope) ? place([node.right], scope) : [];
    const bound = node.type === 'Identifier' ? scope.get(node.name) : undefined;
    return bound instanceof ChildrenBinding ? place(bound.nodes, bound.scope) : [{ node, scope }];
  });
  /** The text a node states: a string, or a prop given to a page-declared component (`{type}`); undefined for an element. */
  const textValue = ({ node, scope }: Placed): string | undefined => {
    if (!isText(node) && node.type !== 'Identifier') return undefined;
    const value = valueOf(node, scope);
    return value === undefined || value === null ? '' : String(value);
  };

  /** The text a subtree shows: a code block's highlighted spans, a code span, a twoslash hover's trigger without its popup. */
  const textOf = (nodes: Node[], scope: Scope): string => place(nodes, scope).map((placed) => {
    const text = textValue(placed);
    if (text !== undefined) return text;
    const element = elementOf(placed.node);
    if (!element) return unread(placed.node, 'text');
    if (element.name === 'PopupContent') return '';
    return textOf(element.children, placed.scope);
  }).join('');

  const resolveAddress = (value: string): string => (value.startsWith('/') && !value.startsWith('//') ? `${root}${value}` : value);
  /** Mintlify's build prefixes its own classes (`mint-block dark:mint-hidden`); the author wrote `block dark:hidden`. */
  const authoredClass = (value: string): string => value.split(/\s+/).map((token) => token.replace(/^((?:[\w-]+:)*)mint-/, '$1')).join(' ');

  // Each slug's count so far on the page: Mintlify numbers a repeat `-2`, `-3`, headings and titled
  // components apart
  const headingSlugs = new Map<string, number>();
  const componentSlugs = new Map<string, number>();
  const fieldSlugs = new Map<string, number>();
  /**
   * Whether an id is the one Mintlify's build generates from `base`, its slug, rather than one the author
   * chose. A repeat on the page is numbered from `firstRepeat`: `-2` for a heading or a titled
   * component, `-1` for a field.
   */
  const generatedId = (slugs: Map<string, number>, id: string, base: string, firstRepeat = 2): boolean => {
    const seen = (slugs.get(base) ?? 0) + 1;
    slugs.set(base, seen);
    return id === (seen > 1 ? `${base}-${seen - 2 + firstRepeat}` : base);
  };
  /** Whether a component's id is the one Mintlify's build gives it: its field's (`param-client-id`), or its title's or label's slug. */
  const generatedComponentId = (element: Element, id: string, scope: Scope): boolean => {
    if (FIELD_COMPONENTS.has(element.name)) {
      const field = FIELD_NAME_PROPS.map((prop) => stringOf(element.props[prop], scope)).find((value) => value !== undefined) ?? '';
      return generatedId(fieldSlugs, id, mintlifyFieldId(field), 1);
    }
    const title = plainTitle(element.props.title ?? element.props.label, scope);
    // a title written as markup has no plain text to slug: its id is kept as the page states it
    return title !== null && generatedId(componentSlugs, id, mintlifyComponentId(title ?? ''));
  };
  /** A title prop's plain text; null when it is markup (a `<code>` in a tab's title), which only running the page turns into a string. */
  const plainTitle = (node: Node | undefined, scope: Scope): string | undefined | null => {
    try { return stringOf(node, scope); } catch (error) { if (error instanceof UnreadableCompiledMdxError) return null; throw error; }
  };

  const attributesOf = (element: Element, scope: Scope, leaveOut: ReadonlySet<string> = new Set()): Mdast[] => Object.entries(element.props).flatMap(([name, node]): Mdast[] => {
    // a prop picked by name that the element never set (a themed image without alt) is absent, not an error
    if (!node || leaveOut.has(name) || GENERATED_PROPS.has(name)) return [];
    // The id Mintlify's build gives a component (its title's slug, an Update's label's, a field's own);
    // an id the author chose is kept, as a repository's is
    if (name === 'id' && GENERATED_ID.has(element.name) && generatedComponentId(element, stringOf(node, scope) ?? '', scope)) return [];
    // A prop written as markup (a step titled with bold words) is written as its words: the
    // component takes plain text there. Said once for the run.
    const markup = elementOf(node);
    if (markup) notes.add(`a <${element.name}> ${name} written with formatting is written as its text; the formatting is not carried`);
    let value: unknown = markup ? textOf([node], scope) : valueOf(node, scope);
    if (value === undefined || value === null) return [];
    if (typeof value === 'string' && (name === 'href' || name === 'src')) value = resolveAddress(value);
    if (typeof value === 'string' && (name === 'className' || name === 'class')) value = authoredClass(value);
    if (value === true) return [{ type: 'mdxJsxAttribute', name, value: null }];
    if (typeof value === 'string') return [{ type: 'mdxJsxAttribute', name, value }];
    return [{ type: 'mdxJsxAttribute', name, value: { type: 'mdxJsxAttributeValueExpression', value: JSON.stringify(value) } }];
  });

  /**
   * A component the page declares, expanded with the props it was given; undefined when its body is
   * more than markup of those props. The lines MDX writes before the markup (looking up the
   * components it uses, and guarding that each exists) state nothing and are passed over.
   */
  const expandLocal = (element: Element, scope: Scope): { body: Node; scope: Scope } | undefined => {
    const definition = locals.get(element.name)!;
    const [parameter] = definition.params as Node[];
    const bound = new Map(scope);
    try {
      if (parameter?.type === 'ObjectPattern') {
        for (const property of parameter.properties as Node[]) {
          if (property.type !== 'Property' || property.key.type !== 'Identifier') return undefined;
          const local = property.value.type === 'AssignmentPattern' ? property.value.left.name : property.value.name;
          if (property.key.name === 'children') { bound.set(local, new ChildrenBinding(element.children, scope)); continue; }
          const given = element.props[property.key.name];
          const fallback = property.value.type === 'AssignmentPattern' ? property.value.right : undefined;
          bound.set(local, given ? valueOf(given, scope) : fallback ? valueOf(fallback, scope) : undefined);
        }
      } else if (parameter) return undefined;
      const statements = statementsOf(definition);
      const returnAt = statements.findIndex((statement) => statement.type === 'ReturnStatement');
      if (returnAt < 0 || !statements.slice(0, returnAt).every((statement) => isMdxPreamble(statement) || readStatement(statement, bound))) return undefined;
      const body = statements[returnAt].argument as Node | undefined;
      if (!body || !elementOf(body)) return undefined;
      return { body, scope: bound };
    } catch (error) {
      if (error instanceof UnreadableCompiledMdxError) return undefined;
      throw error;
    }
  };

  /**
   * A statement before a page-declared component's markup that only picks values from the props it was
   * given, read for those props: a variable set to a value, and a `switch` on a prop whose cases set
   * them (a site's container choosing each card's link by platform). Anything else is not read.
   */
  const readStatement = (statement: Node, bound: Map<string, unknown>): boolean => {
    if (statement.type === 'VariableDeclaration') {
      for (const declarator of statement.declarations as Node[]) {
        if (declarator.id.type !== 'Identifier') return false;
        bound.set(declarator.id.name, declarator.init ? valueOf(declarator.init, bound) : undefined);
      }
      return true;
    }
    if (statement.type !== 'SwitchStatement') return false;
    const value = valueOf(statement.discriminant, bound);
    const cases = statement.cases as Node[];
    const from = cases.findIndex((entry) => entry.test && valueOf(entry.test, bound) === value);
    const start = from >= 0 ? from : cases.findIndex((entry) => !entry.test);
    if (start < 0) return true;
    // the cases from the one chosen run on until a break, as a switch does
    for (const entry of cases.slice(start)) {
      for (const step of entry.consequent as Node[]) {
        if (step.type === 'BreakStatement') return true;
        const assignment = step.type === 'ExpressionStatement' ? step.expression : undefined;
        if (assignment?.type !== 'AssignmentExpression' || assignment.operator !== '=' || assignment.left.type !== 'Identifier' || !bound.has(assignment.left.name)) return false;
        bound.set(assignment.left.name, valueOf(assignment.right, bound));
      }
    }
    return true;
  };

  /** A page-declared component's statements; an arrow returning its markup directly is one return. */
  const statementsOf = (definition: Node): Node[] => definition.body.type === 'BlockStatement' ? definition.body.body : [{ type: 'ReturnStatement', argument: definition.body }];

  /** Whether a page-declared component draws nothing: every value it returns is null (it only runs code in the reader's browser). */
  const drawsNothing = (name: string): boolean => {
    const definition = locals.get(name)!;
    const returned = statementsOf(definition).filter((statement) => statement.type === 'ReturnStatement').map((statement) => statement.argument as Node);
    return returned.length > 0 && returned.every((value) => value?.type === 'Literal' && value.value === null);
  };

  /**
   * The platform component a page-declared one renders, when it cannot be expanded but ends by
   * rendering one with the props it was given: a site's own AcmeParamField keeps a reader's language in
   * React state to camelCase a field's name, and renders a ParamField. The author's props are written
   * on that component; what the wrapper did on top is not carried, and is said once for the page.
   */
  const wrappedComponent = (name: string): string | undefined => {
    const definition = locals.get(name)!;
    const statements = statementsOf(definition);
    const returned = [...statements].reverse().find((statement) => statement.type === 'ReturnStatement')?.argument as Node | undefined;
    // only what it renders is read: its props are computed (`body: resolvedBody, ...props`)
    const callee = returned?.type === 'CallExpression' && returned.callee.type === 'Identifier' && /^_jsxs?$/.test(returned.callee.name) ? returned.arguments[0] as Node : undefined;
    // it is given the wrapper's own props (`...props`); a component drawn with props of its own is not the wrapper's
    const passesProps = ((returned?.arguments?.[1]?.properties ?? []) as Node[]).some((property) => property.type === 'SpreadElement');
    const rendered = callee?.type === 'Identifier' && passesProps ? callee.name : undefined;
    if (!rendered || locals.has(rendered) || rendered === '_Fragment') return undefined;
    notes.add(`<${name}> is written as the <${rendered}> it renders, with the props the page gives it; what it does in the browser on top of that is not carried`);
    return rendered;
  };

  /** A page-declared component as what it draws: its body read with its props, or the platform component it renders. */
  const localReading = (element: Element, scope: Scope): { body: Node; scope: Scope } | { element: Element } | { nothing: true } | undefined => {
    if (!locals.has(element.name)) return undefined;
    if (drawsNothing(element.name)) {
      notes.add(`<${element.name}> draws nothing on the page (it only runs code in the reader's browser), so it is left out`);
      return { nothing: true };
    }
    const expanded = expandLocal(element, scope);
    if (expanded) return expanded;
    const wrapped = wrappedComponent(element.name);
    return wrapped ? { element: { ...element, name: wrapped } } : undefined;
  };


  const flow = (nodes: Node[], scope: Scope): Mdast[] => {
    const out: Mdast[] = [];
    let run: Placed[] = [];
    // a run of only blank text between blocks is the layout's line breaks, not a paragraph
    let runShows = false;
    const flush = () => {
      if (runShows) {
        const children = trimPhrasing(phrasingOf(run));
        if (children.length) out.push({ type: 'paragraph', children });
      }
      run = []; runShows = false;
    };
    for (const placed of place(nodes, scope)) {
      const text = textValue(placed);
      const element = text === undefined ? elementOf(placed.node) : undefined;
      if (text === undefined && !element) unread(placed.node, 'content');
      if (element && isBlock(element)) { flush(); out.push(...flowElement(element, placed.scope)); continue; }
      run.push(placed);
      if (text?.trim() !== '') runShows = true;
    }
    flush();
    return out;
  };

  /**
   * A paragraph, split where it holds a platform block (a `<Note>` written on the line after a
   * sentence, with no blank line): the page renders the block on its own, after the sentence, as the
   * browser closes a paragraph at a block. A page's own component stays in the sentence it is in.
   */
  const paragraphsOf = (element: Element, scope: Scope): Mdast[] => {
    const out: Mdast[] = [];
    let run: Placed[] = [];
    const flush = () => { const children = trimPhrasing(phrasingOf(run)); if (children.length) out.push({ type: 'paragraph', children }); run = []; };
    for (const placed of place(element.children, scope)) {
      const block = textValue(placed) === undefined ? elementOf(placed.node) : undefined;
      if (block && !block.html && !locals.has(block.name) && isBlock(block)) { flush(); out.push(...flowElement(block, placed.scope)); }
      else run.push(placed);
    }
    flush();
    return out;
  };

  const phrasingOf = (placed: Placed[]): Mdast[] => placed.flatMap(({ node, scope }) => {
    const text = textValue({ node, scope });
    if (text !== undefined) return text ? [{ type: 'text', value: text }] : [];
    const element = elementOf(node);
    return element ? phrasingElement(element, scope) : unread(node, 'inline content');
  });
  const phrasing = (nodes: Node[], scope: Scope): Mdast[] => phrasingOf(place(nodes, scope));

  const katexSource = (element: Element, scope: Scope): string | undefined => {
    const find = (nodes: Node[]): string | undefined => {
      for (const node of nodes) {
        const child = elementOf(node);
        if (!child) continue;
        if (child.name === 'annotation') return textOf(child.children, scope);
        const found = find(child.children);
        if (found !== undefined) return found;
      }
      return undefined;
    };
    return /\bkatex\b/.test(stringOf(element.props.className, scope) ?? '') ? find(element.children) : undefined;
  };

  /** An image in a sentence: Markdown's, or an `<img>` keeping the class that shows it in one theme only. */
  const inlineImageOf = (element: Element, scope: Scope): Mdast => {
    if (!themeClassOf(authoredClass(stringOf(element.props.className, scope) ?? '')).themeClass) return { type: 'image', url: resolveAddress(stringOf(element.props.src, scope) ?? ''), alt: stringOf(element.props.alt, scope) ?? '' };
    const attributes = attributesOf({ ...element, props: { src: element.props.src, alt: element.props.alt, className: element.props.className } }, scope);
    return { type: 'mdxJsxTextElement', name: 'img', attributes, children: [] };
  };
  /** An image standing as a block of its own: a paragraph holding the Markdown image, or the themed `<img>` as a block. */
  const blockImageOf = (element: Element, scope: Scope): Mdast => {
    const image = inlineImageOf(element, scope);
    return image.type === 'image' ? { type: 'paragraph', children: [image] } : { ...image, type: 'mdxJsxFlowElement' };
  };

  const codeOf = (element: Element, scope: Scope): Mdast => {
    const childElement = (parent: Element | undefined, name: string): Element | undefined => parent?.children.map((node) => elementOf(node)).find((child) => child?.html && child.name === name);
    const pre = element.name === 'pre' ? element : childElement(element, 'pre');
    const code = childElement(pre, 'code');
    const value = textOf(code ? code.children : pre ? pre.children : element.children, scope).replace(/\n$/, '');
    const props = element.name === 'CodeBlock' ? element.props : {};
    const language = stringOf(props.language, scope) ?? stringOf(code?.props.language, scope) ?? /language-(\S+)/.exec(stringOf(code?.props.className, scope) ?? '')?.[1];
    const highlight = stringOf(props.highlight, scope);
    const lines = highlight ? `{${highlight.replace(/[[\]\s]/g, '')}}` : undefined;
    const flag = (name: string) => (stringOf(props[name], scope) === 'true' ? name : undefined);
    const icon = stringOf(props.icon, scope);
    const meta = [stringOf(props.filename, scope) || undefined, lines, flag('lines'), flag('wrap'), flag('expandable'), icon ? `icon="${icon}"` : undefined].filter(Boolean).join(' ');
    return { type: 'code', lang: language ? LANGUAGE_SPELLING[language] ?? language : null, meta: meta || null, value };
  };

  const tableOf = (element: Element, scope: Scope): Mdast => {
    const rows: Element[] = [];
    const collect = (nodes: Node[]) => {
      for (const node of nodes) {
        const child = elementOf(node);
        if (!child) continue;
        if (child.name === 'tr') rows.push(child); else collect(child.children);
      }
    };
    collect(element.children);
    const cellsOf = (row: Element) => row.children.flatMap((node) => { const cell = elementOf(node); return cell && (cell.name === 'th' || cell.name === 'td') ? [cell] : []; });
    const align = rows[0] ? cellsOf(rows[0]).map((cell) => {
      const style = cell.props.style ? valueOf(cell.props.style, scope) as { textAlign?: string } : undefined;
      return style?.textAlign === 'left' || style?.textAlign === 'right' || style?.textAlign === 'center' ? style.textAlign : null;
    }) : [];
    return { type: 'table', align, children: rows.map((row) => ({ type: 'tableRow', children: cellsOf(row).map((cell) => ({ type: 'tableCell', children: trimPhrasing(phrasing(cell.children, scope)) })) })) };
  };

  const listOf = (element: Element, scope: Scope): Mdast => {
    const items = element.children.flatMap((node) => { const item = elementOf(node); return item?.html && item.name === 'li' ? [item] : []; });
    const start = element.name === 'ol' ? Number(stringOf(element.props.start, scope) ?? 1) : null;
    const children = items.map((item) => {
      const [first, ...rest] = item.children;
      const box = first ? elementOf(first) : undefined;
      const checkbox = box?.name === 'input' && stringOf(box.props.type, scope) === 'checkbox';
      const checked = checkbox ? valueOf(box!.props.checked ?? { type: 'Literal', value: false }, scope) === true : null;
      const blocks = flow(checkbox ? rest : item.children, scope);
      // an item holding more than one block (a paragraph and a table, a nested list) is written loose:
      // written tight, a table after the paragraph would read as the paragraph's text
      return { type: 'listItem', spread: blocks.length > 1, checked, children: blocks };
    });
    return { type: 'list', ordered: element.name === 'ol', start, spread: children.some((item) => item.spread), children };
  };

  const flowElement = (element: Element, scope: Scope): Mdast[] => {
    if (!element.html) {
      if (element.name === '_Fragment' || element.name === '_MdxComponentBoundary') return flow(element.children, scope);
      if (element.name === 'Heading') {
        const id = stringOf(element.props.id, scope);
        // An id the author gave the heading is written as the `{/* #custom-id */}` marker a repository's
        // heading states it with. A generated id is left out, compared decoded: the build may state it
        // percent-encoded (`fixes-%2F-build-cleanup`), and the page renders it decoded.
        const custom = id && !generatedId(headingSlugs, decodedAnchorId(id), mintlifyHeadingId(textOf(element.children, scope))) ? [{ type: 'text', value: ' ' }, { type: 'mdxTextExpression', value: `/* #${id} */` }] : [];
        return [{ type: 'heading', depth: Number(stringOf(element.props.level, scope) ?? 2), children: [...trimPhrasing(phrasing(element.children, scope)), ...custom] }];
      }
      if (element.name === 'CodeBlock') return [codeOf(element, scope)];
      // the build draws a ```mermaid fence with its Mermaid component; the fence is what the author wrote
      if (element.name === 'Mermaid' && typeof stringOf(element.props.chart, scope) === 'string') return [{ type: 'code', lang: 'mermaid', meta: null, value: stringOf(element.props.chart, scope)!.replace(/\n$/, '') }];
      if (element.name === 'Table') return [tableOf(element, scope)];
      const local = localReading(element, scope);
      if (local) return 'nothing' in local ? [] : 'body' in local ? flow([local.body], local.scope) : flowElement(local.element, scope);
      // A body Mintlify keeps as the Markdown the author wrote (a Prompt's) is one string across blank
      // lines, which MDX never compiles a body to: it is written back as written, not as escaped text.
      const [only] = element.children;
      const written = element.children.length === 1 && isText(only) ? String(valueOf(only, scope) ?? '') : '';
      const children = written.includes('\n\n') ? [{ type: 'html', value: written.trim() }] : flow(element.children, scope);
      return [{ type: 'mdxJsxFlowElement', name: element.name, attributes: attributesOf(element, scope), children }];
    }
    switch (element.name) {
      case 'p': return paragraphsOf(element, scope);
      case 'h1': case 'h2': case 'h3': case 'h4': case 'h5': case 'h6':
        return [{ type: 'heading', depth: Number(element.name[1]), children: trimPhrasing(phrasing(element.children, scope)) }];
      case 'ul': case 'ol': return [listOf(element, scope)];
      case 'blockquote': return [{ type: 'blockquote', children: flow(element.children, scope) }];
      case 'hr': return [{ type: 'thematicBreak' }];
      case 'pre': return [codeOf(element, scope)];
      case 'table': return [tableOf(element, scope)];
      case 'img': return [blockImageOf(element, scope)];
      case 'iframe': return [{ type: 'mdxJsxFlowElement', name: 'iframe', attributes: attributesOf(element, scope, new Set(['className'])), children: [] }];
      case 'span': {
        const tex = katexSource(element, scope);
        return tex !== undefined ? [{ type: 'paragraph', children: [{ type: 'text', value: `$$${tex}$$` }] }] : flow(element.children, scope);
      }
    }
    return [{ type: 'mdxJsxFlowElement', name: element.name, attributes: attributesOf(element, scope), children: flow(element.children, scope) }];
  };

  const phrasingElement = (element: Element, scope: Scope): Mdast[] => {
    if (!element.html) {
      if (element.name === '_Fragment' || element.name === '_MdxComponentBoundary') return phrasing(element.children, scope);
      const local = localReading(element, scope);
      if (local) return 'nothing' in local ? [] : 'body' in local ? phrasing([local.body], local.scope) : phrasingElement(local.element, scope);
      return [{ type: 'mdxJsxTextElement', name: element.name, attributes: attributesOf(element, scope), children: phrasing(element.children, scope) }];
    }
    switch (element.name) {
      case 'strong': case 'b': return [{ type: 'strong', children: phrasing(element.children, scope) }];
      case 'em': case 'i': return [{ type: 'emphasis', children: phrasing(element.children, scope) }];
      case 'del': case 's': return [{ type: 'delete', children: phrasing(element.children, scope) }];
      case 'code': return [{ type: 'inlineCode', value: textOf(element.children, scope) }];
      case 'br': return [{ type: 'break' }];
      case 'img': return [inlineImageOf(element, scope)];
      case 'a': {
        const title = stringOf(element.props.title, scope);
        return [{ type: 'link', url: resolveAddress(stringOf(element.props.href, scope) ?? ''), title: title ?? null, children: phrasing(element.children, scope) }];
      }
      case 'span': {
        const tex = katexSource(element, scope);
        return tex !== undefined ? [{ type: 'text', value: `$${tex}$` }] : phrasing(element.children, scope);
      }
      case 'p': return phrasing(element.children, scope);
    }
    return [{ type: 'mdxJsxTextElement', name: element.name, attributes: attributesOf(element, scope), children: phrasing(element.children, scope) }];
  };

  const top = elementOf(returned);
  if (!top) return unread(returned, 'the page');
  return { blocks: flowElement(top, new Map()), notes: [...notes] };
}

/** The line breaks MDX keeps between a block's tags are not part of its text. */
function trimPhrasing(children: Mdast[]): Mdast[] {
  const out = [...children];
  const first = out[0]; const last = out[out.length - 1];
  if (first?.type === 'text') out[0] = { ...first, value: String(first.value).replace(/^\s+/, '') };
  if (last?.type === 'text') out[out.length - 1] = { ...out[out.length - 1], value: String(out[out.length - 1].value).replace(/\s+$/, '') };
  return out.filter((child) => child.type !== 'text' || child.value !== '');
}

/**
 * What inventory read a live Mintlify site's pages from: the pages read from their published Markdown
 * instead of their compiled MDX, and what the compiled pages could not carry. The plan's summary
 * (gate 2) names both.
 */
export interface MintlifyCompiledReport {
  pagesReadFromMarkdown: Array<{ page: string; reason: string }>;
  notes: string[];
}

/** Where inventory writes the MintlifyCompiledReport, under the workspace. */
export const MINTLIFY_COMPILED_REPORT = join('report', 'mintlify-compiled-pages.json');

/** What a live page is converted from, and certified against. */
export interface LivePageBody {
  body: string;
  /** Why a Mintlify page's compiled MDX could not stand in for its published Markdown, which it is then read from. */
  refused?: string;
  /** What the page's own components did that the MDX written back does not carry. */
  notes: string[];
}

/** Why MDX the reader wrote back does not parse, as the conversion would read it; undefined when it does. */
function mdxParseError(mdx: string): string | undefined {
  try {
    fromMarkdown(preprocessPlatformMarkdown(mdx, 'mintlify'), { extensions: [gfm(), mdxjs()], mdastExtensions: [gfmFromMarkdown(), mdxFromMarkdown()] });
    return undefined;
  } catch (error) {
    return (error as Error).message;
  }
}

/** The OpenAPI section Mintlify's published Markdown ends an endpoint page with: the platform's rendering of the page's operation. */
const OPERATION_SECTION = /^(## OpenAPI\n+(`{3,})(\S*)[ \t]*)([^\n]*)(\n[\s\S]*?\n\2[ \t]*)$/gm;
/** A section's info string that names the operation and no spec file: `POST /v1/orders`. */
const OPERATION_WITHOUT_SPEC = /^(?:GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS|TRACE)\s+\S+$/i;

/**
 * A published page's Markdown without the trailing "## OpenAPI" section, found by the rule
 * livePageBody reads it by: Mintlify's rendering of the spec, which the output states as the page's operation.
 */
export function withoutOperationSection(publishedBody: string): string {
  const section = [...publishedBody.matchAll(OPERATION_SECTION)].pop();
  return section ? publishedBody.slice(0, section.index) + publishedBody.slice(section.index! + section[0].length) : publishedBody;
}

/**
 * The body a live page is read from. A Mintlify page is read from the MDX it was built from, which
 * its HTML carries, because its published Markdown flattens Steps, cards, code groups and callouts
 * (`> [card] Title`, `> [!NOTE]`). The OpenAPI section that Markdown ends an endpoint page with is not
 * in the compiled page, and is kept after it, so the page's operation is read back as before
 * (mintlifyOperationSection). A page the reader cannot write back, or writes back as MDX that does
 * not parse, and every other platform's, is read from its published Markdown, and the reason is
 * returned for the report.
 */
export function livePageBody(platform: string, publishedBody: string, html: string | undefined, pageUrl: string, capturedSpecs: ReadonlySet<string>): LivePageBody {
  if (platform !== 'mintlify') return { body: publishedBody, notes: [] };
  let compiled: MintlifyCompiledPage | undefined;
  try {
    compiled = html === undefined ? undefined : mintlifyCompiledPage(html, pageUrl);
  } catch (error) {
    if (!(error instanceof UnreadableCompiledMdxError)) throw error;
    return { body: publishedBody, refused: error.message, notes: [] };
  }
  if (!compiled) return { body: publishedBody, refused: 'its frozen HTML carries no compiled page', notes: [] };
  // checked here, not at conversion, so inventory and the source-truth check read the same body
  const unparsed = mdxParseError(compiled.mdx);
  if (unparsed) return { body: publishedBody, refused: `the MDX written back from its compiled page does not parse (${unparsed})`, notes: [] };
  const section = [...publishedBody.matchAll(OPERATION_SECTION)].pop();
  if (!section) return { body: compiled.mdx, notes: compiled.notes };
  // The manifest states the spec file the page renders from, which the site serves and llms.txt
  // lists. Where that file was captured whole and the section names no file (`yaml POST /v1/…`, as
  // Mintlify now writes it) or that same file, the operation names it by address and binds to the
  // capture; otherwise the section is kept as published, and its fragment assembled as before
  const [, head, , , info, rest] = section;
  const stated = info.trim();
  const named = OPERATION_WITHOUT_SPEC.test(stated) ? undefined : stated.split(/\s+/)[0].replace(/^\.?\/+/, '');
  const byAddress = !!compiled.specUrl && capturedSpecs.has(compiled.specUrl) && (named === undefined || compiled.specUrl.endsWith(`/${named}`));
  const operation = byAddress ? `${head}${compiled.specUrl} ${named === undefined ? stated : stated.slice(stated.indexOf(' ') + 1).trim()}${rest}` : section[0];
  return { body: `${compiled.mdx.replace(/\s*$/, '')}\n\n${operation}\n`, notes: compiled.notes };
}
