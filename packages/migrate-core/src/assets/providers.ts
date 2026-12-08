import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { extname, join } from 'node:path';
import { PutObjectCommand, S3Client, type S3ClientConfig } from '@aws-sdk/client-s3';
import type { AssetEntry, AssetManifest } from './manifest.js';
import { writeManifest } from './manifest.js';

/** Where pictures are hosted: nowhere (none), the workspace only (local), platform storage written directly (s3), or the project's media library. */
export type AssetProvider = 'none' | 'local' | 's3' | 'media-library';
export const ASSET_PROVIDERS: readonly AssetProvider[] = ['none', 'local', 's3', 'media-library'];

/**
 * Provider names earlier versions recorded in session.json and plan/assets.yaml. Both filled the
 * project's media library, so they are read as `media-library`: a plan pinned with one keeps its hash.
 */
const RETIRED_PROVIDERS: Record<string, AssetProvider> = { 'dai-mcp': 'media-library', 'dai-api': 'media-library' };

/** The provider a recorded value names today. */
export function currentProviderName(recorded: string): string {
  return RETIRED_PROVIDERS[recorded] ?? recorded;
}

/** True for a provider name that is no longer offered on the command line. */
export function isRetiredProvider(name: string): boolean {
  return name in RETIRED_PROVIDERS;
}

/** The Documentation.AI project the media-library provider asks the AI assistant to import into, and the migration asking. */
export interface MediaLibraryTarget {
  migrationId: string;
  project: { organizationId: string; documentationId: string; name?: string };
}

export interface AssetProviderOptions {
  workspace: string;
  provider: AssetProvider;
  /** Set for media-library: the project recorded with `assets --organization-id --documentation-id --project-name`. */
  mediaLibrary?: MediaLibraryTarget;
  /** Exact mode records only a hosted copy whose bytes are the captured ones; permissive records the source's current copy and notes it. */
  fidelityMode?: 'exact' | 'permissive';
  /** Documentation.AI media storage on S3-compatible buckets (R2), written in the layout its media library reads. */
  s3?: S3StorageOptions;
  fetchImpl?: typeof fetch;
  s3Client?: Pick<S3Client, 'send'>;
}

/** One bucket and the public base its objects are served from. */
export interface StorageTarget { bucket: string; publicBase: string }

/** Where each media kind is stored, as the platform routes it: images, videos, and every other file in their own bucket. */
export type StorageKind = 'image' | 'video' | 'files';

export interface S3StorageOptions {
  region: string;
  endpoint?: string;
  accessKeyId?: string;
  secretAccessKey?: string;
  /** Objects are keyed `org-<organizationId>/doc-<documentationId>/<filename>`, the prefix the media library adopts. */
  organizationId: string;
  documentationId: string;
  buckets: { image: StorageTarget } & Partial<Record<Exclude<StorageKind, 'image'>, StorageTarget>>;
}

/**
 * The image, video and audio types Documentation.AI stores, with their extensions, canonical first
 * (documentation-ai-backend `src/lib/media-types.ts` MEDIA_TYPES and MIME_ALIASES).
 * The extension in a storage path is what the platform routes an object to its bucket by, so it must be one of these.
 */
