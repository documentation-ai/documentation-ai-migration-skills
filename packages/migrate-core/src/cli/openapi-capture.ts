/**
 * The API specifications a source declares, captured whole before anything is converted.
 *
 * A reference section is content: the specs it renders are as much the customer's material as the
 * prose around them. They are captured as a graph with their references intact rather than
 * flattened, and pinned, so conversion cannot quietly rewrite an endpoint.
 *
 * Nothing here reads the command line or prints: the command supplies what the operator asked for
 * and reports what came back, so the capture can be run and tested on its own.
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { frozenRootPath } from '../evidence/manifest.js';
import { captureSpecGraph, type SpecManifest } from '../openapi/graph.js';
import { readmeCatalogSpecs } from '../openapi/readme.js';
import { Fetcher } from '../scrape/fetcher.js';
import { fileHash, type Session } from '../session/workspace.js';
import type { Tree } from '../nav/tree.js';
import { readJson, writeJson } from './io.js';
import { readPlatformMeta } from './platform-meta.js';

/** Captures full spec graphs before conversion; private catalogs need an explicitly supplied export. */
export interface OpenapiCaptureInput {
  workspace: string;
  session: Session;
  tree: Tree;
  /** Specs the operator supplied, for a catalog that is not public. */
  supplied: string[];
  concurrency: number;
  fetcher: Fetcher;
}

export interface OpenapiCapture {
  /** Hash of the pinned manifest, or undefined when the source declares no specs. */
  hash?: string;
  documents: number;
  operations: number;
  /** Schemas that contain themselves, cut where they repeat in the published copy. */
  recursiveSchemas: string[];
  /** Specs the site's llms.txt lists that this capture could not take, and why. */
  notCaptured: SpecNotCaptured[];
}

/** A spec an llms.txt lists that was not captured: its endpoint pages keep the cut of it their published Markdown carries. */
export interface SpecNotCaptured { url: string; issue: string }

/** How acquire and the plan's summary name a spec that was not captured. */
export function describeSpecNotCaptured({ url, issue }: SpecNotCaptured): string {
  return `OpenAPI spec ${url} listed in llms.txt was not captured (${issue}); each endpoint page built from it keeps the cut of the spec its published Markdown carries (its one operation and the schemas that operation uses), so the migrated spec holds only the operations those pages document`;
}

/** Where the specs an llms.txt lists but the capture could not take are recorded, under the workspace. */
export const SPECS_NOT_CAPTURED = join('report', 'openapi-specs-not-captured.json');

/** OpenAPI documents a live site's own llms.txt lists (Mintlify's "## OpenAPI Specs"), as discover recorded them. */
export function llmsIndexSpecs(workspace: string): string[] {
  const path = join(workspace, 'inventory', 'llms.json');
  return existsSync(path) ? (readJson<{ specs?: Array<{ url: string }> } | null>(path)?.specs ?? []).map((spec) => spec.url) : [];
}

/**
 * The specs llms.txt lists, captured into `manifest` (or into a capture of their own when there is
 * none), each with the documents it references. A spec that is not served, does not parse, or is not
 * OpenAPI 3.0 or 3.1 (a Swagger 2 or AsyncAPI file the site also lists) is recorded in the report,
 * never the end of the capture. Each is fetched and parsed once, by the capture itself; documents
 * already in `manifest` are kept as they are.
 */
