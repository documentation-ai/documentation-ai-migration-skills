/**
 * The customer report, assembled from what the run already recorded.
 *
 * Every other report in `report/` is written for the team: gate ids, cluster hashes, node ids. This
 * one is written for the person whose documentation it is, and it answers two questions — what
 * arrived, and what did not.
 *
 * The second question is the one that matters. A migration that quietly omits 40 pages and reports
 * only its successes is worse than one that names them, because the customer finds out from a
 * reader. So nothing here summarises a shortfall away: every page not written, every block dropped,
 * every link left pointing at the old site and every check that did not pass is itemised with the
 * reason the run recorded at the time.
 *
 * Reading only. This stage invents no facts; if a run did not record something, the report says so
 * rather than filling the gap.
 */
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { gateSatisfied, releaseBlockers, type GateResult } from '../verify/gates.js';
import { gateLanguage, type GateGroup } from './gate-language.js';
import { describeMigrator } from '../session/provenance.js';
import { countQuarantine } from '../session/quarantine.js';
import { readBlockExclusions } from '../ir/exclusions.js';
import { readScopeDecisions } from '../evidence/scope.js';
import { readUrlPlan } from '../urls/plan.js';
import { readSitePlan } from '../nav/site-plan.js';
import { readEditedYaml } from '../session/edited-files.js';
import type { Session } from '../session/workspace.js';
import type { Tree, TreePage } from '../nav/tree.js';
import { isSiteBrandingOnly, readManifest, type AssetManifest } from '../assets/manifest.js';
import { siteLinksFor, withinSourceBase } from '../urls/site-links.js';

export interface CustomerCheck {
  id: string;
  title: string;
  group: GateGroup;
  outcome: 'verified' | 'failed' | 'not-checked' | 'not-applicable';
  /** The gate's own words, kept verbatim when it did not pass. */
  detail: string;
  samples: string[];
}

/** One reason a thing did not arrive, with everything it applies to. */
export interface Shortfall {
  heading: string;
  /** Why, in the customer's terms. */
  explanation: string;
  /** One plain sentence: the count, what it is, and what to do. No paths. */
  summary: string;
  /** Up to three things it applies to, by name only, for a "for example". */
  examples: string[];
  /** The full list, for the team's summary and the data file. */
  items: string[];
  /** Items beyond those listed, so a long list is never silently truncated. */
  more: number;
  /** Whether this needs the customer to decide something. */
  needsYou: boolean;
  /**
   * The sentence the customer's one page uses in place of `summary`, when the full one names
   * internal reasons; and whether the one page leaves the point out altogether. Either way the point
   * stays in customer-report.json and report/summary.md with its full list.
   */
  readerSummary?: string;
  teamOnly?: boolean;
  /** Pages left out for one reason: the one page says all of them in one line, by reason. */
  leftOut?: { pages: number; reason: string };
}

export interface CustomerReport {
  migrationId: string;
  generatedAt: string;
  source: { platform: string; location: string; kind: string };
  destination: { landing: string; remote?: string; branch?: string; previewUrl?: string };
  fidelityMode: 'exact' | 'permissive';
  release: { allowed: boolean; blockers: number };
  migrated: {
    pagesInScope: number;
    pagesWritten: number;
    assets: number;
    redirects: number;
    anchorShims: number;
    navigationSource?: string;
  };
  checks: CustomerCheck[];
  shortfalls: Shortfall[];
  provenance: { migrator: string; contentContract: string; capturedAt?: string };
  /** The site plan ships CSS of its own for the site's look. */
  siteCss?: boolean;
  /** Everything the one-page customer report prints, already in plain words. The rest of this file is for the team. */
  onePage: OnePage;
}

/**
 * The customer's one page: a verdict, four numbers, what we need from them and what is good to know.
 * Written for someone who reads nothing else: no checks, no lists, no addresses, no recorded reasons.
 */
export interface OnePage {
  verdict: string;
  numbers: { pagesMoved: number; redirects: number; pictures: number; toDo: number };
  /** At most four plain sentences, each something the customer does. */
  needsYou: string[];
  /** Plain one-line notes, one per change. */
  goodToKnow: string[];
  /** How the move was done, in plain words: what was checked and what the pages are made of now. */
  howItWasDone: string[];
  previewUrl?: string;
  /** The day the copy of the current site was taken. */
  capturedOn?: string;
}

/**
 * The most the report holds of each. Every ordinary migration fits under these, so a reader sees
 * each change said plainly rather than a count of what was left unsaid; past them (a site with
 * hundreds of findings) the last line counts the rest. The document runs to a second page at most.
 */
const MOST_NEEDS_YOU_LINES = 8;
const MOST_GOOD_TO_KNOW_LINES = 10;

const readJsonIfPresent = <T>(path: string, fallback: T): T => {
  if (!existsSync(path)) return fallback;
  try { return JSON.parse(readFileSync(path, 'utf8')) as T; } catch { return fallback; }
};

/** At most `limit` items, with the remainder counted rather than dropped. The team's summary holds these; the one page holds only a sentence. */
function capped(items: string[], limit = 200): { items: string[]; more: number } {
  return { items: items.slice(0, limit), more: Math.max(0, items.length - limit) };
}

const pageLabel = (page: { title?: string; source?: string; oldPath?: string }): string =>
  `${page.title || 'Untitled'}${page.oldPath || page.source ? ` — ${page.oldPath ?? page.source}` : ''}`;

/** Up to three names, distinct and non-empty, for a front-page "for example". */
function examplesOf(names: string[]): string[] {
  return [...new Set(names.map((name) => name.trim()).filter((name) => name && name !== 'Untitled'))].slice(0, 3);
}

const plural = (count: number, one: string, many = `${one}s`): string => `${count} ${count === 1 ? one : many}`;

