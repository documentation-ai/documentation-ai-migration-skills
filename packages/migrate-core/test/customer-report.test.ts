/**
 * The customer report is the one artefact written for someone outside the team, and the half that
 * matters is what did *not* carry over. A migration that omits pages and reports only its successes
 * is worse than one that names them, because the customer finds out from a reader.
 *
 * So these tests are mostly about absence: every page the plan skipped, every block dropped, every
 * link still pointing at the old site and every check that did not pass has to reach the page, with
 * the reason recorded at the time — and a long list must say how much it is not showing.
 */
import { describe, it, expect } from 'vitest';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildCustomerReport, navigationSourceLanguage } from '../src/report/customer-data.js';
import { renderCustomerReportHtml } from '../src/report/customer-html.js';
import { writeSummary } from '../src/report/index.js';
import { GATE_LANGUAGE } from '../src/report/gate-language.js';
import { REQUIRED_RELEASE_GATE_IDS, type GateResult } from '../src/verify/gates.js';
import type { Session } from '../src/session/workspace.js';
import type { Tree, TreePage } from '../src/nav/tree.js';

const page = (id: string, extra: Partial<TreePage> = {}): TreePage => ({
  id, title: id, source: `${id}.md`, group: [], order: 0, oldPath: `/${id}`, migrate: true, reason: 'sidebar', ...extra,
});

const session = (extra: Partial<Session> = {}): Session => ({
  migrationId: 'mig-1', createdAt: '2026-09-15T00:00:00.000Z',
  source: { kind: 'url', location: 'https://docs.example.com', platform: 'gitbook' },
  target: { landing: 'customer-org', repoRemote: 'git@github.com:acme/docs.git', previewUrl: 'https://preview.example.com' },
  scope: 'full', customerAuthorisedCrawl: true, fidelityMode: 'exact',
  migrator: { gitSha: 'abc1234', dirty: false } as Session['migrator'],
  versions: { core: '0.1.0', contentContract: '1.4.0', parsers: {} },
  hashes: {}, stages: { write: { status: 'done', note: 'migration/mig-1' } },
  ...extra,
});

function workspace(build: (dir: string) => void = () => {}): string {
  const dir = mkdtempSync(join(tmpdir(), 'dai-customer-'));
  for (const sub of ['report', 'output', 'plan', 'quarantine']) mkdirSync(join(dir, sub), { recursive: true });
  build(dir);
  return dir;
}

const allPassing = (): GateResult[] => REQUIRED_RELEASE_GATE_IDS.map((id) => ({ id, status: 'pass' as const, detail: 'ok' }));

const build = (dir: string, tree: Partial<Tree>, gates: GateResult[], s = session()) =>
  buildCustomerReport({
    workspace: dir, session: s, gates, assets: 12, redirects: 4, generatedAt: '2026-09-15T10:00:00.000Z',
    tree: { scope: 'full', platform: 'gitbook', pages: [], ...tree },
  });

