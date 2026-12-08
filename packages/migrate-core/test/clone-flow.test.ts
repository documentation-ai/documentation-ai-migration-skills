/**
 * The clone flow: someone migrating their own documentation has cloned the repository
 * Documentation.AI created for their project, and migrates into that clone.
 *
 * Nothing about it needs a Documentation.AI API key: their own git credentials push the branch, and
 * the platform builds a preview of a pushed branch by itself. Nor does it need the team's
 * vocabulary - a landing option, a list of allowed organisations - because they have named the one
 * repository they mean by cloning it. This drives the real CLI with every DAI_ and MIGRATION_
 * variable removed, against a local stand-in for the git host.
 */
import { describe, it, expect } from 'vitest';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const temp = (): string => mkdtempSync(join(tmpdir(), 'dai-clone-flow-'));
const git = (cwd: string, args: string[], env?: NodeJS.ProcessEnv): string => execFileSync('git', args, { cwd, env: env ?? process.env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();

describe('init names the repository the migration is delivered to', () => {
  it('refuses to start without --clone or --remote, naming the two flows', () => {
    const repo = fileURLToPath(new URL('../../../', import.meta.url));
    const root = temp(); const source = join(root, 'source'); mkdirSync(source);
    writeFileSync(join(source, 'README.md'), '# Welcome\n');
    const env = { ...Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^(DAI_|MIGRATION_)/.test(key))), MIGRATION_WORKSPACE: join(root, 'ws') };
    let said = '';
    try { execFileSync(process.execPath, [join(repo, 'node_modules/tsx/dist/cli.mjs'), join(repo, 'packages/migrate-core/src/cli.ts'), 'init', '--source', source, '--platform', 'gitbook'], { cwd: repo, env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }); }
    catch (error) { said = String((error as { stderr?: string }).stderr); }
    expect(said).toMatch(/the clone flow, --clone <folder>.*or the git flow, --remote <git url>/);
    expect(existsSync(join(root, 'ws', 'session.json'))).toBe(false);
  }, 60_000);
});