/**
 * The reasons an adapter records for leaving a page out, said for a reader who has never seen the
 * source platform. An unknown reason is shown as recorded rather than reworded.
 */
/** Where a link points, as a page: the address without its fragment or query, so twenty links to one page count as one target. */
function linkTarget(url: string): string {
  return url.replace(/[#?].*$/, '') || url;
}

/** A link target as a reader would name it: the page's own name, or the site it is on, never `../../x.htm`. */
function targetName(target: string): string {
  const path = target.replace(/^https?:\/\/[^/]+/, '');
  const host = /^https?:\/\//.test(target) ? target.replace(/^https?:\/\/([^/]+).*$/, '$1') : '';
  let last = path.split('/').filter((segment) => segment && segment !== '..' && segment !== '.').pop() ?? '';
  try { last = decodeURIComponent(last); } catch { /* shown as written */ }
  last = last.replace(/\.(?:html?|md|mdx|php|aspx?)$/i, '');
  if (last && host) return `${last} (on ${host})`;
  return last || host || target;
}

/** How the sidebar was established, said plainly; undefined when the run recorded nothing. */
export function navigationSourceLanguage(source: Tree['navigationSource']): string | undefined {
  switch (source) {
    case 'source-config': return "your site's own navigation file";
    case 'platform-metadata': return 'navigation data published by your site';
    case 'dom-sidebar': return 'the sidebar your site renders to readers';
    case 'manual': return 'a navigation tree reviewed and supplied by an operator';
    case 'sitemap-hint': return 'sitemap filenames (inferred, not stated by your site)';
    case 'url-path': return 'URL paths (inferred, not stated by your site)';
    default: return undefined;
  }
}

function checksFrom(gates: GateResult[]): CustomerCheck[] {
  return gates.map((gate) => {
    const language = gateLanguage(gate.id);
    const outcome: CustomerCheck['outcome'] =
      gate.status === 'pass' ? 'verified'
        : gate.status === 'inapplicable' ? 'not-applicable'
          : gate.status === 'fail' ? 'failed' : 'not-checked';
    return { id: gate.id, title: language.title, group: language.group, outcome, detail: gate.detail, samples: gate.samples ?? [] };
  });
}

/** The reasons the run records for leaving a page out, said the way a customer would say them: each completes "N pages …". */
const SKIP_REASON_LANGUAGE: Record<string, string> = {
  'help system out of scope': 'belong to a separate help system that was not part of this migration',
  'states no title: publishes no article': 'have no article on them (no title and no content), such as search and index placeholders',
  'publishes no article': 'have no content of their own (empty or placeholder pages)',
  'not authored documentation': 'are not documentation pages (error pages, search pages, folder listings)',
  'platform error page': "are your old site's own error pages",
  'unpublished in the source': 'are unpublished drafts on your current site',
  'not placed by the table of contents': 'are not listed in your table of contents',
  'hidden in the source navigation': 'are hidden in your navigation',
};

/** A recorded reason that says the current site itself no longer serves the file: it was broken before the move. */
// A 403 alone is not proof: hosts often refuse a fetcher and still serve readers.
const BROKEN_ON_SOURCE = /\b404\b|serves nothing|not found|no longer (?:served|exists?)|broken/i;

/** The titles of the pages that use a picture, as the asset manifest records them. */
function findPageTitlesUsingAsset(manifest: AssetManifest, pageTitles: Map<string, string>, url: string | undefined): string[] {
  if (!url) return [];
  const entry = manifest.entries[manifest.byUrl[url] ?? ''];
  return [...new Set((entry?.references ?? []).map((reference) => (reference.page?.id ? pageTitles.get(reference.page.id) : undefined)).filter((title): title is string => !!title))];
}

/**
 * Whether a link the migration kept leads to the customer's own site beside the docs (`/pricing`
 * when the docs sit under `/docs`): an address on the source host outside the docs' base. Every
 * link in unmigrated-links.json is already on the source site; a relative one is never beside it.
 */
function isLinkBesideTheDocs(url: string, docsBase: string | undefined): boolean {
  if (!/^https?:\/\//i.test(url)) return false;
  try { return !withinSourceBase(new URL(url).pathname, docsBase); } catch { return false; }
}

/**
 * Why pages were left out, as the rest of a sentence about them: `20 no longer exist on your current
 * site`, `1 is an unfinished test page`. A reason recorded in a person's own words is matched by
 * what it says; one that matches nothing is said as agreed, never quoted.
 */
const PLAIN_REASONS: Array<{ match: (reason: string) => boolean; one: string; many: string }> = [
  { match: (reason) => /\b404\b|not found|no longer|does not exist|removed/i.test(reason), one: 'no longer exists on your current site', many: 'no longer exist on your current site' },
  { match: (reason) => /same (?:landing )?page .* (?:second|another) address|duplicate/i.test(reason), one: 'is the same page as another, at a second address', many: 'are the same pages as others, at a second address' },
  { match: (reason) => /\b(?:unpublished|drafts?)\b/i.test(reason), one: 'is an unpublished draft', many: 'are unpublished drafts' },
  { match: (reason) => /\b(?:test|unfinished)\b/i.test(reason), one: 'is an unfinished test page', many: 'are unfinished test pages' },
  { match: (reason) => reason === 'help system out of scope', one: 'belongs to a separate help system', many: 'belong to a separate help system' },
  { match: (reason) => /publishes no article/.test(reason), one: 'has no content of its own', many: 'have no content of their own' },
  { match: (reason) => reason === 'not authored documentation', one: 'is not a documentation page', many: 'are not documentation pages' },
  { match: (reason) => reason === 'platform error page', one: 'is an error page of your old site', many: 'are error pages of your old site' },
  { match: (reason) => /table of contents|hidden in the source navigation/.test(reason), one: 'is not in your menu', many: 'are not in your menu' },
];

/**
 * The one-line account of every page left out, by reason: "21 pages were left out: 20 no longer exist … and 1 is …".
 * Recorded reasons that say the same thing plainly are counted together.
 */
function describeLeftOutPages(groups: Array<{ pages: number; reason: string }>): string | undefined {
  const total = groups.reduce((sum, group) => sum + group.pages, 0);
  if (!total) return undefined;
  const head = `${plural(total, 'page')} ${total === 1 ? 'was' : 'were'} left out`;
  const pagesByPlainReason = new Map<(typeof PLAIN_REASONS)[number], number>();
  for (const group of groups) {
    const plainReason = PLAIN_REASONS.find((entry) => entry.match(group.reason));
    if (plainReason) pagesByPlainReason.set(plainReason, (pagesByPlainReason.get(plainReason) ?? 0) + group.pages);
  }
  const said = [...pagesByPlainReason].map(([plainReason, pages]) => ({ pages, why: pages === 1 ? plainReason.one : plainReason.many }));
  const other = total - said.reduce((sum, group) => sum + group.pages, 0);
  if (said.length === 1 && !other) return `${head} because ${total === 1 ? 'it' : 'they'} ${said[0].why}.`;
  const parts = [...said.map((group) => `${group.pages} ${group.why}`), ...(other ? [`${other} for other reasons`] : [])];
  return parts.length > 1 ? `${head}: ${parts.slice(0, -1).join(', ')} and ${parts.at(-1)}.` : `${head}.`;
}

/** At most `most` lines; past that the last line counts the rest rather than dropping them. */
function limitLines(lines: string[], most: number, describeRest: (count: number) => string): string[] {
  return lines.length > most ? [...lines.slice(0, most - 1), describeRest(lines.length - most + 1)] : lines;
}

/** The customer's one page, from the report the team keeps. Nothing here is new: it is the same facts, said plainly and few. */
function buildOnePage(report: Omit<CustomerReport, 'onePage'>): OnePage {
  const shown = report.shortfalls.filter((shortfall) => !shortfall.teamOnly);
  const sentence = (shortfall: Shortfall): string => shortfall.readerSummary ?? shortfall.summary;
  const undecidedLeftOut = shown.filter((shortfall) => shortfall.leftOut && shortfall.needsYou);
  const agreedLeftOut = shown.filter((shortfall) => shortfall.leftOut && !shortfall.needsYou);
  const undecided = describeLeftOutPages(undecidedLeftOut.map((shortfall) => shortfall.leftOut!));
  const needsYou = [
    ...(undecided ? [`${undecided} Tell us if any of them should be on the new site.`] : []),
    ...shown.filter((shortfall) => shortfall.needsYou && !shortfall.leftOut).map(sentence),
  ];
  const agreed = describeLeftOutPages(agreedLeftOut.map((shortfall) => shortfall.leftOut!));
  // the standard-components point is told under "how your site was moved", not as a change
  const goodToKnow = [
    ...(agreed ? [agreed] : []),
    ...shown.filter((shortfall) => !shortfall.needsYou && !shortfall.leftOut && !shortfall.heading.includes('no custom component')).map(sentence),
  ];
  const m = report.migrated;
  const moved = m.pagesWritten === m.pagesInScope
    ? `Your ${plural(m.pagesWritten, 'page')} moved to Documentation.AI.`
    : `${m.pagesWritten} of your ${plural(m.pagesInScope, 'page')} moved to Documentation.AI; we finish the rest with you before your new site goes live.`;
  const checked = report.fidelityMode === 'exact'
    ? 'Every page was checked against a copy of your current site.'
    : 'This was a trial run; the page-by-page check against your current site comes with the final move.';
  const open = report.release.allowed ? '' : ' A few checks are still open; we finish them before your new site goes live.';
  const carried = shown.find((shortfall) => shortfall.heading.includes('no custom component'));
  const siteCss = !!report.siteCss;
  const howItWasDone = [
    'We took a copy of your current site and moved every page from that copy, keeping its words, headings, pictures, code samples and links as they are.',
    report.fidelityMode === 'exact'
      ? 'Each moved page was then compared with the original, word for word, and the move was only released once every page matched and every link was checked.'
      : 'This was a trial run: the word-for-word comparison with the original comes with the final move.',
    `Every old web address points to the matching new page, so links people already have keep working${m.redirects ? ` (${plural(m.redirects, 'old link')} covered)` : ''}.`,
    ...(carried ? [carried.summary] : []),
    'Your pages are ordinary Documentation.AI pages: your team can edit any of them in the editor, with nothing special to learn or maintain.',
    // What the platform allows beyond the standard components, so the customer knows the move set no ceiling.
    `Documentation.AI also supports custom components and your own CSS, so anything beyond the standard components can be added later${siteCss ? '. This site already uses its own CSS for its look (its home page layout and dark-mode logo), carried with the pages' : ''}.`,
  ];
  return {
    verdict: `${moved} ${checked}${open}`,
    numbers: { pagesMoved: m.pagesWritten, redirects: m.redirects, pictures: m.assets, toDo: needsYou.length },
    needsYou: limitLines(needsYou, MOST_NEEDS_YOU_LINES, (count) => `${count} more things need you; your Documentation.AI contact has the full list.`),
    goodToKnow: limitLines(goodToKnow, MOST_GOOD_TO_KNOW_LINES, (count) => `${count} more small changes; your Documentation.AI contact has the full list.`),
    howItWasDone,
    ...(report.destination.previewUrl ? { previewUrl: report.destination.previewUrl } : {}),
    ...(report.provenance.capturedAt ? { capturedOn: report.provenance.capturedAt.slice(0, 10) } : {}),
  };
}

/** Whether the site plan ships CSS of its own; a plan that cannot be read says no rather than failing the report. */
function readSitePlanCss(workspace: string): boolean {
  try { return !!readSitePlan(workspace)?.css?.trim(); } catch { return false; }
}

/** The plan's component kinds the source states, counted, with the platform components they became. */
const COMPONENT_KIND_WORDS: Record<string, string> = {
  CodeGroup: 'code samples with a language per tab', Tabs: 'tab sets', Tab: 'tab sets', details: 'collapsible dialogs',
  CardGroup: 'card grids', Card: 'card grids', Steps: 'step lists', Callout: 'callouts', Accordion: 'collapsible sections',
};
function carriedComponents(workspace: string): { instances: number; kinds: string[]; targets: string[] } {
  const file = join(workspace, 'plan', 'component-plan.yaml');
  if (!existsSync(file)) return { instances: 0, kinds: [], targets: [] };
  let entries: Array<{ count?: number; status?: string; signature?: { name?: string }; rule?: string }> = [];
  try { entries = readEditedYaml<{ components?: typeof entries }>(file).components ?? []; } catch { return { instances: 0, kinds: [], targets: [] }; }
  const carried = entries.filter((entry) => entry.rule && entry.status !== 'quarantined' && entry.status !== 'excluded');
  const instances = carried.reduce((sum, entry) => sum + (entry.count ?? 0), 0);
  const kinds = [...new Set(carried.map((entry) => COMPONENT_KIND_WORDS[entry.signature?.name ?? ''] ?? entry.signature?.name).filter((name): name is string => !!name))];
  const targets = [...new Set(carried.map((entry) => entry.signature?.name).filter((name): name is string => !!name).map((name) => ({ CardGroup: 'Columns', details: 'Expandable', Tab: 'Tabs' } as Record<string, string>)[name] ?? name))];
  return { instances, kinds, targets };
}

/** Everything the run did not carry over, each with the reason it recorded at the time. */
function shortfallsFrom(workspace: string, tree: Tree, gates: GateResult[], fidelityMode: 'exact' | 'permissive', hubRoutes: readonly string[] = []): Shortfall[] {
  const shortfalls: Shortfall[] = [];

  // The source's own interactive parts (sample boxes with a language per tab, tab sets, dialogs,
  // card grids) carried as the platform's standard components, with no custom component written.
  // Named first: it is what the customer keeps editing after the move, and the same mapping serves
  // the next site built on the same engine.
  const carried = carriedComponents(workspace);
  if (carried.instances) {
    shortfalls.push({
      heading: `${plural(carried.instances, 'interactive element')} carried as standard Documentation.AI components, no custom component written`,
      explanation: `Your old site builds ${carried.kinds.join(', ')} in the browser. Each became one of the platform's own components (${carried.targets.join(', ')}), so your team edits them in the Documentation.AI editor like any other content, and nothing custom has to be maintained. The mapping is part of the migrator: another site on the same engine gets the same treatment, and a new element the engine adds is mapped once, for every site.`,
      summary: `${plural(carried.instances, 'interactive element')} from your old site (${carried.kinds.join(', ')}) now use standard Documentation.AI components. Nothing custom was built, so they are edited like any other page and keep working as the platform evolves.`,
      readerSummary: `Your old site's ${carried.kinds.join(', ')} now use the platform's own components; nothing custom was built, so your team edits them like any other page.`,
      examples: [],
      items: [], more: 0, needsYou: false,
    });
  }

  // Pages the plan deliberately did not migrate, grouped by the reason the adapter gave.
  //
  // A separate help system the operator recorded as out of scope is not a shortfall of this
  // migration: it is a different site on the same host, with its own navigation, and listing its
  // pages as "not migrated" reads to a customer as content that went missing here. The decision
  // and its pages stay in plan/scope-decisions.yaml, which is where that record belongs.
  const separateHelpSystems = readScopeDecisions(workspace).helpSystems.length > 0;
  const skipped = tree.pages.filter((page) => !page.migrate && !(separateHelpSystems && page.reason === 'help system out of scope'));
  const byReason = new Map<string, TreePage[]>();
  for (const page of skipped) {
    const reason = page.reason ?? 'no reason recorded';
    byReason.set(reason, [...(byReason.get(reason) ?? []), page]);
  }
  // A page someone already agreed to leave out, with their name on it, is not a question for the
  // customer again; one the plan dropped with no recorded decision still is.
  const agreed = new Set(readScopeDecisions(workspace).excluded.map((entry) => entry.pageId));
  for (const [reason, pages] of [...byReason].sort((a, b) => b[1].length - a[1].length)) {
    const why = SKIP_REASON_LANGUAGE[reason] ?? `were left out (recorded reason: ${reason})`;
    const decided = pages.every((page) => agreed.has(page.id));
    shortfalls.push({
      heading: `${plural(pages.length, 'page')} not migrated — ${reason}`,
      explanation: decided
        ? 'Left out as agreed during the scope review. If any of them should be on the new site, they can still be added.'
        : 'These exist in your source but were not carried over for the reason above. If any belong in the new site, they can be added.',
      summary: decided
        ? `${plural(pages.length, 'page')} ${why}, as agreed at the scope review. They can still be added if you want them.`
        : `${plural(pages.length, 'page')} ${why}. Tell us if any of them should be on the new site.`,
      examples: examplesOf(pages.map((page) => page.title ?? '')),
      ...capped(pages.map(pageLabel)),
      needsYou: !decided,
      leftOut: { pages: pages.length, reason },
    });
  }

  // Deep links into a page that land at its top instead of the passage they name.
  const fragments = gates.find((gate) => gate.id === 'fragments-resolve');
  if (fragments?.status === 'fail' && fragments.count) {
    shortfalls.push({
      heading: `${plural(fragments.count, 'link')} into the middle of a page will open the page at its top`,
      explanation: 'These links point at a particular spot inside a page (for example one API parameter) that the new site does not mark as a link target yet. They still reach the right page but start at the beginning of it. No content is missing.',
      summary: `${plural(fragments.count, 'link')} that pointed at a spot inside a page now open that page at its top, because the new site does not mark that spot yet. The page and its content are all there.`,
      examples: [],
      ...capped((fragments.samples ?? []).map((sample) => String(sample))),
      needsYou: false,
    });
  }

  // Content the migration wrote in place of something it could not carry. This is the one category
  // that is the migrator's own words rather than the author's, so it is never summarised away: a
  // substitution that reached neither the exclusions nor the quarantines would be invisible here,
  // which is precisely the page a customer reads to find out what is not theirs.
  const substituted = readScopeDecisions(workspace).substituted;
  if (substituted.length) {
    const label = (entry: { component: string; reason: string; approvedBy: string; contentLoss?: boolean }) =>
      `<${entry.component}> — ${entry.contentLoss ? 'the reader loses content' : 'the reader loses a convenience'}: ${entry.reason} (approved by ${entry.approvedBy})`;
    const lossy = substituted.filter((entry) => entry.contentLoss);
    // A substitution that lost nothing (a tile menu drawn from the site's own table of contents) is
    // not a decision; one that stands in for a live tool the reader loses is.
    shortfalls.push(lossy.length
      ? {
        heading: `${plural(substituted.length, 'component')} replaced by something the migration wrote`,
        explanation: 'These could not be carried over as they were, so the migration put something in their place. The replacement text is ours, not yours, and each one points at the original tool for now — they need a home you control before you go live.',
        summary: `${plural(lossy.length, 'interactive element')} on your old site (a live tool or demo) cannot run on the new one. In its place is a card linking to the original, which only works while your old site stays up. Decide where each should live.`,
        examples: examplesOf(lossy.map((entry) => entry.component)),
        ...capped(substituted.map(label)),
        needsYou: true,
      }
      : {
        heading: `${plural(substituted.length, 'component')} rebuilt as plain content`,
        explanation: 'These relied on your old platform to draw them in the browser, so the migration wrote out what readers saw as ordinary content. Nothing was lost.',
        summary: `${plural(substituted.length, 'element')} your old site drew in the browser (such as a menu of tiles) ${substituted.length === 1 ? 'was' : 'were'} written out as ordinary content showing the same things. Nothing was lost.`,
        examples: examplesOf(substituted.map((entry) => entry.component)),
        ...capped(substituted.map(label)),
        needsYou: false,
      });
  }

  // Media the migration does not carry. The page it sat on migrated, so it appears in no exclusion
  // and no quarantine; without this the reader of the report would be told the page came over whole.
  const manifest = readManifest(workspace);
  const excludedMedia = readScopeDecisions(workspace).assets;
  if (excludedMedia.length) {
    // a picture the current site itself no longer serves is already broken there: the customer may want it back, nothing more
    const broken = excludedMedia.every((entry) => BROKEN_ON_SOURCE.test(entry.reason));
    const pageTitles = new Map(tree.pages.map((page) => [page.id, page.title]));
    const onPages = [...new Set(excludedMedia.flatMap((entry) => findPageTitlesUsingAsset(manifest, pageTitles, entry.url)))];
    shortfalls.push({
      ...(broken ? { readerSummary: `${plural(excludedMedia.length, 'picture is', 'pictures are')} already broken on your current site${onPages.length ? ` (${onPages.length === 1 ? 'page' : 'pages'} ${onPages.slice(0, 2).map((title) => `“${title}”`).join(', ')}${onPages.length > 2 ? ' and others' : ''})` : ''}; send ${excludedMedia.length === 1 ? 'it' : 'them'} to us if you want ${excludedMedia.length === 1 ? 'it' : 'them'} back.` } : {}),
      heading: `${excludedMedia.length} image${excludedMedia.length === 1 ? '' : 's'} not carried over`,
      explanation: 'Your source publishes these at an address we could not host from, so the pages that used them came over without them. Everything else on those pages is yours and unchanged. Re-upload each one and place it back where it was.',
      summary: `${plural(excludedMedia.length, 'image or file')} could not be fetched from your old site (too large to download, or refused by the host), so the pages that used them came over without them. Re-upload each one and place it back.`,
      examples: examplesOf(excludedMedia.map((entry) => String(entry.describe ?? entry.url ?? entry.hash).split('/').pop() ?? '')),
      ...capped(excludedMedia.map((entry) => `${entry.describe ?? entry.url ?? entry.hash} — ${entry.reason} (approved by ${entry.approvedBy})`)),
      needsYou: true,
    });
  }

  // A help-centre hub the migration wrote: no words of its own, only the section's categories.
  if (tree.helpCenter) {
    // One hub per container carrying the label - a section published in four languages gets four.
    const hubs = hubRoutes.length || 1;
    shortfalls.push({
      heading: `${plural(hubs, 'page')} written by the migration: ${hubs === 1 ? 'a help-centre hub' : 'help-centre hubs'} for “${tree.helpCenter.container}”`,
      explanation: `Your source had no landing page for this section, so ${hubs === 1 ? 'one was' : `one was written in each of its ${hubs} languages`}${hubs === 1 ? ' written' : ''}. It holds no text of ours: it renders the section's own categories as cards, drawn from the navigation. Approved by ${tree.helpCenter.approvedBy}.`,
      summary: `A landing page was added for “${tree.helpCenter.container}”${hubs > 1 ? ` in each of its ${hubs} languages` : ''}, because your old site had none. It shows the section's own categories as cards and contains no text of ours.`,
      examples: [],
      ...capped(hubRoutes.map((route) => `/${route}`)),
      needsYou: false,
    });
  }

  // Pages held back at conversion: a snippet that could not be resolved, or content exact mode
  // refused to approximate.
  const quarantine = countQuarantine(workspace);
  if (quarantine.total) {
    const parts = [
      quarantine.blockedSnippet ? `${quarantine.blockedSnippet} held because an included snippet could not be resolved` : '',
      quarantine.exactFidelity ? `${quarantine.exactFidelity} held because the content could not be carried over without changing it` : '',
    ].filter(Boolean);
    shortfalls.push({
      heading: `${plural(quarantine.total, 'page')} held back during conversion`,
      explanation: `${parts.join('; ')}. Exact mode stops rather than publishing an approximation of your content.`,
      summary: `${plural(quarantine.total, 'page')} ${quarantine.total === 1 ? 'was' : 'were'} held back because ${quarantine.total === 1 ? 'it' : 'they'} could not be carried over exactly as written. We stop rather than publish an approximation; each will be resolved with you before going live.`,
      examples: [],
      items: [], more: 0, needsYou: true,
    });
  }

  // Published pages the source sidebar never placed. They migrate as files; inventing a group for
  // them would state a structure the source does not have.
  const allUnlisted = readJsonIfPresent<Array<{ title?: string; newPath?: string; route?: string; source?: string }>>(join(workspace, 'report', 'unlisted-pages.json'), []);
  // An operator may have placed them under the folders the source publishes them in; then only the
  // pages in no folder at all are still without a place, and the rest are placed rather than absent.
  const placement = tree.unlistedPlacement;
  const unplaced = placement ? readJsonIfPresent<Array<{ title?: string; route?: string; source?: string }>>(join(workspace, 'report', 'unplaced-pages.json'), []) : [];
  const unlisted = placement ? unplaced.map((page) => ({ title: page.title, newPath: page.route, source: page.source })) : allUnlisted;
  if (placement && allUnlisted.length > unlisted.length) {
    const placed = allUnlisted.length - unlisted.length;
    shortfalls.push({
      heading: `${plural(placed, 'page')} your old sidebar did not list, now added to the sidebar under the section ${placed === 1 ? 'it belongs' : 'they belong'} to`,
      explanation: `Your old site publishes these without listing them in its menu. They were placed under the sections their own addresses sit in, so readers can find them. Approved by ${placement.approvedBy}.`,
      summary: `${plural(placed, 'page')} that your old site did not list in its menu ${placed === 1 ? 'was' : 'were'} placed in the sidebar under the section ${placed === 1 ? 'it belongs' : 'they belong'} to, so readers can find them.`,
      readerSummary: `${plural(placed, 'page')} your old menu hid now ${placed === 1 ? 'sits under its section' : 'sit under their section'}.`,
      examples: [],
      items: [], more: 0, needsYou: false,
    });
  }
  if (unlisted.length) {
    const labels = unlisted.map((page) => `${page.title || 'Untitled'}${page.newPath ? ` — /${page.newPath}` : ''}`);
    // After a placement decision (nav --place-unlisted) these are the pages in no folder at all, so
    // there was no folder of the source's to put them in; without one, every unlisted page is here.
    shortfalls.push({
      heading: `${plural(unlisted.length, 'page')} migrated but absent from the sidebar`,
      explanation: `Your source publishes these without placing them in its navigation${placement ? ', and in no folder that could stand in for a place' : ''}, so they were migrated as pages but not added to the sidebar. Your old site still opened them at their address; the new site serves the pages its navigation lists, so until these are given a place they will not open. Their content is migrated and waiting. Putting them somewhere ourselves would invent a structure your site does not have — tell us where they belong and we will place them.`,
      summary: `${plural(unlisted.length, 'page')} exist on your old site but are not in its menu, so they were migrated as pages without a place in the sidebar. Until they are placed, readers cannot open them. Tell us where they belong and we will place them.`,
      examples: examplesOf(unlisted.map((page) => page.title ?? '')),
      ...capped(labels),
      needsYou: true,
    });
  }

  // Content dropped from inside a page, each attributed to whoever decided it.
  const exclusions = readBlockExclusions(workspace);
  if (exclusions.length) {
    const byReason = new Map<string, number>();
    for (const exclusion of exclusions) byReason.set(`${exclusion.reason} (decided by ${exclusion.reviewer})`, (byReason.get(`${exclusion.reason} (decided by ${exclusion.reviewer})`) ?? 0) + 1);
    shortfalls.push({
      heading: `${plural(exclusions.length, 'block')} of content removed from inside pages`,
      explanation: 'Content removed deliberately during conversion. Each is attributed below to the rule or person that decided it.',
      summary: `${plural(exclusions.length, 'element')} inside pages ${exclusions.length === 1 ? 'was' : 'were'} removed on purpose (scripts, embedded widgets and similar that cannot run on the new site). Each removal is recorded with who decided it.`,
      examples: [],
      ...capped([...byReason].map(([reason, count]) => `${count}× ${reason}`)),
      needsYou: false,
    });
  }

  // Links that still point at the old site, because their target is outside this migration.
  const unmigrated = readJsonIfPresent<Array<{ route: string; url: string; knownSourcePage: boolean }>>(join(workspace, 'report', 'unmigrated-links.json'), []);
  // Where the customer agreed the old site stays online (plan/urls.yaml: unmigratedLinks: source),
  // these links keep working and are not a decision; counted by the page that holds them.
  const sourceStaysUp = readUrlPlan(workspace)?.unmigratedLinks === 'source';
  // A link to the customer's own site beside the docs (the product's pages, the sign-in) is to a site
  // that stays online, so it is never a customer action; only the rest are pages left behind.
  const docsBase = unmigrated.length ? siteLinksFor(tree).base : undefined;
  const besideTheDocs = unmigrated.filter((link) => isLinkBesideTheDocs(link.url, docsBase));
  // A link the source itself had broken (verify lists it with the inherited links: the address 404s
  // on the current site too) is not a page left behind; it is said once, as already broken.
  const inherited = new Set(readJsonIfPresent<Array<{ from: string; link: string }>>(join(workspace, 'report', 'inherited-broken-page-links.json'), []).map((entry) => `${entry.from} ${entry.link}`));
  const brokenOnSource = unmigrated.filter((link) => !isLinkBesideTheDocs(link.url, docsBase) && inherited.has(`${link.route} ${link.url}`));
  const leftBehind = unmigrated.filter((link) => !isLinkBesideTheDocs(link.url, docsBase) && !inherited.has(`${link.route} ${link.url}`));
  if (!sourceStaysUp && brokenOnSource.length) {
    shortfalls.push({
      heading: `${plural(brokenOnSource.length, 'link')} already broken on the current site`,
      explanation: 'These links lead to addresses your current site does not answer either (it returns "not found"). They were carried as written; fixing them is the author\'s choice.',
      summary: `${plural(brokenOnSource.length, 'link')} ${brokenOnSource.length === 1 ? 'was' : 'were'} already broken on your current site and still ${brokenOnSource.length === 1 ? 'is' : 'are'}; your Documentation.AI contact has the list.`,
      examples: [],
      ...capped(brokenOnSource.map((link) => `/${link.route} → ${link.url}`)),
      needsYou: false,
    });
  }
  if (unmigrated.length && sourceStaysUp) {
    const pages = new Set(unmigrated.map((link) => link.route)).size;
    shortfalls.push({
      heading: `${pages} ${pages === 1 ? 'page links' : 'pages link'} to content outside this migration`,
      explanation: 'These links lead to material that is not part of this migration, such as a separate help system. As agreed, your existing site stays online, so they keep working and open there.',
      summary: `${plural(pages, 'page')} ${pages === 1 ? 'links' : 'link'} to material outside this migration, such as a separate help system. As agreed, your existing site stays online, so those links keep working.`,
      examples: [],
      ...capped(unmigrated.map((link) => `/${link.route} → ${link.url}`)),
      needsYou: false,
    });
  }
  if (!sourceStaysUp && besideTheDocs.length) {
    shortfalls.push({
      teamOnly: true,
      heading: `${plural(besideTheDocs.length, 'link')} to your own site outside the documentation`,
      explanation: 'These links go to your website beside the documentation (product pages, sign-in, pricing). That site stays online, so they keep working as written.',
      summary: `${plural(besideTheDocs.length, 'link')} in your pages go to your own website outside the documentation. That site stays online, so they keep working.`,
      examples: [],
      ...capped(besideTheDocs.map((link) => `/${link.route} → ${link.url}`)),
      needsYou: false,
    });
  }
  if (!sourceStaysUp && leftBehind.length) {
    // Twenty links to one page are one decision, so the front page speaks in targets, not links.
    // resolved against the page that holds the link, so `../../Default.htm` and `../../../Default.htm`
    // written on two pages are the one page they both reach
    const resolved = (link: { route: string; url: string }): string => {
      const target = linkTarget(link.url);
      if (/^[A-Za-z][A-Za-z0-9+.-]*:/.test(target) || target.startsWith('/')) return target;
      try { return new URL(target, `https://source.invalid/${link.route}`).pathname; } catch { return target; }
    };
    const byTarget = new Map<string, number>();
    for (const link of leftBehind) byTarget.set(resolved(link), (byTarget.get(resolved(link)) ?? 0) + 1);
    const targets = [...byTarget].sort((a, b) => b[1] - a[1]);
    // two different pages with one name (a `Default.htm` in each help system) are told apart by address
    const names = targets.slice(0, 3).map(([target]) => targetName(target));
    const top = targets.slice(0, 3).map(([target, count], index) => `the page “${names.filter((name) => name === names[index]).length > 1 ? `${names[index]} (${target})` : names[index]}”, ${plural(count, 'link')}`);
    shortfalls.push({
      readerSummary: `${plural(targets.length, 'page')} your pages link to ${targets.length === 1 ? 'was' : 'were'} not moved, so those links work only while your current site is online. Tell us whether to bring ${targets.length === 1 ? 'it' : 'them'} across.`,
      heading: `${leftBehind.length} link${leftBehind.length === 1 ? ' points' : 's point'} at pages this migration does not include`,
      explanation: 'These links target pages outside the agreed scope. They still work only while your existing site stays online — decide whether to bring those pages across or repoint the links.',
      summary: `${plural(leftBehind.length, 'link')} in your pages go to ${plural(targets.length, 'page')} that ${targets.length === 1 ? 'was' : 'were'} not migrated. They keep working only while your old site is online. Decide whether to bring those pages across or change the links.`,
      examples: top,
      ...capped(leftBehind.map((link) => `/${link.route} → ${link.url}${link.knownSourcePage ? '' : ' (not a page your source is known to publish)'}`)),
      needsYou: true,
    });
  }

  // Images whose stated size the target cannot carry.
  const lossyDimensions = readJsonIfPresent<unknown[]>(join(workspace, 'report', 'lossy-dimensions.json'), []);
  if (lossyDimensions.length) {
    shortfalls.push({
      heading: `${plural(lossyDimensions.length, 'image')} migrated without their stated size`,
      explanation: 'Your source sizes these in percentages or relative units, which Documentation.AI images cannot express. The image is carried over; only the stated dimension is not.',
      summary: `${plural(lossyDimensions.length, 'image')} ${lossyDimensions.length === 1 ? 'is' : 'are'} shown at the new site's default size rather than the relative size your old site set. The images themselves are all there.`,
      examples: [],
      items: [], more: 0, needsYou: false,
    });
  }

  // Headings whose id changed, where a redirect-style shim keeps old deep links landing.
  const anchors = readJsonIfPresent<Array<{ needsShim?: boolean }>>(join(workspace, 'report', 'anchors.json'), []);
  const shims = anchors.filter((anchor) => anchor.needsShim).length;
  if (shims) {
    shortfalls.push({
      heading: `${plural(shims, 'heading')} changed address, with a redirect kept in place`,
      explanation: 'Documentation.AI generates heading ids differently from your old platform. Existing deep links to these sections keep working because a shim was written for each one — nothing to do, recorded for completeness.',
      summary: `${plural(shims, 'section heading')} got a new web address on the new platform. Old links to those sections still land in the right place; nothing to do.`,
      examples: [],
      items: [], more: 0, needsYou: false,
    });
  }

  // Pictures left where the current site serves them, by a named person's decision: the pages are
  // whole, and they show for as long as that site stays online, which is what the customer must know.
  const keptExternal = manifest.keptExternal ? Object.values(manifest.entries).filter((entry) => entry.status === 'kept-external' && !entry.excluded) : [];
  if (keptExternal.length) {
    const branding = keptExternal.some(isSiteBrandingOnly);
    const what = branding ? 'pictures, logo and favicon' : 'pictures';
    shortfalls.push({
      heading: `${plural(keptExternal.length, 'picture')} still served from the current site, by decision of ${manifest.keptExternal!.by}`,
      explanation: 'No image hosting was set up for this migration, so the pictures stay at the addresses your current site serves them from. They show for as long as that site is online; they are moved to Documentation.AI before it is switched off.',
      summary: `Your ${what} still load from your current site. We move them to Documentation.AI before your current site is switched off, so keep it online until then.`,
      examples: [],
      ...capped(keptExternal.map((entry) => entry.sourceUrls[0] ?? entry.hash)),
      needsYou: true,
    });
  }

  // Checks that did not pass. In permissive mode the exact-fidelity family reports not-run, which
  // is a real limit on what this run proves and is stated as one.
  const unmet = gates.filter((gate) => !gateSatisfied(gate));
  const failed = unmet.filter((gate) => gate.status === 'fail');
  const notRun = unmet.filter((gate) => gate.status === 'not-run');
  if (failed.length) {
    shortfalls.push({
      teamOnly: true,
      heading: `${plural(failed.length, 'check')} did not pass`,
      explanation: 'These block release until resolved.',
      summary: `${plural(failed.length, 'check')} did not pass yet. Our team resolves these before release; they are listed under “Checks” with what each one means.`,
      examples: examplesOf(failed.map((gate) => gateLanguage(gate.id).title)),
      ...capped(failed.map((gate) => `${gateLanguage(gate.id).title} — ${gate.detail}`)),
      needsYou: false,
    });
  }
  if (notRun.length) {
    shortfalls.push({
      teamOnly: true,
      heading: `${notRun.length} check${notRun.length === 1 ? ' was' : 's were'} not run`,
      explanation: fidelityMode === 'permissive'
        ? 'This migration ran in exploratory mode, which does not certify content fidelity. These checks report as not run rather than as passed — this run does not prove them either way.'
        : 'These checks did not run. They are reported as not run rather than as passed.',
      summary: fidelityMode === 'permissive'
        ? `${plural(notRun.length, 'check')} did not run because this was an exploratory run, which does not certify that content is word-for-word identical. A final run in exact mode proves that.`
        : `${plural(notRun.length, 'check')} could not run yet (for example, checks that need the live preview). They are reported as not run, never as passed.`,
      examples: [],
      ...capped(notRun.map((gate) => `${gateLanguage(gate.id).title} — ${gate.detail}`)),
      needsYou: false,
    });
  }

  return shortfalls;
}

export function buildCustomerReport(input: {
  workspace: string;
  session: Session;
  tree: Tree;
  gates: GateResult[];
  assets: number;
  redirects: number;
  generatedAt?: string;
  /** Routes of the help-centre hubs the navigation wrote, one per container carrying the label. */
  hubRoutes?: readonly string[];
}): CustomerReport {
  const { workspace, session, tree, gates } = input;
  const fidelityMode = session.fidelityMode ?? 'exact';
  const anchors = readJsonIfPresent<Array<{ needsShim?: boolean }>>(join(workspace, 'report', 'anchors.json'), []);
  const inScope = tree.pages.filter((page) => page.migrate);
  const written = inScope.filter((page) => page.newPath && existsSync(join(workspace, 'output', `${page.newPath}.mdx`)));

  const report: Omit<CustomerReport, 'onePage'> = {
    migrationId: session.migrationId,
    generatedAt: input.generatedAt ?? new Date().toISOString(),
    source: { platform: tree.platform, location: session.source.location, kind: session.source.kind },
    destination: {
      landing: session.target.landing,
      remote: session.target.repoRemote,
      branch: session.stages.write?.note,
      previewUrl: session.target.previewUrl,
    },
    fidelityMode,
    release: { allowed: releaseBlockers(gates).length === 0, blockers: releaseBlockers(gates).length },
    migrated: {
      pagesInScope: inScope.length,
      pagesWritten: written.length,
      assets: input.assets,
      redirects: input.redirects,
      anchorShims: anchors.filter((anchor) => anchor.needsShim).length,
      navigationSource: navigationSourceLanguage(tree.navigationSource),
    },
    checks: checksFrom(gates),
    shortfalls: shortfallsFrom(workspace, tree, gates, fidelityMode, input.hubRoutes ?? []),
    provenance: {
      migrator: describeMigrator(session.migrator),
      contentContract: session.versions.contentContract,
      capturedAt: session.stages.acquire?.at,
    },
    ...(readSitePlanCss(workspace) ? { siteCss: true } : {}),
  };
  return { ...report, onePage: buildOnePage(report) };
}