const PLATFORM_MEDIA_TYPES: Record<string, { kind: 'image' | 'video' | 'audio'; extensions: string[] }> = {
  'image/jpeg': { kind: 'image', extensions: ['jpg', 'jpeg'] },
  'image/png': { kind: 'image', extensions: ['png'] },
  'image/gif': { kind: 'image', extensions: ['gif'] },
  'image/webp': { kind: 'image', extensions: ['webp'] },
  'image/svg+xml': { kind: 'image', extensions: ['svg'] },
  'image/x-icon': { kind: 'image', extensions: ['ico'] },
  'image/heic': { kind: 'image', extensions: ['heic', 'heif'] },
  'image/avif': { kind: 'image', extensions: ['avif'] },
  'image/bmp': { kind: 'image', extensions: ['bmp'] },
  'image/tiff': { kind: 'image', extensions: ['tif', 'tiff'] },
  'video/mp4': { kind: 'video', extensions: ['mp4', 'm4v'] },
  'video/webm': { kind: 'video', extensions: ['webm'] },
  'video/quicktime': { kind: 'video', extensions: ['mov'] },
  'audio/mpeg': { kind: 'audio', extensions: ['mp3'] },
  'audio/wav': { kind: 'audio', extensions: ['wav'] },
  'audio/ogg': { kind: 'audio', extensions: ['ogg', 'oga'] },
  'audio/mp4': { kind: 'audio', extensions: ['m4a'] },
  'audio/aac': { kind: 'audio', extensions: ['aac'] },
};
const PLATFORM_MEDIA_ALIASES: Record<string, string> = {
  'image/jpg': 'image/jpeg', 'image/vnd.microsoft.icon': 'image/x-icon', 'image/ico': 'image/x-icon', 'image/x-ms-bmp': 'image/bmp', 'image/heif': 'image/heic',
  'video/x-m4v': 'video/mp4', 'video/mov': 'video/quicktime',
  'audio/mp3': 'audio/mpeg', 'audio/x-wav': 'audio/wav', 'audio/wave': 'audio/wav', 'audio/x-m4a': 'audio/mp4', 'audio/aacp': 'audio/aac',
};

/** How the platform stores one asset: its media type, the bucket kind, and the extension its path carries. */
export function platformMedia(entry: Pick<AssetEntry, 'contentType' | 'localPath'>): { mimeType: string; storage: StorageKind; extension: string } | undefined {
  const declared = (entry.contentType ?? '').split(';')[0].trim().toLowerCase();
  const byType = PLATFORM_MEDIA_ALIASES[declared] ?? declared;
  const ext = extname(entry.localPath ?? '').slice(1).toLowerCase();
  const mimeType = PLATFORM_MEDIA_TYPES[byType] ? byType : Object.keys(PLATFORM_MEDIA_TYPES).find((type) => ext && PLATFORM_MEDIA_TYPES[type].extensions.includes(ext));
  if (!mimeType) return undefined;
  const spec = PLATFORM_MEDIA_TYPES[mimeType];
  return { mimeType, storage: spec.kind === 'image' ? 'image' : spec.kind === 'video' ? 'video' : 'files', extension: spec.extensions[0] };
}

/**
 * `<hash>-<source name>.<ext>`: the platform's `<timestamp>-<random>-<name>.<ext>` shape, with the content hash in place of
 * the time and random parts so the same bytes always land on the same object and a re-run uploads nothing new.
 */