describe('migrating into your own clone, with no API key', () => {
  it('takes the remote from the clone, scopes the write to its organisation, builds the branch there and says where the preview URL comes from', () => {
    const repo = fileURLToPath(new URL('../../../', import.meta.url));
    const root = temp();
    const hosted = 'https://github.com/acme-docs/handbook.git';
    // a bare repository stands in for the git host; one global rule maps the hosted URL onto it for every git the CLI starts
    const bare = join(root, 'host.git'); const seed = join(root, 'seed'); const clone = join(root, 'handbook');
    const gitConfig = join(root, 'gitconfig');
    writeFileSync(gitConfig, `[url "file://${bare}"]\n\tinsteadOf = ${hosted}\n[user]\n\tname = Test\n\temail = test@example.com\n[init]\n\tdefaultBranch = main\n`);
    const gitEnv = { ...process.env, GIT_CONFIG_GLOBAL: gitConfig, GIT_CONFIG_NOSYSTEM: '1' };
    git(root, ['init', '--quiet', '--bare', bare], gitEnv);
    git(root, ['clone', '--quiet', bare, seed], gitEnv);
    writeFileSync(join(seed, 'documentation.json'), '{"name":"Handbook","navigation":{"pages":[]}}\n');
    git(seed, ['add', '-A'], gitEnv); git(seed, ['commit', '--quiet', '-m', 'quickstart'], gitEnv); git(seed, ['branch', '-M', 'main'], gitEnv); git(seed, ['push', '--quiet', '-u', 'origin', 'main'], gitEnv);
    git(bare, ['symbolic-ref', 'HEAD', 'refs/heads/main'], gitEnv);
    git(root, ['clone', '--quiet', hosted, clone], gitEnv);
    writeFileSync(join(clone, 'my-notes.txt'), 'uncommitted work in the clone\n');

    const source = join(root, 'source'); mkdirSync(source);
    writeFileSync(join(source, 'SUMMARY.md'), '# Table of contents\n\n* [Welcome](README.md)\n\n## Guides\n\n* [Install](install.md)\n');
    writeFileSync(join(source, 'README.md'), '# Welcome\n\nStart here, then read the guides.\n');
    writeFileSync(join(source, 'install.md'), '# Install\n\nRun the installer and follow it.\n');
    const workspace = join(root, 'ws');
    const env = { ...Object.fromEntries(Object.entries(gitEnv).filter(([key]) => !/^(DAI_|MIGRATION_|FIRECRAWL_|README_|R2_|AWS_)/.test(key))), MIGRATION_WORKSPACE: workspace };
    const cli = (...args: string[]): string => {
      try { return execFileSync(process.execPath, [join(repo, 'node_modules/tsx/dist/cli.mjs'), join(repo, 'packages/migrate-core/src/cli.ts'), ...args], { cwd: repo, env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }); }
      catch (error) { const failed = error as { stdout?: string; stderr?: string }; throw new Error(`documentation-ai-migrate ${args.join(' ')}\n${failed.stdout ?? ''}${failed.stderr ?? ''}`); }
    };

    // no --target, no --remote, no --allowed-orgs, no key
    const init = cli('init', '--source', source, '--platform', 'gitbook', '--clone', clone, '--template', 'atlas');
    expect(init).toContain('this migration may write only to github.com/acme-docs');
    expect(init).toContain('assets will use --provider media-library');
    const session = JSON.parse(readFileSync(join(workspace, 'session.json'), 'utf8')) as { target: Record<string, unknown> };
    expect(session.target).toMatchObject({ landing: 'customer-org', cloneDir: clone, repoRemote: hosted, pushAccessVerified: true, template: 'atlas' });
    expect(JSON.parse(readFileSync(join(workspace, 'plan', 'allowed-orgs.json'), 'utf8'))).toEqual(['github.com/acme-docs']);

    for (const [stage, ...rest] of [['discover'], ['approve', '--gate', '1', '--by', 'owner'], ['acquire'], ['inventory'], ['plan']]) cli(stage, ...rest);
    // pictures go into the project's media library, which the migrator never signs in to. A plan written
    // before it says dai-mcp, and keeps the hash gate 2 pinned: it is read as media-library, never rewritten
    const assetPlan = join(workspace, 'plan', 'assets.yaml');
    expect(readFileSync(assetPlan, 'utf8')).toContain('provider: media-library');
    writeFileSync(assetPlan, readFileSync(assetPlan, 'utf8').replace('provider: media-library', 'provider: dai-mcp'));
    cli('approve', '--gate', '2', '--by', 'owner');
    // on the command line the old name is refused, naming the new one; the project is recorded as the AI assistant's list_projects named it
    expect(() => cli('assets', '--provider', 'dai-mcp')).toThrow(/--provider dai-mcp is no longer offered[\s\S]*--provider media-library/);
    expect(() => cli('assets')).toThrow(/project these pictures go into is not recorded yet[\s\S]*call list_projects[\s\S]*assets --workspace .* --organization-id <id> --documentation-id <id> --project-name "<name>"/);
    expect(cli('assets', '--organization-id', 'org-1', '--documentation-id', 'doc-1', '--project-name', 'Handbook')).toContain('this migration\'s pictures go into "Handbook" (org-org-1/doc-doc-1)');
    expect(JSON.parse(readFileSync(join(workspace, 'session.json'), 'utf8')).target).toMatchObject({ organizationId: 'org-1', documentationId: 'doc-1', projectName: 'Handbook' });
    // the same project recorded again without its name keeps the name recorded before
    cli('assets', '--organization-id', 'org-1', '--documentation-id', 'doc-1');
    expect(JSON.parse(readFileSync(join(workspace, 'session.json'), 'utf8')).target.projectName).toBe('Handbook');
    // an address is recorded only when it is this project's and stores a captured picture's bytes: anything else exits 1, naming why
    expect(() => cli('assets', '--hosted', 'https://images.example/org-org-2/doc-doc-9/1-k-logo.png')).toThrow(/filed under org-org-2\/doc-doc-9, another project's folder[\s\S]*1 of 1 address\(es\) refused and not recorded/);
    for (const stage of ['convert', 'convert', 'nav']) cli(stage);
    // the theme chosen at init reached the site's settings
    expect(JSON.parse(readFileSync(join(workspace, 'output', 'documentation.json'), 'utf8'))).toMatchObject({ template: 'atlas' });
    try { cli('verify'); } catch { /* findings never withhold the branch; this run has no gate-3 approval yet */ }
    cli('approve', '--gate', '3', '--by', 'owner');

    const written = cli('write', '--push');
    expect(written).toMatch(/migration\/mig-[0-9a-f]+ at [0-9a-f]{8} \(pushed\)/);
    // the migrator does not look the preview address up: the message says where to read it and what to run next
    expect(written).toContain('call get_deployment, find the preview of migration/');
    expect(written).toContain('Deployments → Preview');
    expect(written).toContain('verify --workspace');
    const branch = /migration\/mig-[0-9a-f]+/.exec(written)![0];
    expect(git(bare, ['show', `${branch}:install.mdx`], gitEnv)).toContain('Run the installer and follow it.');
    // the clone itself is where the owner left it: same branch, their uncommitted file untouched
    expect(git(clone, ['branch', '--show-current'], gitEnv)).toBe('main');
    expect(readFileSync(join(clone, 'my-notes.txt'), 'utf8')).toBe('uncommitted work in the clone\n');
  }, 240_000);
});