async function withIndexedSpecs(workspace: string, manifest: SpecManifest | undefined, specs: string[], concurrency: number, fetcher: Fetcher): Promise<{ manifest?: SpecManifest; notCaptured: SpecNotCaptured[] }> {
  const notCaptured: SpecNotCaptured[] = [];
  let merged = manifest;
  for (const url of specs) {
    let added: SpecManifest;
    try {
      added = await captureSpecGraph({ workspace, roots: [url], concurrency, fetch: async (target) => {
        if (!/^https?:\/\//i.test(target)) throw new Error(`unsupported OpenAPI source protocol: ${target}`);
        return fetcher.get(target);
      } });
    } catch (error) { notCaptured.push({ url, issue: (error as Error).message }); continue; }
    const known = new Set(merged?.documents.map((document) => document.source));
    merged = merged ? {
      version: 1,
      roots: [...merged.roots, ...added.roots],
      documents: [...merged.documents, ...added.documents.filter((document) => !known.has(document.source))],
      operations: [...merged.operations, ...added.operations],
    } : added;
  }
  // written on every capture that read the index, so a spec that answers on a later acquire leaves the report
  if (specs.length) writeJson(join(workspace, SPECS_NOT_CAPTURED), notCaptured);
  return { manifest: merged, notCaptured };
}

const recursiveSchemas = (manifest: SpecManifest): string[] => [...new Set(manifest.documents.flatMap((document) => document.recursiveSchemas ?? []))];

export async function captureOpenapi({ workspace, session, tree, supplied: suppliedSpecs, concurrency, fetcher }: OpenapiCaptureInput): Promise<OpenapiCapture> {
  const path = join(workspace, 'inventory', 'openapi.json');
  if (session.hashes.openapi) {
    if (!existsSync(path) || fileHash(path) !== session.hashes.openapi) throw new Error('OpenAPI manifest changed after acquisition');
    const pinned = readJson<SpecManifest>(path);
    // the specs llms.txt lists that the pin does not hold; one an earlier acquire could not take is tried again
    const captured = new Set(pinned.documents.map((document) => document.source));
    const indexedPending = llmsIndexSpecs(workspace).filter((url) => !captured.has(url));
    if (!indexedPending.length) return { hash: session.hashes.openapi, documents: pinned.documents.length, operations: pinned.operations.length, recursiveSchemas: recursiveSchemas(pinned), notCaptured: [] };
    // the pin gains only the new specs: the documents it holds are never fetched again
    const extended = await withIndexedSpecs(workspace, pinned, indexedPending, concurrency, fetcher);
    if (extended.manifest !== pinned) writeJson(path, extended.manifest);
    const manifest = extended.manifest!;
    return { hash: fileHash(path), documents: manifest.documents.length, operations: manifest.operations.length, recursiveSchemas: recursiveSchemas(manifest), notCaptured: extended.notCaptured };
  }
  const meta = readPlatformMeta(workspace);
  const supplied = suppliedSpecs.map((source) => /^https?:\/\//i.test(source) ? source : pathToFileURL(resolve(source)).toString());
  const frozenRoot = frozenRootPath(workspace);
  // Mintlify writes repository paths as "/api-reference/openapi.json"; they are relative to the repository, never the filesystem root
  const native = (meta.openapi ?? []).map((entry) => {
    if (/^https?:\/\//i.test(entry.spec)) return entry.spec;
    const file = resolve(frozenRoot, entry.spec.replace(/^\/+/, ''));
    if (!file.startsWith(frozenRoot + '/')) throw new Error(`openapi spec ${entry.spec} for group ${entry.groupPath.join(' / ')} points outside the source repository`);
    return pathToFileURL(file).toString();
  });
  let catalog: string[] = [];
  if (tree.platform === 'readme' && session.source.kind === 'url' && !supplied.length) {
    const catalogUrl = new URL('/.well-known/api-catalog', session.source.location).toString();
    const response = await fetcher.get(catalogUrl);
    if (response.status === 200) {
      writeFileSync(join(workspace, 'source-cache', 'readme-api-catalog.json'), response.body, { mode: 0o600 });
      catalog = readmeCatalogSpecs(response.body, catalogUrl);
    } else if (![404, 401, 403].includes(response.status)) throw new Error(`ReadMe API catalog returned HTTP ${response.status}`);
    writeJson(join(workspace, 'inventory', 'readme-api-catalog.json'), { url: catalogUrl, status: response.status, specs: catalog, ...(catalog.length ? {} : { issue: 'No public specs available; supply authorized exports with acquire --openapi <file-or-url>. API-reference completeness remains unproven.' }) });
  }
  const roots = [...new Set([...native, ...supplied, ...catalog])];
  // native specs may reference anything in the frozen repository; a supplied spec only its own directory
  const localRoots = supplied.filter((url) => url.startsWith('file:')).map((url) => dirname(fileURLToPath(url)));
  if (native.some((url) => url.startsWith('file:'))) localRoots.push(frozenRoot);
  const declared = roots.length ? await captureSpecGraph({ workspace, roots, concurrency, fetch: async (url) => {
    if (url.startsWith('file:')) {
      const file = resolve(fileURLToPath(url));
      if (!localRoots.some((root) => file.startsWith(root + '/')) || !/\.(?:json|ya?ml)$/i.test(file)) throw new Error(`OpenAPI file reference is outside supplied spec directories or has an unsupported extension: ${file}`);
      return { body: readFileSync(file, 'utf8'), status: 200, finalUrl: url };
    }
    if (!/^https?:\/\//i.test(url)) throw new Error(`unsupported OpenAPI source protocol: ${url}`);
    return fetcher.get(url);
  } }) : undefined;
  const declaredSources = new Set(declared?.documents.map((document) => document.source));
  const { manifest, notCaptured } = await withIndexedSpecs(workspace, declared, llmsIndexSpecs(workspace).filter((url) => !declaredSources.has(url)), concurrency, fetcher);
  if (!manifest) return { documents: 0, operations: 0, recursiveSchemas: [], notCaptured };
  writeJson(path, manifest);
  if (meta.openapi?.length) {
    const rewritten = meta.openapi.map((entry, i) => {
      const url = new URL(native[i]); url.hash = '';
      return { ...entry, spec: `api-reference/${manifest.documents.find((document) => document.source === url.toString())!.file}` };
    });
    writeJson(join(workspace, 'inventory', 'platform-meta.json'), { ...meta, openapi: rewritten, openapiCaptured: true });
  }
  return { hash: fileHash(path), documents: manifest.documents.length, operations: manifest.operations.length, recursiveSchemas: recursiveSchemas(manifest), notCaptured };
}