describe('what did not carry over', () => {
  it('names the interactive elements carried as standard components, first among the good-to-know lines', () => {
    const w = workspace((dir) => {
      mkdirSync(join(dir, 'plan'), { recursive: true });
      writeFileSync(join(dir, 'plan', 'component-plan.yaml'), 'components:\n  - cluster: paymentz/CodeGroup#1\n    count: 120\n    signature: { hash: a1, name: CodeGroup }\n    tier: T1\n    rule: paymentz/choice-code-group\n    status: auto\n  - cluster: paymentz/details#2\n    count: 7\n    signature: { hash: b2, name: details }\n    tier: T1\n    rule: paymentz/dialog\n    status: auto\n  - cluster: x/Weird#3\n    count: 9\n    signature: { hash: c3, name: Weird }\n    tier: T5\n    status: quarantined\n');
    });
    const report = build(w, {}, allPassing());
    const carried = report.shortfalls.find((shortfall) => shortfall.heading.includes('no custom component'))!;
    expect(carried.heading).toBe('127 interactive elements carried as standard Documentation.AI components, no custom component written');
    expect(carried.explanation).toContain('CodeGroup, Expandable');
    expect(carried.needsYou).toBe(false);
    expect(report.onePage.goodToKnow.join(' ')).not.toContain('custom');
    expect(report.onePage.howItWasDone.join(' ')).toContain('127 interactive elements from your old site (code samples with a language per tab, collapsible dialogs) now use standard Documentation.AI components');
    // a site that ships CSS of its own is told so
    writeFileSync(join(w, 'plan', 'site.yaml'), 'css: |\n  .dai-article { overflow-wrap: break-word; }\n');
    expect(build(w, {}, allPassing()).onePage.howItWasDone.at(-1)).toContain('This site already uses its own CSS for its look');
  });

  it('names every skipped page, grouped by the reason recorded at the time', () => {
    const report = build(workspace(), {
      pages: [
        page('a'),
        page('draft-one', { migrate: false, reason: 'unpublished in the source' }),
        page('draft-two', { migrate: false, reason: 'unpublished in the source' }),
        page('orphan', { migrate: false, reason: 'not placed by the table of contents' }),
      ],
    }, allPassing());

    const headings = report.shortfalls.map((shortfall) => shortfall.heading);
    expect(headings).toContain('2 pages not migrated — unpublished in the source');
    expect(headings).toContain('1 page not migrated — not placed by the table of contents');
    // The pages themselves, not just a count: a customer cannot act on "2 pages".
    const unpublished = report.shortfalls.find((shortfall) => shortfall.heading.includes('unpublished'))!;
    expect(unpublished.items).toEqual(['draft-one — /draft-one', 'draft-two — /draft-two']);
    expect(unpublished.needsYou).toBe(true);
  });

  it('says how many it is not showing rather than truncating in silence', () => {
    const many = Array.from({ length: 230 }, (_, index) => page(`p${index}`, { migrate: false, reason: 'out of scope' }));
    const report = build(workspace(), { pages: many }, allPassing());
    const shortfall = report.shortfalls[0];
    expect(shortfall.items).toHaveLength(200);
    expect(shortfall.more).toBe(30);
    expect(shortfall.summary).toBe('230 pages were left out (recorded reason: out of scope). Tell us if any of them should be on the new site.');
    expect(shortfall.examples).toEqual(['p0', 'p1', 'p2']);
    // the customer's page says it in one sentence, never quoting the recorded reason or listing a page
    expect(report.onePage.needsYou).toEqual(['230 pages were left out. Tell us if any of them should be on the new site.']);
    const html = renderCustomerReportHtml(report);
    expect(html).not.toContain('/p0');
    expect(html).not.toContain('out of scope');
  });

  it('reports links still pointing at pages left behind as needing a decision', () => {
    const dir = workspace((w) => writeFileSync(join(w, 'report', 'unmigrated-links.json'), JSON.stringify([
      { route: 'guides/install', url: 'https://docs.example.com/legacy/setup', target: 'https://docs.example.com/legacy/setup', knownSourcePage: true },
    ])));
    const gates = allPassing().map((gate) => (gate.id === 'unmigrated-links' ? { ...gate, status: 'fail' as const, count: 1 } : gate));
    const report = build(dir, { pages: [page('a')] }, gates);
    const links = report.shortfalls.find((shortfall) => shortfall.heading.includes('link'))!;
    expect(links.heading).toBe('1 link points at pages this migration does not include');
    expect(links.items[0]).toContain('/guides/install → https://docs.example.com/legacy/setup');
    expect(links.needsYou).toBe(true);
  });

  // a live source whose docs sit under /docs, beside the customer's own site
  const livePage = (id: string) => page(id, { source: `https://docs.example.com/docs/${id}`, oldPath: `/docs/${id}` });

  it('never makes a link to the site beside the docs a customer action: that site stays online', () => {
    const dir = workspace((w) => writeFileSync(join(w, 'report', 'unmigrated-links.json'), JSON.stringify([
      { route: 'guides/install', url: 'https://docs.example.com/pricing', target: 'https://docs.example.com/pricing', knownSourcePage: false },
    ])));
    const report = build(dir, { pages: [livePage('a')] }, allPassing());
    const links = report.shortfalls.find((shortfall) => shortfall.heading.includes('link'))!;
    expect(links).toMatchObject({ needsYou: false, teamOnly: true });
    expect(links.items).toEqual(['/guides/install → https://docs.example.com/pricing']);
    expect(report.onePage.needsYou).toEqual([]);
    expect(renderCustomerReportHtml(report)).not.toContain('pricing');
  });

  it('still asks about a kept link to a page left behind beside links to the customer\'s own site, whatever the check counted', () => {
    const dir = workspace((w) => writeFileSync(join(w, 'report', 'unmigrated-links.json'), JSON.stringify([
      { route: 'guides/install', url: 'https://docs.example.com/pricing', target: 'https://docs.example.com/pricing', knownSourcePage: false },
      { route: 'guides/install', url: '../../Default.htm', target: '../../Default.htm', knownSourcePage: true },
    ])));
    // the check counts only absolute links, so a relative one passes it with a count of 0
    const report = build(dir, { pages: [livePage('a')] }, allPassing().map((gate) => (gate.id === 'unmigrated-links' ? { ...gate, count: 0 } : gate)));
    const asked = report.shortfalls.find((shortfall) => shortfall.heading.includes('does not include'))!;
    expect(asked).toMatchObject({ needsYou: true, items: ['/guides/install → ../../Default.htm'] });
    expect(report.shortfalls.find((shortfall) => shortfall.heading.includes('your own site'))!.items).toEqual(['/guides/install → https://docs.example.com/pricing']);
    expect(report.onePage.needsYou).toEqual(['1 page your pages link to was not moved, so those links work only while your current site is online. Tell us whether to bring it across.']);
  });

  it('says left-out pages in the plain word for their reason, counting reasons that say the same thing together', () => {
    const report = build(workspace(), {
      pages: [
        page('a'),
        page('draft', { migrate: false, reason: 'unpublished in the source' }),
        page('empty-1', { migrate: false, reason: 'publishes no article' }),
        page('empty-2', { migrate: false, reason: 'states no title: publishes no article' }),
      ],
    }, allPassing());
    expect(report.onePage.needsYou[0]).toBe('3 pages were left out: 1 is an unpublished draft and 2 have no content of their own. Tell us if any of them should be on the new site.');
  });

  it('never calls a picture the host refused to send broken on the current site', () => {
    const dir = workspace((w) => writeFileSync(join(w, 'plan', 'scope-decisions.yaml'), [
      'excluded: []', 'substituted: []',
      'assets:', '  - url: https://cdn.example.com/flow.png', '    reason: 403 from the cdn', '    approvedBy: someone', '    approvedAt: 2026-09-16T00:00:00.000Z',
      'helpSystems: []', '',
    ].join('\n')));
    const report = build(dir, { pages: [page('a')] }, allPassing());
    expect(report.onePage.needsYou.join(' ')).not.toContain('already broken');
    expect(report.onePage.needsYou[0]).toContain('could not be fetched from your old site');
  });

  it('counts the notes it does not show rather than dropping them, and says pages not yet moved are being finished', () => {
    const dir = workspace((w) => {
      writeFileSync(join(w, 'report', 'lossy-dimensions.json'), '[{}]');
      writeFileSync(join(w, 'report', 'anchors.json'), '[{"needsShim":true}]');
      writeFileSync(join(w, 'report', 'unlisted-pages.json'), '[{"title":"Hidden","newPath":"misc/h"}]');
      writeFileSync(join(w, 'report', 'unplaced-pages.json'), '[]');
    });
    const report = build(dir, {
      pages: [page('a'), page('b'), page('gone', { migrate: false, reason: 'help system out of scope' })],
      unlistedPlacement: { approvedBy: 'someone', approvedAt: '2026-09-16' } as never,
      helpCenter: { container: 'Help', approvedBy: 'someone' } as never,
    }, allPassing(), session());
    // every change gets its own plain line; nothing is folded into a count
    expect(report.onePage.goodToKnow.length).toBeGreaterThanOrEqual(4);
    expect(report.onePage.goodToKnow.join(' ')).not.toMatch(/more small changes/);
    expect(report.onePage.howItWasDone[0]).toMatch(/^We took a copy of your current site/);
    expect(report.onePage.howItWasDone.at(-2)).toMatch(/ordinary Documentation\.AI pages/);
    expect(report.onePage.howItWasDone.at(-1)).toMatch(/custom components and your own CSS/);
    expect(report.onePage.verdict).toContain('0 of your 2 pages moved to Documentation.AI; we finish the rest with you before your new site goes live.');
  });

  it('fits on one or two pages: a verdict, four numbers, every action and note in plain words, and how the move was done', () => {
    const dir = workspace((w) => {
      writeFileSync(join(w, 'report', 'unlisted-pages.json'), JSON.stringify(Array.from({ length: 131 }, (_, index) => ({ title: `Hidden ${index}`, newPath: `misc/h${index}` }))));
      writeFileSync(join(w, 'report', 'unplaced-pages.json'), '[]');
      writeFileSync(join(w, 'output', 'a.mdx'), '---\ntitle: Getting started\n---\n');
      writeFileSync(join(w, 'plan', 'scope-decisions.yaml'), [
        'excluded:', ...['old-1', 'old-2', 'test'].map((id) => `  - pageId: ${id}\n    sourceId: https://docs.example.com/${id}\n    reason: decided\n    approvedBy: someone\n    approvedAt: 2026-09-16T00:00:00.000Z`),
        'substituted: []',
        'assets:', '  - url: https://cdn.example.com/flow.png', '    describe: flow diagram', '    reason: 403 on the live site; the address serves nothing', '    approvedBy: someone', '    approvedAt: 2026-09-16T00:00:00.000Z',
        'helpSystems: []', '',
      ].join('\n'));
      writeFileSync(join(w, 'plan', 'assets.json'), JSON.stringify({
        provider: 'none', keptExternal: { by: 'someone', at: '2026-09-16T00:00:00.000Z' }, byUrl: { 'https://cdn.example.com/flow.png': 'f', 'https://cdn.example.com/a.png': 'a' },
        entries: {
          f: { hash: 'f', sourceUrls: ['https://cdn.example.com/flow.png'], references: [{ kind: 'image', url: 'https://cdn.example.com/flow.png', page: { id: 'a', source: 'a.md' } }], status: 'kept-external', altMissing: 0, excluded: { reason: '403', approvedBy: 'someone' } },
          a: { hash: 'a', sourceUrls: ['https://cdn.example.com/a.png'], references: [{ kind: 'image', url: 'https://cdn.example.com/a.png', page: { id: 'a', source: 'a.md' } }], status: 'kept-external', altMissing: 0 },
        },
      }));
    });
    const report = build(dir, {
      pages: [
        page('a', { title: 'Getting started', newPath: 'a' }),
        page('old-1', { migrate: false, reason: '404 on the live site; listed only in a stale sitemap' }),
        page('old-2', { migrate: false, reason: '404 on the live site; listed only in a stale sitemap' }),
        page('test', { migrate: false, reason: 'Unfinished test landing page the source hides' }),
      ],
      unlistedPlacement: { approvedBy: 'someone', approvedAt: '2026-09-16' } as never,
    }, allPassing(), session({ stages: { acquire: { status: 'done', at: '2026-09-14T08:00:00.000Z' } } }));
    expect(report.onePage).toEqual({
      verdict: 'Your 1 page moved to Documentation.AI. Every page was checked against a copy of your current site.',
      numbers: { pagesMoved: 1, redirects: 4, pictures: 12, toDo: 2 },
      needsYou: [
        '1 picture is already broken on your current site (page “Getting started”); send it to us if you want it back.',
        'Your pictures still load from your current site. We move them to Documentation.AI before your current site is switched off, so keep it online until then.',
      ],
      goodToKnow: [
        '3 pages were left out: 2 no longer exist on your current site and 1 is an unfinished test page.',
        '131 pages your old menu hid now sit under their section.',
      ],
      howItWasDone: [
        'We took a copy of your current site and moved every page from that copy, keeping its words, headings, pictures, code samples and links as they are.',
        'Each moved page was then compared with the original, word for word, and the move was only released once every page matched and every link was checked.',
        'Every old web address points to the matching new page, so links people already have keep working (4 old links covered).',
        'Your pages are ordinary Documentation.AI pages: your team can edit any of them in the editor, with nothing special to learn or maintain.',
        'Documentation.AI also supports custom components and your own CSS, so anything beyond the standard components can be added later.',
      ],
      previewUrl: 'https://preview.example.com',
      capturedOn: '2026-09-14',
    });
    const html = renderCustomerReportHtml(report);
    for (const word of ['Appendix', 'operator', 'navigation tree', 'gate', 'exact mode', 'fidelity', 'check passed', '404', 'stale sitemap', 'cdn.example.com']) expect(html).not.toContain(word);
  });

  it('carries a failed check through with the gate\'s own words', () => {
    const gates = allPassing().map((gate) => gate.id === 'internal-links'
      ? { ...gate, status: 'fail' as const, detail: '3 links resolve to no written page', samples: ['/a → /missing'] }
      : gate);
    const report = build(workspace(), { pages: [page('a')] }, gates);
    const failed = report.shortfalls.find((shortfall) => shortfall.heading.includes('did not pass'))!;
    expect(failed.items[0]).toBe('Links between your pages resolve — 3 links resolve to no written page');
    expect(report.release.allowed).toBe(false);
  });

  it('states plainly that a permissive run proves nothing about fidelity', () => {
    const gates = allPassing().map((gate) => gate.id === 'source-content-exact'
      ? { ...gate, status: 'not-run' as const, detail: 'permissive mode; content fidelity is not certified' }
      : gate);
    const report = build(workspace(), { pages: [page('a')] }, gates, session({ fidelityMode: 'permissive' }));
    const notRun = report.shortfalls.find((shortfall) => shortfall.heading.includes('not run'))!;
    // Singular and plural both have to read as English: this is the customer's document.
    expect(notRun.heading).toBe('1 check was not run');
    expect(notRun.explanation).toContain('does not prove them either way');
    // A not-run check is never rendered as a pass.
    expect(report.checks.find((check) => check.id === 'source-content-exact')!.outcome).toBe('not-checked');
  });

  it('says so when nothing was left behind', () => {
    const report = build(workspace(), { pages: [page('a')], navigationSource: 'source-config' }, allPassing());
    expect(report.shortfalls).toEqual([]);
    expect(report.release.allowed).toBe(true);
    expect(renderCustomerReportHtml(report)).toContain('No decision is waiting on you');
  });
});

