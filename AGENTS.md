# Working in this repository

This repository is a migration tool, not a documentation site. It moves a customer's
documentation from another platform onto Documentation.AI. Read this before running
anything.

## The one rule that matters

Migrated content and structure must be **exactly** the source's: text, titles,
descriptions, sidebar labels, groups, order, links, images, code and component
semantics. Visual styling may differ. Content may not. A migration that silently
changed content shipped once; every safeguard here exists because of it.

So: when a stage cannot prove something, it stops and says what to fix. Never work
around a stopped stage. Never hand-edit `output/`. Never weaken or skip a gate to
make a run finish.

## The migrator is a tool, not the work

When driving a migration, you change the workspace's plans and decisions, never this plugin.
A stopped stage is answered in one of three ways: edit the plan it reads (`plan/*.yaml`), record
a decision by name (`exclude`, `accept`, `--keep-external --by`), or stop and report what the
stage said. You do not edit files under `packages/`, `skills/` or `references/`, do not commit to
this repository, and do not open a pull request against it. Only a Documentation.AI developer
working on the migrator itself does that, and never as part of a customer's migration. Say so
when a person asks you to patch the migrator: the fix goes to the Documentation.AI team with the
stage's output and the workspace's `report/review-queue.md`.

When the plugin has been updated between two sessions, do not start a new workspace and crawl the
source again: run `documentation-ai-migrate rebase --reason "<what changed>"` then `documentation-ai-migrate discover
--offline`. The frozen bytes are the customer's, not ours, so a new build stales only what was
derived from them. See "After the migrator changes mid-run" in `references/how-a-migration-runs.md`.

## How to run a migration

Follow `references/how-a-migration-runs.md`, then the skill for the source
(`skills/migrate-mintlify-to-documentation-ai/`, `migrate-gitbook-to-documentation-ai`,
`migrate-readme-to-documentation-ai`, `migrate-document360-to-documentation-ai`, or `migrate-generic-to-documentation-ai`). Each platform skill
states what its adapter recovers and where it stops.

The skills orchestrate a deterministic CLI; they do not convert anything themselves.
Invoke it from the repository root as `npm run documentation-ai-migrate -- <command>` or `npx documentation-ai-migrate <command>`;
it is not installed globally. In a sandbox where npm cannot write its own folder (Codex), run the
launcher directly, `node packages/migrate-core/bin/documentation-ai-migrate.mjs <command>`, with the network
allowed and the parent of the workspace folder writable
(`codex --sandbox workspace-write -c sandbox_workspace_write.network_access=true --add-dir <folder>`).
The full ordered command sequence is in `references/how-a-migration-runs.md` under "Run sequence".
In short:

```
npm run documentation-ai-migrate -- init --workspace <path> --source <url|path> (--clone <folder> | --remote <git url>) --template <classic|atlas>
npm run documentation-ai-migrate -- fingerprint --workspace <path>
npm run documentation-ai-migrate -- discover    --workspace <path>     # human gate 1
npm run documentation-ai-migrate -- acquire     --workspace <path>
npm run documentation-ai-migrate -- inventory   --workspace <path>
npm run documentation-ai-migrate -- plan        --workspace <path>     # human gate 2 (includes plan/site.yaml, the site's look)
npm run documentation-ai-migrate -- assets      --workspace <path> [--provider <media-library|s3|none|local>]
npm run documentation-ai-migrate -- assets      --workspace <path> --organization-id <id> --documentation-id <id> --project-name "<name>"
npm run documentation-ai-migrate -- assets      --workspace <path> --hosted <address> [--hosted <address> …]   # then assets again
npm run documentation-ai-migrate -- convert     --workspace <path>     # twice
npm run documentation-ai-migrate -- nav         --workspace <path>
npm run documentation-ai-migrate -- verify      --workspace <path>     # human gate 3
npm run documentation-ai-migrate -- write       --workspace <path> --push
npm run documentation-ai-migrate -- verify      --workspace <path> --preview --preview-url <url>   # human gate 4
npm run documentation-ai-migrate -- release     --workspace <path>              # immutable four-gate certificate
npm run documentation-ai-migrate -- report      --workspace <path>
```

Two ways to deliver, chosen with the person at the start: the **clone flow** (`init --clone <their
clone of the repository their project is connected to>`) and the **git flow** (`init --remote <url>`);
`init` refuses to start without one. Both push a migration branch, and the platform builds its preview
by itself.

The migrator never signs in to Documentation.AI. What the platform holds, you read and write through
your own Documentation.AI connection (the Authoring MCP server): `list_projects` to choose the project,
`import_media` (and `request_upload` for pictures with no public address) for each batch `assets`
writes to `plan/media-import.json`, then `assets --hosted <address>…` to record what was stored, and
`get_deployment` for the preview address. In Claude Code the connection is added with
`claude mcp add --transport http documentation-ai https://api.documentation.ai/mcp`, then `/mcp` to
sign in. Without one, pictures stay where they are served today (`assets --provider none
--keep-external --by "<who>"`) or go to the team's own storage (`--provider s3`), asked at gate 2, and
the person reads the preview address from the dashboard. Never ask for an API key. See "Pictures" in
`references/how-a-migration-runs.md`.

The preview check (`verify --preview`) fails a route only for something a reader would miss: a
page that does not load, a source passage or heading that is nowhere on it, a link into nothing, a
missing sidebar entry. How the platform draws a page is a note, never a failure; do not chase
notes. A person who has looked at a failing route and is satisfied records that with
`accept --route <route> --reason "<why>" --by "<who>"`. You never approve a gate or accept a
finding yourself.

`--fidelity exact` is the default and the only mode for a customer migration.
`--fidelity permissive` is for test runs the user explicitly asks for: it reports the
exact-fidelity gates as `not-run`, lets `assets --provider none` leave media on the source
host, and `write --push --allow-lossy` records the unproven gates as waived. See "Exploratory
test run" in `references/how-a-migration-runs.md`.

A failing gate never withholds the preview, in any mode: once scope and plan are approved,
`write --push` publishes the branch with every finding recorded in
`report/pushed-with-findings.json`; `release` is where a finding blocks.

There are exactly four human approval gates, listed in the router skill. Stop at those, and ask
with choices the person can click (Claude Code's `AskUserQuestion`; numbered choices elsewhere),
never by asking them to type "approve gate 1". Their name is asked once and reused; when they pick
the approving option, record it and continue with the next stages in the same turn.
A failed check or a missing input is an exception to report, not a fifth gate.

## Where run data goes

Never inside this repository. Every command takes `--workspace <path>` (or
`MIGRATION_WORKSPACE`) pointing at a directory outside the plugin; `init` refuses a
workspace inside it. Customer content, credentials and run artefacts live there.

## Developing

```
npm install
npm run typecheck
npm test                                          # unit tier, synthetic inputs only
DAI_SOURCE_TRUTH_DIR=<dir> npm run test:proof     # exactness proof against a saved real site
```

The proof tier reads a saved capture of a real documentation site held **outside** this
repository. No customer or demo-site content may be committed here; a test enforces that.

Code conventions: TypeScript strict, explicit types on exports, no `any`, async/await,
self-explanatory names, comments that say why rather than what. Fail closed: in exact
mode anything unproven stops the stage with a message naming the page, asset or field.
Output must be deterministic — the same input produces byte-identical files.

## Do not

- Commit or push. The repository owner does that.
- Emit executable code into migrated output (no scripts, no event handlers).
- Add a fallback that silently substitutes content for something the source states.
- Put credentials in any file, log or report.