export function storageFilename(entry: Pick<AssetEntry, 'hash' | 'sourceUrls'>, extension: string): string {
  const source = entry.sourceUrls[0] ?? '';
  let name = source.split(/[?#]/)[0].split('/').pop() ?? '';
  try { name = decodeURIComponent(name); } catch { /* keep the raw segment */ }
  const stem = name.replace(/\.[^/.]+$/, '').replace(/[^a-zA-Z0-9-_]/g, '-').slice(0, 80) || 'asset';
  return `${entry.hash.slice(0, 16)}-${stem}.${extension}`;
}

/** `org-<org>/doc-<doc>/<filename>` (documentation-ai-backend `generateStoragePath`). */
export function storagePath(organizationId: string, documentationId: string, filename: string): string {
  return `org-${organizationId}/doc-${documentationId}/${filename}`;
}

/**
 * The URL the platform's media library gives an object (documentation-ai-backend `getDefaultOptimizedUrl`): images through the
 * image CDN with automatic format and compression, SVG through it untransformed, videos and files from their own hosts.
 */
export function platformPublicUrl(publicBase: string, path: string, storage: StorageKind): string {
  const url = `${publicBase.replace(/\/+$/, '')}/${path}`;
  if (storage !== 'image') return url;
  return path.toLowerCase().endsWith('.svg') ? `${url}?rasterize-bypass=true` : `${url}?fm=auto&auto=compress%2Cformat`;
}

/** Images carry no Cache-Control; other kinds get the platform's short one, so a library replacement is seen within minutes. */
function cacheControlFor(storage: StorageKind): string | undefined {
  return storage === 'image' ? undefined : 'public, max-age=300';
}

/** The bucket-name variable of each kind, named as the backend names it. */
const STORAGE_ENV: Record<StorageKind, string> = { image: 'R2_IMAGES_BUCKET_NAME', video: 'R2_VIDEOS_BUCKET_NAME', files: 'R2_FILES_BUCKET_NAME' };
/** The CDN base each kind is served from, named as the backend names it (imgix for images, a direct host for the others). */
const DELIVERY_ENV: Record<StorageKind, string> = { image: 'MEDIA_IMAGE_CDN_BASE', video: 'MEDIA_VIDEO_CDN_BASE', files: 'MEDIA_FILES_CDN_BASE' };

/**
 * Documentation.AI R2 media storage from the backend's own variables: CLOUDFLARE_ENDPOINT (or CLOUDFLARE_ACCOUNT_ID),
 * R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY, and R2_{IMAGES,VIDEOS,FILES}_BUCKET_NAME with MEDIA_{IMAGE,VIDEO,FILES}_CDN_BASE,
 * keyed by the organization and documentation.
 */
export function s3StorageFromEnv(vars: Record<string, string | undefined>, target?: { organizationId?: string; documentationId?: string }): S3StorageOptions {
  const value = (name: string) => vars[name] || undefined;
  const accountId = value('CLOUDFLARE_ACCOUNT_ID');
  const bucket = (kind: StorageKind): StorageTarget => ({ bucket: value(STORAGE_ENV[kind]) ?? '', publicBase: value(DELIVERY_ENV[kind]) ?? '' });
  return {
    region: 'auto',
    endpoint: value('CLOUDFLARE_ENDPOINT') ?? (accountId ? `https://${accountId}.r2.cloudflarestorage.com` : undefined),
    accessKeyId: value('R2_ACCESS_KEY_ID'),
    secretAccessKey: value('R2_SECRET_ACCESS_KEY'),
    organizationId: target?.organizationId ?? value('DAI_ORGANIZATION_ID') ?? '',
    documentationId: target?.documentationId ?? value('DAI_DOCUMENTATION_ID') ?? '',
    buckets: { image: bucket('image'), video: bucket('video'), files: bucket('files') },
  };
}

/** What stops the s3 provider from writing platform storage. Videos and files buckets are optional; without one, those assets fail. */
export function s3StorageProblems(storage: S3StorageOptions): string[] {
  const problems: string[] = [];
  if (!storage.organizationId || !storage.documentationId) problems.push('DAI_ORGANIZATION_ID and DAI_DOCUMENTATION_ID are required: storage paths are org-<id>/doc-<id>/…');
  else if (![storage.organizationId, storage.documentationId].every((id) => /^[A-Za-z0-9-]+$/.test(id))) problems.push('DAI_ORGANIZATION_ID and DAI_DOCUMENTATION_ID must be plain ids (letters, digits, hyphens)');
  if (!storage.endpoint) problems.push('CLOUDFLARE_ENDPOINT or CLOUDFLARE_ACCOUNT_ID is required');
  if (!storage.accessKeyId || !storage.secretAccessKey) problems.push('R2_ACCESS_KEY_ID and R2_SECRET_ACCESS_KEY are required');
  if (!storage.buckets.image.bucket || !storage.buckets.image.publicBase) problems.push(`${STORAGE_ENV.image} and ${DELIVERY_ENV.image} are required`);
  for (const kind of ['video', 'files'] as const) {
    const target = storage.buckets[kind];
    if (target && !!target.bucket !== !!target.publicBase) problems.push(`${STORAGE_ENV[kind]} and ${DELIVERY_ENV[kind]} must be set together`);
  }
  return problems;
}

/** How many files the platform takes per import request (import_media). */
export const PLATFORM_BATCH_SIZE = 10;
/** Files stored per organisation per minute through the Authoring MCP server (backend `rateLimitPolicies.mediaWrites`). */
const PLATFORM_FILES_PER_MINUTE = 120;

/** The name a file is shown under in the library: the source's own file name, with the extension its type implies. */
export function libraryName(entry: Pick<AssetEntry, 'sourceUrls'>, extension: string): string {
  let name = (entry.sourceUrls[0] ?? '').split(/[?#]/)[0].split('/').pop() ?? '';
  try { name = decodeURIComponent(name); } catch { /* keep the raw segment */ }
  const stem = name.replace(/\.[^/.]+$/, '').replace(/[^a-zA-Z0-9 _-]/g, '-').trim().slice(0, 80) || 'asset';
  return `${stem}.${extension}`;
}

/** `org-<org>/doc-<doc>/<file>` read back from a hosted URL, so a later project change can be detected as with s3. */
export function storagePathFromUrl(url: string): string | undefined {
  try {
    const path = decodeURIComponent(new URL(url).pathname.replace(/^\/+/, ''));
    return /^org-[^/]+\/doc-[^/]+\/./.test(path) ? path : undefined;
  } catch { return undefined; }
}

/** The public address the platform can fetch this asset from itself, or undefined when only the captured bytes will do. */
export function importableUrl(entry: Pick<AssetEntry, 'sourceUrls' | 'sanitized' | 'hash' | 'sourceHash'>): string | undefined {
  // An SVG cleaning changed is not what the source serves: importing it would carry the unsafe original.
  if (entry.sanitized && entry.hash !== entry.sourceHash) return undefined;
  return entry.sourceUrls.find((url) => { try { return new URL(url).protocol === 'https:'; } catch { return false; } });
}

/** The name a file waits under in the upload folder and is found by in the library: its own name and its content hash, so no two files share one. */
export function uploadName(entry: Pick<AssetEntry, 'hash' | 'sourceUrls'>, extension: string): string {
  return `${libraryName(entry, extension).replace(/\.[^.]+$/, '')}-${entry.hash.replace(/[^0-9a-f]/gi, '').slice(0, 10)}.${extension}`;
}

/** The upload page shows a note of at most 200 characters (`request_upload` refuses a longer one); a long folder path is shortened to its end. */
export function uploadNote(count: number, folder: string): string {
  const lead = `${count} file(s) from your documentation migration: drop every file from the folder `;
  const room = 200 - lead.length;
  return lead + (folder.length <= room ? folder : `…${folder.slice(folder.length - room + 1)}`);
}

/** Where the media-library request is written: under plan/, so the stdio server's migration_read can hand it to a host. */
export function mediaImportPath(workspace: string): string {
  return join(workspace, 'plan', 'media-import.json');
}

/**
 * What the AI assistant sends to the Authoring MCP server for this migration, through its own
 * Documentation.AI connection: `import_media` once per batch, files exactly as listed. Rewritten by
 * every `assets` run with only what is still outstanding, and deleted when nothing is left to
 * import or upload.
 */
export interface MediaImportRequest {
  schemaVersion: 1;
  migrationId: string;
  project: { organizationId: string; documentationId: string; name?: string };
  /** import_media's input, at most PLATFORM_BATCH_SIZE files per call. */
  batches: Array<{ batch: number; files: Array<{ url: string; name: string }> }>;
  /** Files across every batch. */
  total: number;
  /** Outstanding pictures no batch carries, each with the reason. */
  notImportable: Array<{ source: string; why: string }>;
  /** Of those, the captured copies the person uploads through `request_upload`'s link: every file of `folder`, listed by the name the library shows. */
  upload?: { folder: string; note: string; files: Array<{ name: string; path: string; source: string }> };
}

export function readMediaImportRequest(workspace: string): MediaImportRequest | undefined {
  const path = mediaImportPath(workspace);
  return existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) as MediaImportRequest : undefined;
}

/** Filed under another project's folder than the one this migration's pictures go into now. */
function filedElsewhere(entry: AssetEntry, folder: string | undefined): boolean {
  return !!folder && entry.status === 'ingested' && !!entry.storagePath && !entry.storagePath.startsWith(folder);
}

/** Records where a picture is hosted, with its storage path read back from the address the platform gave it. */
function succeed(entry: AssetEntry, url: string, note?: string): void {
  entry.finalUrl = url;
  entry.storagePath = storagePathFromUrl(url);
  entry.status = 'ingested';
  entry.error = undefined;
  entry.note = note;
}

/** Leaves a picture unhosted, saying what it waits for or why it cannot be hosted. */
function fail(entry: AssetEntry, error: string): void { entry.status = 'failed'; entry.error = error; }

/** The name an outstanding picture is requested under: the import's `name`, or the file waiting in the upload folder. */
function requestedName(entry: AssetEntry, extension: string): string {
  return importableUrl(entry) ? libraryName(entry, extension) : uploadName(entry, extension);
}

/**
 * Lists every outstanding picture for the AI assistant to host in the project's media library. A tool
 * call carries text, not bytes: a picture at a public https address is imported by that address,
 * and one no public address serves (a repository's own image, an SVG cleaning changed) waits in
 * `<workspace>/upload` for the person to drop on the upload page. Each entry stays unhosted, with
 * what it waits for, until `assets --hosted` records the address its stored copy has.
 */
function writeMediaImportRequest(entries: AssetEntry[], options: AssetProviderOptions): void {
  const target = options.mediaLibrary!;
  const folder = join(options.workspace, 'upload');
  const files: Array<{ url: string; name: string }> = [];
  const notImportable: MediaImportRequest['notImportable'] = [];
  const uploads: NonNullable<MediaImportRequest['upload']>['files'] = [];
  const copies: Array<{ from: string; to: string }> = [];
  for (const entry of entries) {
    const source = entry.sourceUrls[0] ?? entry.hash;
    const media = platformMedia(entry);
    if (!media) { fail(entry, `Documentation.AI does not accept ${entry.contentType || 'this type'}`); notImportable.push({ source, why: entry.error! }); continue; }
    const url = importableUrl(entry);
    const name = requestedName(entry, media.extension);
    if (url) {
      files.push({ url, name });
      fail(entry, `waiting to be imported into the media library: batch ${Math.ceil(files.length / PLATFORM_BATCH_SIZE)} of plan/media-import.json`);
      continue;
    }
    const why = entry.sanitized ? 'the SVG was cleaned of unsafe content, so the copy the source serves is not the one to host' : 'it has no public https address the platform can fetch';
    notImportable.push({ source, why });
    uploads.push({ name, path: join(folder, name), source });
    copies.push({ from: entry.localPath!, to: join(folder, name) });
    fail(entry, `waiting to be uploaded (${why}) as ${name}`);
  }
  // the folder holds exactly what is still to be dropped
  rmSync(folder, { recursive: true, force: true });
  if (copies.length) mkdirSync(folder, { recursive: true, mode: 0o700 });
  for (const { from, to } of copies) copyFileSync(from, to);
  if (!files.length && !uploads.length) { rmSync(mediaImportPath(options.workspace), { force: true }); return; }
  const batches: MediaImportRequest['batches'] = [];
  for (let start = 0; start < files.length; start += PLATFORM_BATCH_SIZE) batches.push({ batch: batches.length + 1, files: files.slice(start, start + PLATFORM_BATCH_SIZE) });
  const request: MediaImportRequest = {
    schemaVersion: 1, migrationId: target.migrationId, project: target.project, batches, total: files.length, notImportable,
    ...(uploads.length ? { upload: { folder, note: uploadNote(uploads.length, folder), files: uploads } } : {}),
  };
  writeFileSync(mediaImportPath(options.workspace), JSON.stringify(request, null, 2) + '\n', { mode: 0o600 });
}

/**
 * What the AI assistant does with plan/media-import.json, said once and last, where a terminal leaves it:
 * a link and a folder repeated on every one of 74 lines above were the lines nobody read.
 */
export function hostingSteps(request: MediaImportRequest, workspace: string): string {
  const project = request.project.name ? `"${request.project.name}"` : `documentation ${request.project.documentationId}`;
  const ids = `organizationId ${request.project.organizationId} and documentationId ${request.project.documentationId}`;
  const uploads = (request.upload?.files ?? []).filter((file) => existsSync(file.path));
  const bytes = uploads.reduce((total, file) => total + statSync(file.path).size, 0);
  const size = bytes >= 1024 * 1024 ? `${(bytes / (1024 * 1024)).toFixed(0)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`;
  const steps: string[] = [];
  if (request.batches.length) steps.push(
    `For each of the ${request.batches.length} batch(es) in plan/media-import.json, call import_media with that batch's files exactly as listed, and ${ids}. Add, change or drop no address.`,
    `   (the platform stores ${PLATFORM_FILES_PER_MINUTE} files a minute per organisation: when it answers "Retry in N seconds", wait that long and send the same batch again)`,
  );
  if (uploads.length) steps.push(
    `Call request_upload with ${ids} and the note in plan/media-import.json (upload.note). Ask the person to open the link it gives and drop every file from this folder onto that page: ${request.upload!.folder}`,
    `   (${uploads.length} file(s), ${size}; the link lasts 15 minutes; the page uploads as whoever is signed in to the dashboard in that browser, which must be an account that can edit ${project}, and must stay open until it says it has finished)`,
    `   When they say it finished, call list_media with ${ids} and take the address of each file named in upload.files.`,
  );
  steps.push(
    `Record every address those answers give (imported[].url, or the src in each snippet): documentation-ai-migrate assets --workspace ${workspace} --hosted <address> --hosted <address> …`,
    '   Tell the person about every file an answer lists under failed, with its error.',
    'Run assets again: it checks what is hosted and lists only what is still outstanding.',
  );
  let number = 0;
  return [
    `${request.total + uploads.length} picture(s) wait to be hosted in the media library of ${project}. With your Documentation.AI connection (the Authoring MCP server), once:`,
    ...steps.map((line) => (line.startsWith('   ') ? `  ${line}` : `  ${++number}. ${line}`)),
  ].join('\n');
}

/**
 * Which of these content hashes a hosted address stores, and whether it answered at all. A library
 * picture's address asks the image service to recompress it (`?fm=auto&auto=compress,format`), which
 * serves other bytes than were stored, so the address without those options is read first. One
 * address is fetched once however many pictures it is compared with. A redirect is not followed: a
 * library address answers itself, and one that sends elsewhere would prove bytes it does not hold.
 */
export async function hostedCopyMatches(url: string, hashes: ReadonlySet<string>, fetchImpl: typeof fetch): Promise<{ reached: boolean; redirected?: boolean; hash?: string }> {
  let reached = false;
  let redirected = false;
  for (const candidate of new Set([url.split(/[?#]/)[0], url])) {
    try {
      const res = await fetchImpl(candidate, { signal: AbortSignal.timeout(60_000), redirect: 'manual' });
      if (res.status >= 300 && res.status < 400) { redirected = true; continue; }
      if (!res.ok) continue;
      reached = true;
      const hash = createHash('sha256').update(Buffer.from(await res.arrayBuffer())).digest('hex');
      if (hashes.has(hash)) return { reached, hash };
    } catch { /* the other spelling may still answer */ }
  }
  return { reached, ...(redirected ? { redirected } : {}) };
}

/**
 * A stored file named from this requested name: the platform's `<time>-<random>-<name>.<ext>`, a taken
 * name with a `-2` suffix, stored after the picture was captured. A file the library held before then
 * is not this migration's import, however generic the name both share.
 */
function storedUnderName(path: string, name: string, capturedAt: number): boolean {
  const file = path.split('/').pop() ?? '';
  const extension = name.slice(name.lastIndexOf('.') + 1);
  const stem = name.replace(/\.[^.]+$/, '').replace(/[^a-zA-Z0-9-_]/g, '-').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const stored = new RegExp(`^(\\d+)-[a-z0-9]+-${stem}(?:-\\d+)?\\.${extension}$`, 'i').exec(file);
  return !!stored && Number(stored[1]) >= capturedAt;
}

/** One `--hosted` address and what became of it: recorded for a picture, already recorded, or refused with the reason. */
export interface HostedCopyOutcome { url: string; recorded?: string; already?: string; refused?: string }

/**
 * `assets --hosted`: records the addresses the AI assistant's Documentation.AI connection gave, each
 * against the outstanding picture whose captured bytes it stores. Nothing is taken on trust: the
 * address must be https, filed under this migration's project, and store the very bytes captured.
 * An address that stores other bytes under a requested name is the source serving a newer copy:
 * exact mode refuses it, permissive records it with a note. Anything else is refused and nothing
 * is recorded for it.
 */
export async function recordHostedCopies(manifest: AssetManifest, urls: string[], options: AssetProviderOptions): Promise<HostedCopyOutcome[]> {
  const { organizationId, documentationId } = options.mediaLibrary!.project;
  const folder = storagePath(organizationId, documentationId, '');
  const fetchImpl = options.fetchImpl ?? fetch;
  const exact = (options.fidelityMode ?? 'exact') === 'exact';
  const outstanding = (entry: AssetEntry): boolean => !!entry.localPath && !entry.excluded && (entry.status !== 'ingested' || filedElsewhere(entry, folder));
  const outcomes: HostedCopyOutcome[] = [];
  for (const url of urls) {
    let https = false;
    try { https = new URL(url).protocol === 'https:'; } catch { /* refused below */ }
    if (!https) { outcomes.push({ url, refused: 'not an https address' }); continue; }
    const path = storagePathFromUrl(url);
    if (!path) { outcomes.push({ url, refused: 'not a media library address (its path holds no org-<id>/doc-<id>/ folder)' }); continue; }
    // only an encoded slash leaves a `..` once the address is parsed: the server may resolve it out of the folder
    if (path.split('/').includes('..')) { outcomes.push({ url, refused: 'its path climbs out of its folder (an encoded ../)' }); continue; }
    if (!path.startsWith(folder)) { outcomes.push({ url, refused: `filed under ${path.split('/').slice(0, 2).join('/')}, another project's folder, not under ${folder.replace(/\/$/, '')} where this migration's pictures go` }); continue; }
    const recordedHere = Object.values(manifest.entries).find((entry) => entry.status === 'ingested' && entry.finalUrl === url && !outstanding(entry));
    if (recordedHere) { outcomes.push({ url, already: recordedHere.sourceUrls[0] }); continue; }
    const stored = await hostedCopyMatches(url, new Set(Object.keys(manifest.entries)), fetchImpl);
    if (!stored.reached) { outcomes.push({ url, refused: stored.redirected ? 'redirects to another address, which a media library address never does' : 'could not be fetched' }); continue; }
    const same = stored.hash ? manifest.entries[stored.hash] : undefined;
    if (same && outstanding(same)) { succeed(same, url); outcomes.push({ url, recorded: same.sourceUrls[0] }); continue; }
    if (same?.status === 'ingested') { outcomes.push({ url, already: same.sourceUrls[0] }); continue; }
    const named = Object.values(manifest.entries).filter((entry) => {
      const media = outstanding(entry) ? platformMedia(entry) : undefined;
      return !!media && storedUnderName(path, requestedName(entry, media.extension), statSync(entry.localPath!).mtimeMs);
    });
    if (named.length !== 1) { outcomes.push({ url, refused: named.length ? `its name fits ${named.length} waiting pictures and its bytes none of them` : 'stores none of the pictures waiting to be hosted (its bytes match no captured file)' }); continue; }
    const difference = `${url} stores other bytes than were captured from ${named[0].sourceUrls[0]}: the source now serves a different file`;
    if (exact) { outcomes.push({ url, refused: `${difference}, and exact mode hosts only the captured one` }); continue; }
    succeed(named[0], url, `${difference}; the source's current copy is hosted`);
    outcomes.push({ url, recorded: named[0].sourceUrls[0] });
  }
  writeManifest(options.workspace, manifest);
  return outcomes;
}

export function s3Client(opts: S3StorageOptions): S3Client {
  const config: S3ClientConfig = { region: opts.region, endpoint: opts.endpoint, forcePathStyle: !!opts.endpoint };
  if (opts.accessKeyId && opts.secretAccessKey) config.credentials = { accessKeyId: opts.accessKeyId, secretAccessKey: opts.secretAccessKey };
  return new S3Client(config);
}

/** Store one asset where and how the platform's media library would have: its bucket, its path, its headers, its URL. */
async function ingestS3(entry: AssetEntry, opts: S3StorageOptions, s3: Pick<S3Client, 'send'>): Promise<{ url: string; storagePath: string }> {
  if (!entry.localPath) throw new Error('downloaded asset has no local path');
  const media = platformMedia(entry);
  if (!media) throw new Error(`Documentation.AI media storage does not accept ${entry.contentType || 'this type'} (${extname(entry.localPath) || 'no extension'})`);
  const target = opts.buckets[media.storage];
  if (!target?.bucket || !target.publicBase) throw new Error(`no ${media.storage} bucket is configured for ${media.mimeType}: set ${STORAGE_ENV[media.storage]} and ${DELIVERY_ENV[media.storage]}`);
  const path = storagePath(opts.organizationId, opts.documentationId, storageFilename(entry, media.extension));
  await s3.send(new PutObjectCommand({ Bucket: target.bucket, Key: path, Body: readFileSync(entry.localPath), ContentType: media.mimeType, CacheControl: cacheControlFor(media.storage), Metadata: { sha256: entry.hash } }));
  return { url: platformPublicUrl(target.publicBase, path, media.storage), storagePath: path };
}

/** The project folders (`org-<id>/doc-<id>`) this migration's hosted assets are filed under, other than the given project's. Empty when everything is where it belongs. */
export function assetFoldersElsewhere(manifest: AssetManifest, organizationId: string, documentationId: string): string[] {
  const folder = storagePath(organizationId, documentationId, '');
  return [...new Set(Object.values(manifest.entries).filter((entry) => filedElsewhere(entry, folder)).map((entry) => entry.storagePath!.split('/').slice(0, 2).join('/')))].sort();
}

/**
 * Ingest downloaded assets idempotently and checkpoint after every object. media-library hosts
 * nothing itself: it writes plan/media-import.json for the AI assistant, and `assets --hosted` records
 * what that tool's Documentation.AI connection stored.
 */
export async function ingestAssets(manifest: AssetManifest, options: AssetProviderOptions): Promise<AssetManifest> {
  manifest.provider = options.provider;
  if (options.provider === 'media-library' && !options.mediaLibrary) throw new Error('the media-library provider needs the project its pictures go into');
  if (options.provider === 's3' && !options.s3) throw new Error('S3 provider configuration is missing');
  let s3: Pick<S3Client, 'send'> | undefined = options.s3Client;
  // Platform storage is filed per project (`org-<id>/doc-<id>/…`): the media library lists a
  // project's folder, and deleting a project deletes it. An asset stored while this migration
  // pointed at another project is therefore stored again under the one it goes into now.
  const project = options.provider === 's3' ? options.s3 : options.provider === 'media-library' ? options.mediaLibrary?.project : undefined;
  const folder = project ? storagePath(project.organizationId, project.documentationId, '') : undefined;
  const toPlatform: AssetEntry[] = [];
  for (const entry of Object.values(manifest.entries)) {
    const elsewhere = filedElsewhere(entry, folder);
    if (elsewhere && !entry.localPath) { entry.status = 'failed'; entry.error = `stored under another project (${entry.storagePath!.split('/').slice(0, 2).join('/')}) and the downloaded original is gone, so it cannot be stored again; run assets with --refresh`; continue; }
    if (entry.status === 'ingested' && !elsewhere) continue;
    if (entry.status === 'failed' && !entry.localPath) continue; // nothing to retry without bytes
    if (options.provider === 'none') { entry.status = 'kept-external'; continue; }
    if (options.provider === 'local') { if (entry.localPath) entry.status = 'downloaded'; continue; }
    if (!entry.localPath) continue;
    if (options.provider !== 's3') { toPlatform.push(entry); continue; }
    try {
      s3 ??= s3Client(options.s3!);
      const stored = await ingestS3(entry, options.s3!, s3);
      entry.finalUrl = stored.url;
      entry.storagePath = stored.storagePath;
      entry.status = 'ingested';
      entry.error = undefined;
    } catch (error) {
      entry.status = 'failed';
      entry.error = (error as Error).message;
    }
    writeManifest(options.workspace, manifest);
  }
  if (options.provider === 'media-library') writeMediaImportRequest(toPlatform.filter((entry) => !entry.excluded), options);
  writeManifest(options.workspace, manifest);
  return manifest;
}
