/**
 * A repository for `init --remote` to deliver to, with no network: a bare repository stands in for
 * the git host, and one global rule maps the hosted address onto it for every git the CLI starts.
 * init refuses to start without the repository a migration is delivered to, and proves push access
 * with a dry run, so a test that drives the real CLI names this one.
 */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

export function localGitRemote(): { remote: string; env: { GIT_CONFIG_GLOBAL: string; GIT_CONFIG_NOSYSTEM: string } } {
  const root = mkdtempSync(join(tmpdir(), 'dai-git-host-'));
  const remote = 'https://github.com/acme-docs/handbook.git';
  const bare = join(root, 'host.git');
  const config = join(root, 'gitconfig');
  writeFileSync(config, `[url "file://${bare}"]\n\tinsteadOf = ${remote}\n[user]\n\tname = Test\n\temail = test@example.com\n[init]\n\tdefaultBranch = main\n`);
  const env = { GIT_CONFIG_GLOBAL: config, GIT_CONFIG_NOSYSTEM: '1' };
  execFileSync('git', ['init', '--quiet', '--bare', bare], { env: { ...process.env, ...env }, stdio: 'ignore' });
  return { remote, env };
}
