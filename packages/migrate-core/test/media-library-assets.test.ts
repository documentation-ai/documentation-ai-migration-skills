/**
 * Hosting pictures in the project's media library without the migrator signing in: `assets` writes
 * plan/media-import.json for the AI assistant's own Documentation.AI connection to send, and
 * `assets --hosted` records the addresses it got back, each proven by its bytes. These cover the
 * request file, the upload folder, and every way a recorded address is checked or refused.
 */
import { describe, expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, renameSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { currentProviderName, hostingSteps, importableUrl, ingestAssets, isRetiredProvider, readMediaImportRequest, recordHostedCopies, uploadNote, type AssetProviderOptions } from '../src/assets/providers.js';
import { readManifest, writeManifest, type AssetEntry, type AssetManifest } from '../src/assets/manifest.js';

const PROJECT = { organizationId: 'o1', documentationId: 'd1', name: 'Handbook' };
const LIBRARY = 'https://images.example';
/** The address the platform gives a stored file: `<time>-<random>-<name>.<ext>` under the project's folder, through the image service. */
const hosted = (name: string, project = PROJECT) => `${LIBRARY}/org-${project.organizationId}/doc-${project.documentationId}/1765180000000-k3x9q-${name}?fm=auto&auto=compress%2Cformat`;
const sha = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');

function workspace(): string {
  const w = mkdtempSync(join(tmpdir(), 'dai-media-library-'));
  mkdirSync(join(w, 'plan'), { recursive: true });
  mkdirSync(join(w, 'assets-ready'), { recursive: true });
  return w;
}

type Asset = { url: string; bytes?: Buffer; sanitized?: boolean; changedByCleaning?: boolean; type?: string; status?: AssetEntry['status']; storagePath?: string };

/** A manifest of downloaded assets keyed by the sha256 of their bytes, as `collectAssets` writes it. */
function manifest(w: string, assets: Asset[]): AssetManifest {
  const entries: Record<string, AssetEntry> = {};
  const byUrl: Record<string, string> = {};
  assets.forEach((asset, index) => {
    const bytes = asset.bytes ?? Buffer.from(`picture ${index} ${asset.url}`);
    const hash = sha(bytes);
    const localPath = join(w, 'assets-ready', `${hash}${asset.type === 'image/svg+xml' ? '.svg' : '.png'}`);
    writeFileSync(localPath, bytes);
    entries[hash] = {
      hash, sourceHash: asset.changedByCleaning ? sha(Buffer.from('the original')) : hash, sourceUrls: [asset.url], references: [], localPath, bytes: bytes.length,
      contentType: asset.type ?? 'image/png', status: asset.status ?? 'downloaded', altMissing: 0,
      ...(asset.sanitized ? { sanitized: true } : {}), ...(asset.storagePath ? { storagePath: asset.storagePath, finalUrl: `${LIBRARY}/${asset.storagePath}` } : {}),
    };
    byUrl[asset.url] = hash;
  });
  const m: AssetManifest = { provider: 'local', entries, byUrl };
  writeManifest(w, m);
  return m;
}

const options = (w: string, extra: Partial<AssetProviderOptions> = {}): AssetProviderOptions => ({ workspace: w, provider: 'media-library', mediaLibrary: { migrationId: 'mig-test', project: PROJECT }, ...extra });
const hashOf = (m: AssetManifest, url: string) => m.byUrl[url];

/** A stand-in for the media library: serves the stored bytes at the address without image options, and recompressed ones with them. */
function library(stored: Record<string, Buffer>) {
  const fetched: string[] = [];
  const fetchImpl = (async (input: unknown) => {
    const url = String(input);
    fetched.push(url);
    const bytes = stored[url.split('?')[0]];
    if (!bytes) return new Response('not found', { status: 404 });
    return new Response(url.includes('?') ? Buffer.concat([bytes, Buffer.from('recompressed')]) : bytes);
  }) as unknown as typeof fetch;
  return { fetchImpl, fetched };
}

describe('media-library: the request for the AI assistant', () => {
  it('lists every picture with a public address in import_media\'s own shape, ten per batch, with the project and the migration', async () => {
    const w = workspace();
    const urls = Array.from({ length: 25 }, (_, i) => `https://docs.example/img/shot%20${i}.png?v=2`);
    const m = await ingestAssets(manifest(w, urls.map((url) => ({ url }))), options(w));
    const request = readMediaImportRequest(w)!;
    expect(request).toMatchObject({ schemaVersion: 1, migrationId: 'mig-test', project: PROJECT, total: 25, notImportable: [] });
    expect(request.batches.map((batch) => [batch.batch, batch.files.length])).toEqual([[1, 10], [2, 10], [3, 5]]);
    expect(request.batches[0].files[0]).toEqual({ url: urls[0], name: 'shot 0.png' });
    expect(request.upload).toBeUndefined();
    // nothing is hosted until an address is recorded; each picture says which batch it waits in
    expect(m.entries[hashOf(m, urls[24])]).toMatchObject({ status: 'failed', error: 'waiting to be imported into the media library: batch 3 of plan/media-import.json' });
    expect(readManifest(w).provider).toBe('media-library');
  });

  it('puts a picture no public address serves in the upload folder, and lists it apart with why', async () => {
    const w = workspace();
    const m = await ingestAssets(manifest(w, [{ url: 'repo:fern/assets/diagram.png' }, { url: 'https://docs.example/a.png' }]), options(w));
    const request = readMediaImportRequest(w)!;
    const hash = hashOf(m, 'repo:fern/assets/diagram.png');
    const name = `diagram-${hash.slice(0, 10)}.png`;
    expect(request.total).toBe(1);
    expect(request.notImportable).toEqual([{ source: 'repo:fern/assets/diagram.png', why: 'it has no public https address the platform can fetch' }]);
    expect(request.upload).toEqual({ folder: join(w, 'upload'), note: uploadNote(1, join(w, 'upload')), files: [{ name, path: join(w, 'upload', name), source: 'repo:fern/assets/diagram.png' }] });
    expect(readdirSync(join(w, 'upload'))).toEqual([name]);
    expect(m.entries[hash].error).toBe(`waiting to be uploaded (it has no public https address the platform can fetch) as ${name}`);
  });

  it('imports an SVG by its address when cleaning changed nothing, and uploads the cleaned copy when it did', async () => {
    expect(importableUrl({ sourceUrls: ['https://docs.example/logo.svg'], sanitized: true, hash: 'h', sourceHash: 'h' })).toBe('https://docs.example/logo.svg');
    expect(importableUrl({ sourceUrls: ['https://docs.example/logo.svg'], sanitized: true, hash: 'h', sourceHash: 'other' })).toBeUndefined();
    const w = workspace();
    await ingestAssets(manifest(w, [
      { url: 'https://docs.example/clean.svg', sanitized: true, type: 'image/svg+xml' },
      { url: 'https://docs.example/scripted.svg', sanitized: true, changedByCleaning: true, type: 'image/svg+xml' },
    ]), options(w));
    const request = readMediaImportRequest(w)!;
    expect(request.batches[0].files).toEqual([{ url: 'https://docs.example/clean.svg', name: 'clean.svg' }]);
    expect(request.notImportable).toEqual([{ source: 'https://docs.example/scripted.svg', why: 'the SVG was cleaned of unsafe content, so the copy the source serves is not the one to host' }]);
  });

  it('lists only what is outstanding, lists again what is filed under another project, and deletes the request once nothing is left', async () => {
    const w = workspace();
    let m = await ingestAssets(manifest(w, [
      { url: 'https://docs.example/done.png', status: 'ingested', storagePath: 'org-o1/doc-d1/1-k-done.png' },
      { url: 'https://docs.example/moved.png', status: 'ingested', storagePath: 'org-o1/doc-OLD/1-k-moved.png' },
      { url: 'repo:docs/local.png' },
    ]), options(w));
    expect(readMediaImportRequest(w)!.batches[0].files.map((file) => file.url)).toEqual(['https://docs.example/moved.png']);
    // both recorded: the next run has nothing to ask for, so neither the request nor the upload folder is left behind
    for (const url of ['https://docs.example/moved.png', 'repo:docs/local.png']) Object.assign(m.entries[hashOf(m, url)], { status: 'ingested', storagePath: 'org-o1/doc-d1/x.png', finalUrl: `${LIBRARY}/org-o1/doc-d1/x.png` });
    m = await ingestAssets(m, options(w));
    expect(readMediaImportRequest(w)).toBeUndefined();
    expect(existsSync(join(w, 'upload'))).toBe(false);
    expect(Object.values(m.entries).every((entry) => entry.status === 'ingested')).toBe(true);
  });

  it('writes no request when only files of a type the platform does not take are left: the stage names them itself', async () => {
    const w = workspace();
    const captured = manifest(w, [{ url: 'https://docs.example/design.psd', type: 'image/vnd.adobe.photoshop' }]);
    const entry = captured.entries[hashOf(captured, 'https://docs.example/design.psd')];
    renameSync(entry.localPath!, entry.localPath = entry.localPath!.replace(/\.png$/, '.psd'));
    const m = await ingestAssets(captured, options(w));
    expect(readMediaImportRequest(w)).toBeUndefined();
    expect(m.entries[hashOf(m, 'https://docs.example/design.psd')]).toMatchObject({ status: 'failed', error: expect.stringMatching(/^Documentation\.AI does not accept image\/vnd\.adobe\.photoshop/) });
  });

  it('never asks for a picture a named person decided the migration leaves out', async () => {
    const w = workspace();
    const m = manifest(w, [{ url: 'https://docs.example/kept.png' }, { url: 'https://docs.example/left-out.gif' }]);
    m.entries[hashOf(m, 'https://docs.example/left-out.gif')].excluded = { reason: 'too large', approvedBy: 'A Person' };
    await ingestAssets(m, options(w));
    expect(readMediaImportRequest(w)!.batches[0].files.map((file) => file.url)).toEqual(['https://docs.example/kept.png']);
  });

  it('refuses to start without the project the pictures go into', async () => {
    const w = workspace();
    await expect(ingestAssets(manifest(w, [{ url: 'https://docs.example/a.png' }]), { workspace: w, provider: 'media-library' })).rejects.toThrow(/needs the project its pictures go into/);
  });

  it('says what to do once and last: the batches with the ids, the upload, the addresses to record, and running assets again', async () => {
    const w = workspace();
    await ingestAssets(manifest(w, [{ url: 'https://docs.example/a.png' }, { url: 'repo:docs/b.png', bytes: Buffer.alloc(2 * 1024 * 1024) }]), options(w));
    const steps = hostingSteps(readMediaImportRequest(w)!, w);
    expect(steps).toContain('2 picture(s) wait to be hosted in the media library of "Handbook"');
    expect(steps).toContain('1. For each of the 1 batch(es) in plan/media-import.json, call import_media with that batch\'s files exactly as listed, and organizationId o1 and documentationId d1');
    expect(steps).toContain('"Retry in N seconds"');
    expect(steps).toContain(`2. Call request_upload with organizationId o1 and documentationId d1 and the note in plan/media-import.json (upload.note). Ask the person to open the link it gives and drop every file from this folder onto that page: ${join(w, 'upload')}`);
    expect(steps).toContain('(1 file(s), 2 MB;');
    expect(steps).toContain(`3. Record every address those answers give (imported[].url, or the src in each snippet): documentation-ai-migrate assets --workspace ${w} --hosted <address>`);
    expect(steps).toMatch(/4\. Run assets again/);
  });

  it('keeps the note the upload page shows within the 200 characters request_upload takes, however deep the folder', () => {
    const deep = `/Users/someone/Library/CloudStorage/OneDrive-Company/${'Documents/'.repeat(14)}migrations/acme-docs/upload`;
    const note = uploadNote(3, deep);
    expect(note.length).toBeLessThanOrEqual(200);
    expect(note).toMatch(/^3 file\(s\) from your documentation migration: drop every file from the folder …/);
    expect(note.endsWith('migrations/acme-docs/upload')).toBe(true);
  });
});

describe('media-library: recording what the AI assistant hosted', () => {
  it('records an address by the bytes it stores, not the recompressed ones its image options serve', async () => {
    const w = workspace();
    const bytes = Buffer.from('the diagram');
    const m = await ingestAssets(manifest(w, [{ url: 'https://docs.example/diagram.png', bytes }]), options(w));
    const url = hosted('diagram.png');
    const { fetchImpl } = library({ [url.split('?')[0]]: bytes });
    const outcomes = await recordHostedCopies(readManifest(w), [url], options(w, { fetchImpl }));
    expect(outcomes).toEqual([{ url, recorded: 'https://docs.example/diagram.png' }]);
    expect(readManifest(w).entries[hashOf(m, 'https://docs.example/diagram.png')]).toMatchObject({ status: 'ingested', finalUrl: url, storagePath: 'org-o1/doc-d1/1765180000000-k3x9q-diagram.png' });
  });

  it('records a picture the library already held under another name, and a file the person uploaded, by content alone', async () => {
    const w = workspace();
    const logo = Buffer.from('logo bytes'); const local = Buffer.from('repository picture');
    await ingestAssets(manifest(w, [{ url: 'https://docs.example/brand.png', bytes: logo }, { url: 'repo:docs/local.png', bytes: local }]), options(w));
    const reused = hosted('logo-from-last-year.png'); const uploaded = hosted('local-anything.png');
    const { fetchImpl } = library({ [reused.split('?')[0]]: logo, [uploaded.split('?')[0]]: local });
    const outcomes = await recordHostedCopies(readManifest(w), [reused, uploaded], options(w, { fetchImpl }));
    expect(outcomes.map((outcome) => outcome.recorded)).toEqual(['https://docs.example/brand.png', 'repo:docs/local.png']);
    // the next run asks for nothing more
    await ingestAssets(readManifest(w), options(w));
    expect(readMediaImportRequest(w)).toBeUndefined();
  });

  it('refuses an address in another project\'s folder, one that is not https or not in a library, one it cannot fetch, and other bytes, recording none of them', async () => {
    const w = workspace();
    const bytes = Buffer.from('the diagram');
    await ingestAssets(manifest(w, [{ url: 'https://docs.example/diagram.png', bytes }]), options(w));
    const elsewhere = hosted('diagram.png', { ...PROJECT, documentationId: 'd2' });
    // stored after the capture under the requested name: the source's newer copy, which exact mode refuses
    const changed = hosted('diagram.png').replace('1765180000000-k3x9q', `${Date.now() + 60_000}-zz9`);
    const gone = hosted('missing.png');
    const { fetchImpl, fetched } = library({ [elsewhere.split('?')[0]]: bytes, [changed.split('?')[0]]: Buffer.from('something else entirely') });
    const outcomes = await recordHostedCopies(readManifest(w), [elsewhere, 'http://images.example/org-o1/doc-d1/1-k-diagram.png', 'https://docs.example/diagram.png', gone, changed], options(w, { fetchImpl }));
    expect(outcomes.map((outcome) => outcome.refused)).toEqual([
      'filed under org-o1/doc-d2, another project\'s folder, not under org-o1/doc-d1 where this migration\'s pictures go',
      'not an https address',
      'not a media library address (its path holds no org-<id>/doc-<id>/ folder)',
      'could not be fetched',
      expect.stringMatching(/^https:\/\/images\.example\/.* stores other bytes than were captured from https:\/\/docs\.example\/diagram\.png: the source now serves a different file, and exact mode hosts only the captured one$/),
    ]);
    // another project's folder is refused before anything is fetched from it
    expect(fetched.some((url) => url.includes('doc-d2'))).toBe(false);
    expect(Object.values(readManifest(w).entries).every((entry) => entry.status === 'failed')).toBe(true);
    const stranger = hosted('unrelated.png');
    const other = library({ [stranger.split('?')[0]]: Buffer.from('nobody captured this') });
    expect((await recordHostedCopies(readManifest(w), [stranger], options(w, { fetchImpl: other.fetchImpl })))[0].refused).toBe('stores none of the pictures waiting to be hosted (its bytes match no captured file)');
  });

  it('refuses an address that redirects, even to the captured bytes, and one whose path climbs out of the project\'s folder', async () => {
    const w = workspace();
    const bytes = Buffer.from('the diagram');
    await ingestAssets(manifest(w, [{ url: 'https://docs.example/diagram.png', bytes }]), options(w));
    const redirecting = hosted('diagram.png');
    // followed, the redirect would reach the source's own copy and prove bytes the library does not hold
    const fetchImpl = (async (_input: unknown, init?: RequestInit) => init?.redirect === 'manual'
      ? new Response(null, { status: 302, headers: { location: 'https://docs.example/diagram.png' } })
      : new Response(bytes)) as unknown as typeof fetch;
    const climbing = `${LIBRARY}/org-o1/doc-d1/..%2F..%2Forg-o9/doc-d9/1765180000000-k3x9q-diagram.png`;
    const outcomes = await recordHostedCopies(readManifest(w), [redirecting, climbing], options(w, { fetchImpl }));
    expect(outcomes.map((outcome) => outcome.refused)).toEqual(['redirects to another address, which a media library address never does', 'its path climbs out of its folder (an encoded ../)']);
    expect(Object.values(readManifest(w).entries).every((entry) => entry.status === 'failed')).toBe(true);
  });

  it('in permissive mode records the source\'s newer copy under its requested name, with a note', async () => {
    const w = workspace();
    const m = await ingestAssets(manifest(w, [{ url: 'https://docs.example/diagram.png', bytes: Buffer.from('captured') }]), options(w, { fidelityMode: 'permissive' }));
    // stored after the capture, as an import of the source's current copy is
    const url = hosted('diagram-2.png').replace('1765180000000', String(Date.now() + 60_000));
    // a file of the same name the library held before the capture is someone else's picture, never this one
    const older = hosted('diagram.png');
    const { fetchImpl } = library({ [url.split('?')[0]]: Buffer.from('newer copy'), [older.split('?')[0]]: Buffer.from('an unrelated diagram') });
    expect((await recordHostedCopies(readManifest(w), [older], options(w, { fetchImpl, fidelityMode: 'permissive' })))[0].refused).toBe('stores none of the pictures waiting to be hosted (its bytes match no captured file)');
    const outcomes = await recordHostedCopies(readManifest(w), [url], options(w, { fetchImpl, fidelityMode: 'permissive' }));
    expect(outcomes).toEqual([{ url, recorded: 'https://docs.example/diagram.png' }]);
    expect(readManifest(w).entries[hashOf(m, 'https://docs.example/diagram.png')]).toMatchObject({ status: 'ingested', finalUrl: url, note: expect.stringMatching(/stores other bytes than were captured.*the source's current copy is hosted/) });
  });

  it('is safe to run twice: an address already recorded is said so, fetched no more and never refused', async () => {
    const w = workspace();
    const bytes = Buffer.from('the diagram');
    await ingestAssets(manifest(w, [{ url: 'https://docs.example/diagram.png', bytes }]), options(w));
    const url = hosted('diagram.png');
    const first = library({ [url.split('?')[0]]: bytes });
    await recordHostedCopies(readManifest(w), [url], options(w, { fetchImpl: first.fetchImpl }));
    const second = library({ [url.split('?')[0]]: bytes });
    expect(await recordHostedCopies(readManifest(w), [url], options(w, { fetchImpl: second.fetchImpl }))).toEqual([{ url, already: 'https://docs.example/diagram.png' }]);
    expect(second.fetched).toEqual([]);
  });
});

describe('provider names from before media-library', () => {
  it('reads dai-mcp and dai-api from a session or a pinned plan as media-library, and no longer offers them', () => {
    expect(currentProviderName('dai-mcp')).toBe('media-library');
    expect(currentProviderName('dai-api')).toBe('media-library');
    expect(currentProviderName('s3')).toBe('s3');
    expect(isRetiredProvider('dai-mcp')).toBe(true);
    expect(isRetiredProvider('media-library')).toBe(false);
  });
});
