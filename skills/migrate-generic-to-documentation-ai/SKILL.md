---
name: migrate-generic-to-documentation-ai
description: Move any other documentation site onto Documentation.AI: a Markdown, MDX or HTML repository, a Docusaurus, Nextra, Fern or MadCap Flare project, an Oxygen WebHelp (DITA) site, or a live site found through its sitemap, sidebar and links. Use when asked to migrate, import or move documentation that is not Mintlify, GitBook, ReadMe or Document360, or when the platform is not known yet.
---

# Migrate any other site to Documentation.AI

## Start here

Read `references/how-a-migration-runs.md` first, in full. It carries what every migration shares: how to ask a person the four decisions (choices to click, never a sentence to type), the stages in order, the delivery flows, and what the migrator will not guess at. This skill adds only what is specific to these sources.

For sites with no export, API or source repo, or for platforms without a dedicated skill.

## A Fern repository

Use the repository (the folder holding `fern/docs.yml`), not the live site: `init --source <repo folder>` reads `docs.yml` and the version and product files it names.

- **Addresses are Fern's own.** Every page keeps the address Fern serves it at: a tab, section or page adds its title made a slug (lodash's kebabCase, so "SDKs" is `sd-ks`) unless it states `slug:`; `skip-slug: true` adds nothing; a page's frontmatter `slug` replaces the whole path below the version or product; a folder's pages are named after their files; the default version is served without its prefix (the prefixed address redirects). Tell the person at gate 1 when the tree shows an address they may not expect, such as `sd-ks`: it is the address their readers and links already use.
- **API reference.** Each `api:` section becomes a navigation group Documentation.AI fills with one page per endpoint from the same OpenAPI spec (found through `generators.yml`, in `fern/` or `fern/apis/<api-name>/`); endpoints Fern hides (`x-fern-ignore`, or an audience the section does not show) stay hidden. Every address Fern served an endpoint at redirects to the platform's page for it, so old API links keep working. `discover` names each section, its spec and its endpoint count: say so at gate 1. A section with no OpenAPI spec (a Fern Definition) is listed as missing; tell the person to export it with `fern export` and migrate that.
- **Redirects** in `docs.yml` carry over, wildcards included.
- **Components** convert by `mappings/fern.yaml` (callouts, tabs, cards, accordions, expandables, steps, code groups, frames, parameter fields). `<Code src>` and `<Markdown src>` are read as the file they include; `<CodeBlock title>` gives its title to the code block; a button is the link it opens. MDX comments are carried as written: no reader sees them, and some are not notes at all (Doc Detective runs its tests from `{/* test … */}` and `{/* step … */}` comments, so its pages keep working as tests).
- **Pictures** in the repository are read from it, including root paths (`/assets/x.png` is looked up under `fern/` first). They have no public address, so `assets` puts them in `<workspace>/upload` and lists them under `upload` in `plan/media-import.json`: you call `request_upload` through your Documentation.AI connection, the person drops the folder on that page once, and `assets --hosted` records each file by its content (see Pictures in `references/how-a-migration-runs.md`).
- **The look** (title, logo, favicon, accent colours, top-bar links) comes from `docs.yml`, never fetched from the live site.
- **Not migrated as pages:** `link:` entries or link tabs, which `discover` lists by name.
- **Never tell the person something carries over before `discover` has said so.** Read its notes and `inventory/platform-meta.json` (`openapi`, `redirects`) and report what they show.

## A site that builds its pages in the browser

Some live sites send a template and let their own script fill it in: the product's name, the sections a reader has, and code samples that appear only when a reader picks a language or an option. Fetched, such a page migrates without that text, and the exactness gates still pass, because they compare the migration with what was captured. Signs: `fingerprint` names `paymentz`, or a page's HTML as served lacks text the browser shows (compare `curl` with the page in a browser).