describe('a link the current site had already broken', () => {
  it('is said once as already broken, never as a page left behind', () => {
    const dir = workspace((w) => {
      writeFileSync(join(w, 'report', 'unmigrated-links.json'), JSON.stringify([
        { route: 'guides/install', url: 'https://docs.example.com/sdks/gone', target: 'https://docs.example.com/sdks/gone', knownSourcePage: false },
      ]));
      writeFileSync(join(w, 'report', 'inherited-broken-page-links.json'), JSON.stringify([{ from: 'guides/install', link: 'https://docs.example.com/sdks/gone' }]));
    });
    const report = build(dir, { pages: [page('a')] }, allPassing());
    expect(report.shortfalls.map((shortfall) => shortfall.heading)).toEqual(['1 link already broken on the current site']);
    expect(report.onePage.needsYou).toEqual([]);
    expect(report.onePage.goodToKnow).toEqual(['1 link was already broken on your current site and still is; your Documentation.AI contact has the list.']);
  });
});

describe('the page a customer reads', () => {
  const full = () => build(workspace(), {
    pages: [page('a'), page('b'), page('gone', { migrate: false, reason: 'unpublished in the source' })],
    navigationSource: 'source-config',
  }, allPassing());

  it('leads with the verdict in plain words', () => {
    expect(renderCustomerReportHtml(full())).toContain('Every page was checked against a copy of your current site.');
  });

  it('keeps checks off the customer\'s page: an open one is said once, plainly, and listed for the team', () => {
    const gates = allPassing().map((gate) => (gate.id === 'code-blocks-exact' ? { ...gate, status: 'fail' as const, detail: '2 code blocks changed' } : gate));
    const report = build(workspace(), { pages: [page('a')] }, gates);
    const html = renderCustomerReportHtml(report);
    expect(html).toContain('A few checks are still open; we finish them before your new site goes live.');
    // the verdict is not drawn in the colours of a pass
    expect(html).toContain('border-left: 3pt solid #9a5c12');
    expect(renderCustomerReportHtml(full())).toContain('border-left: 3pt solid #1b7552');
    expect(html).not.toContain('Code samples');
    for (const id of ['code-blocks-exact', 'source-content-exact', 'html-reconciliation', 'deterministic-rerun']) expect(html).not.toContain(id);
    // the team's summary keeps it in the run's own words
    expect(report.shortfalls.find((shortfall) => shortfall.heading.includes('did not pass'))).toMatchObject({ teamOnly: true });
  });

  it('escapes customer content rather than letting it become markup', () => {
    const report = build(workspace(), { pages: [page('a')] }, allPassing(), session({ source: { kind: 'url', location: 'https://docs.example.com/<script>alert(1)</script>', platform: 'gitbook' } }));
    const html = renderCustomerReportHtml(report);
    expect(html).toContain('&lt;script&gt;');
    expect(html).not.toContain('<script>alert(1)</script>');
  });

  it('is a standalone document that fetches nothing', () => {
    const html = renderCustomerReportHtml(full());
    expect(html.startsWith('<!doctype html>')).toBe(true);
    // Printed offline and forwarded as a file: an external reference would render as a blank.
    expect(html).not.toMatch(/<(?:link|script)\b/);
    expect(html).not.toMatch(/https?:\/\/(?!docs\.example|preview\.example)/);
  });

  it('declares a paper size, since its only output is a printed page', () => {
    expect(renderCustomerReportHtml(full())).toContain('@page { size: A4;');
  });
});

