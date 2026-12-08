import { describe, it, expect } from 'vitest';
import { preflight, pushFix } from '../src/session/preflight.js';

const remote = (branches: string[], defaultBranch = 'main') => async () => ({ defaultBranch, branches });
const pushOk = async () => ({ ok: true, transport: 'https' as const, detail: 'push credentials accepted (dry run, nothing changed)' });
const base = { target: { landing: 'demo-org' as const, repoRemote: 'https://github.com/acme-docs/site.git' }, allowedRemoteOrgs: ['acme-docs'], probePush: pushOk };

describe('preflight: connection is settled at init', () => {
  it('passes for an allowed, reachable, pushable remote and records the deployment branch and the media library as the provider', async () => {
    const r = await preflight({ ...base, listRemote: remote(['main', 'feature']) });
    const byId = Object.fromEntries(r.checks.map((c) => [c.id, c]));
    expect(byId['remote-policy'].status).toBe('ok');
    expect(byId['remote-reachable'].status).toBe('ok');
    expect(byId['push-access'].status).toBe('ok');
    expect(byId['asset-provider'].detail).toMatch(/media-library.*own Documentation\.AI connection/);
    // the migrator never signs in to Documentation.AI, so there is no platform check to run or skip
    expect(r.checks.map((c) => c.id)).toEqual(['landing-option', 'remote-policy', 'remote-reachable', 'push-access', 'asset-provider']);
    expect(r.target).toMatchObject({ repoRemote: base.target.repoRemote, deploymentBranch: 'main', pushAccessVerified: true, assetProvider: 'media-library' });
    expect(r.checks.some((c) => c.status === 'fail')).toBe(false);
  });
  it('picks s3 when storage is configured', async () => {
    const s3 = await preflight({ ...base, s3Configured: true, listRemote: remote(['main']) });
    expect(s3.target.assetProvider).toBe('s3');
  });
  it('fails at init when the remote is readable but not pushable, and names the fix', async () => {
    const noCreds = async () => ({ ok: false, transport: 'https' as const, detail: "fatal: could not read Username for 'https://github.com': terminal prompts disabled", fix: pushFix('https', 'could not read Username') });
    const r = await preflight({ ...base, listRemote: remote(['main']), probePush: noCreds });
    const c = r.checks.find((x) => x.id === 'push-access')!;
    expect(c.status).toBe('fail');
    expect(c.detail).toMatch(/gh auth login/);
    expect(r.target.pushAccessVerified).toBe(false);
    expect(pushFix('ssh', 'Permission denied (publickey)')).toMatch(/SSH key is not registered/);
  });
  it('refuses a remote outside the allowlist before touching the network', async () => {
    let called = false;
    const r = await preflight({ ...base, target: { landing: 'demo-org', repoRemote: 'https://github.com/someone/personal.git' }, listRemote: async () => { called = true; return { branches: [] }; } });
    expect(r.checks.find((x) => x.id === 'remote-policy')!.status).toBe('fail');
    expect(called).toBe(false);
  });
});