- **Read it through Chrome:** `discover --fetcher chrome`. Each page is rendered at a desktop width as its readers see it: what a reader can open is opened, every state of each choice box the profile names is recorded (each card brand × each language), and what stays hidden from every reader (another brand's section, a phone's copy of the tabs) is left out. `acquire` then reads the site the same way by itself, and refuses another fetcher. It needs Chrome or Chromium (`CHROME_PATH`).
- **Say at gate 1** which sections and sidebar groups the capture left out as hidden: they are the ones this site's readers never see.
- **Say at gate 2** what `inventory/rendered-capture.json` lists: how many choice boxes and states were recorded, and every hidden element left out with its text. A choice box becomes tabs (one per option of a drop-down list) holding a code group (one block per language tab, titled with the tab). A drop-down list with a single option is no choice and adds nothing; its label ("Mode:") is not carried.
- **Paymentz** (`--platform paymentz`) is a white-label engine: one site serves several brands, and the brand is the host the site is read at. Its profile reads the landing page's panels as sections, the sidebar's groups, and the sample boxes. Another engine whose samples work this way needs its own `choiceWidgets` in its profile; a capture stops, naming the page, when a box holds text outside its choices or more than 400 states.

## An Oxygen WebHelp site

`fingerprint` names `oxygen` for the static HTML that Oxygen publishes from DITA. A large site is often several publications on one host, each with its own sidebar; when the landing page links to them as tiles, each one becomes a tab.

- **Seed it at the landing page.** The tabs are read from its tiles, so a run seeded at one publication has that publication's sidebar only.
- **Child links are left out.** The list of subpages at the foot of a topic repeats the sidebar; say at gate 1 that the sidebar carries it.
- **Code samples** in neighbouring sections, one language each ("JavaScript Code Example", "Java Code Example"), become one code group with a tab per section, titled by the section's heading. A sample with text of its own beside the code stays a section.
- **Field tables** whose cells hold definition lists keep each term and value on its own line; a Markdown table cell cannot hold a list.

## A sample of a large live site

To show a customer some of their pages before a full migration, list those pages' addresses in a JSON file (`["https://…"]`) and run `discover --urls <file>`. Only those pages are read: no sitemap or link adds another. The sidebar keeps each page's own place, and `plan/tree.yaml` says `scope: partial`. A link to a page outside the list goes to the live site (`plan/urls.yaml` proposes `unmigratedLinks: source` for a sample). Say at gate 1 that it is a sample and how many pages it holds.

## Procedure
At every gate, ask the way the shared workflow says (`references/how-a-migration-runs.md`) says: a short summary, then choices the person can click, first option approves; on approval record it under the name they gave at the start and carry on with the next stages in the same turn. Never ask them to type "approve gate N".
1. `documentation-ai-migrate discover --url <site>` (with `--fetcher chrome` for a site that builds its pages in the browser) unions recursive sitemap indexes (including robots-declared and gzip maps), sidebar links, the recursive same-origin link graph, and Firecrawl `/map` when selected. Sidebar order wins; sitemap order is the fallback. Sitemap filenames may supply conservative group, locale, and version hints when the URL path does not. **Human gate 1/4:** review `inventory/sitemaps.json` and `plan/tree.yaml`; a sitemap is an inventory, not authoritative navigation.
2. `documentation-ai-migrate acquire --profile generic`: batch scrape of the confirmed list through Firecrawl (explicit settings) or the local fetcher; content-addressed cache; robots honoured unless `--customer-authorised`.
3. `documentation-ai-migrate inventory`: everything with a class or a non-standard tag is a component candidate; `details`, `iframe`, `video`, tables, code, images.
4. `documentation-ai-migrate plan`: `mappings/generic.yaml`, after the source platform's own table when it has one here (`mappings/fern.yaml`, `mappings/oxygen.yaml`); unknown clusters need review and are kept as a sanitised T7 fragment, flagged for a person, unless excluded or quarantined in the plan. **Human gate 2/4:** approve the complete conversion plan. Automatic T6 rule proposal is not implemented.
5. `assets` (pictures go into the project's media library through your own Documentation.AI connection: follow the steps it prints, as "Pictures" in `references/how-a-migration-runs.md` says) → `convert` twice → `nav` → local `verify` → **human gate 3/4** → `write --push` → `verify --preview --preview-url <url>` (the address from `get_deployment` on your Documentation.AI connection, or the dashboard) → **human gate 4/4** → `release` (writes the immutable cutover certificate) → `report`.