describe('the team\'s summary', () => {
  it('keeps every list and open check the customer\'s page leaves out', () => {
    const dir = workspace();
    const gates = allPassing().map((gate) => (gate.id === 'code-blocks-exact' ? { ...gate, status: 'fail' as const, detail: '2 code blocks changed' } : gate));
    const customer = build(dir, { pages: [page('a'), page('gone', { migrate: false, reason: 'unpublished in the source' })] }, gates);
    writeSummary(dir, { pages: 1, converted: 1, clusters: 0, assets: 0, gates, provenance: { fidelityMode: 'exact', migrator: session().migrator, quarantine: { exactFidelity: 0, blockedSnippet: 0, total: 0 } }, customer });
    const summary = readFileSync(join(dir, 'report', 'summary.md'), 'utf8');
    expect(summary).toContain('## Customer report detail');
    expect(summary).toContain('- gone — /gone');
    expect(summary).toContain('(code-blocks-exact): 2 code blocks changed');
  });
});

describe('the gate vocabulary', () => {
  it('covers every gate that can block a release', () => {
    // A gate with no sentence falls back to its raw id, which is exactly what must not be shown.
    const missing = REQUIRED_RELEASE_GATE_IDS.filter((id) => !GATE_LANGUAGE[id]);
    expect(missing).toEqual([]);
  });

  it('describes inferred navigation as inferred', () => {
    expect(navigationSourceLanguage('url-path')).toContain('inferred');
    expect(navigationSourceLanguage('sitemap-hint')).toContain('inferred');
    expect(navigationSourceLanguage('source-config')).not.toContain('inferred');
    expect(navigationSourceLanguage(undefined)).toBeUndefined();
  });
});

describe('a report the customer can read without alarm', () => {
  it('prints no link targets or page addresses, only counts and plain sentences', () => {
    const dir = workspace((w) => {
      writeFileSync(join(w, 'report', 'unmigrated-links.json'), JSON.stringify([
        { route: 'guides/install', url: 'https://docs.example.com/legacy/setup', knownSourcePage: true },
        { route: 'guides/install', url: 'https://docs.example.com/legacy/other', knownSourcePage: true },
      ]));
      writeFileSync(join(w, 'plan', 'urls.yaml'), 'mode: preserve\nscope: full\nunmigratedLinks: source\npages: []\n');
    });
    const report = build(dir, { pages: [page('a')] }, allPassing());
    const links = report.shortfalls.find((shortfall) => shortfall.heading.includes('link'))!;
    // counted by the page that holds them, and not a decision once the old site is agreed to stay up
    expect(links.heading).toBe('1 page links to content outside this migration');
    expect(links.needsYou).toBe(false);
    expect(renderCustomerReportHtml(report)).not.toContain('docs.example.com/legacy');
  });

  it('says pages the old sidebar never listed were added to the sidebar when they were', () => {
    const dir = workspace((w) => writeFileSync(join(w, 'report', 'unlisted-pages.json'), JSON.stringify([{ title: 'Orphan', newPath: 'misc/orphan' }])));
    const report = build(dir, { pages: [page('a')], unlistedPlacement: { approvedBy: 'someone', approvedAt: '2026-09-16' } as never }, allPassing());
    const unlisted = report.shortfalls.find((shortfall) => shortfall.heading.includes('sidebar'))!;
    expect(unlisted.heading).toContain('now added to the sidebar');
    expect(unlisted.needsYou).toBe(false);
  });
});

describe('pages already agreed to be left out', () => {
  it('are reported as agreed, not as a new question', () => {
    const dir = workspace((w) => writeFileSync(join(w, 'plan', 'scope-decisions.yaml'),
      'excluded:\n  - pageId: gone\n    sourceId: https://docs.example.com/gone\n    reason: separate help system\n    approvedBy: someone\n    approvedAt: 2026-09-16T00:00:00.000Z\nsubstituted: []\nhelpSystems: []\n'));
    const report = build(dir, { pages: [page('a'), page('gone', { migrate: false, reason: 'help system out of scope' })] }, allPassing());
    const skipped = report.shortfalls.find((shortfall) => shortfall.heading.includes('not migrated'))!;
    expect(skipped.heading).toBe('1 page not migrated — help system out of scope');
    expect(skipped.summary).toContain('as agreed');
    expect(skipped.needsYou).toBe(false);
    expect(skipped.explanation).toContain('as agreed');
  });
});
