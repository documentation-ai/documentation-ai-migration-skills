/**
 * Pages a site publishes but never names in its sidebar. The renderer serves only routes the
 * navigation names, so an operator may place them - and where they go has to be the source's own
 * structure, not a shape invented here. A site that states languages above its content is the case
 * that proves it: a group pushed in beside languages is not representable at all.
 */
import { describe, it, expect } from 'vitest';
import { buildNavigation, type SourceNavigationNode, type TreePage } from '../src/nav/tree.js';

const page = (id: string, route: string, group: string[], title = id): TreePage =>
  ({ id, title, group, order: 0, migrate: true, newPath: route, source: `https://site.test/${route}` } as unknown as TreePage);

/** en and fr, each a language holding one tab of two groups, exactly as a Mintlify site states it. */
const listed: TreePage[] = [
  page('a', 'docs/deploy/vercel', ['docs', 'deploy']),
  page('b', 'docs/deploy/gitlab', ['docs', 'deploy']),
  page('c', 'docs/guides/start', ['docs', 'guides']),
  page('d', 'docs/fr/deploy/vercel', ['docs', 'fr', 'deploy']),
  page('e', 'docs/fr/guides/start', ['docs', 'fr', 'guides']),
];
const sourceNavigation: SourceNavigationNode[] = [
  { type: 'group', kind: 'language', label: 'en', children: [
    { type: 'group', kind: 'tab', label: 'Documentation', children: [
      { type: 'group', label: 'Deploy', children: [{ type: 'page', pageId: 'a' }, { type: 'page', pageId: 'b' }] },
      { type: 'group', label: 'Guides', children: [{ type: 'page', pageId: 'c' }] },
    ] },
  ] },
  { type: 'group', kind: 'language', label: 'fr', children: [
    { type: 'group', kind: 'tab', label: 'Documentation', children: [
      { type: 'group', label: 'Déployer', children: [{ type: 'page', pageId: 'd' }] },
      { type: 'group', label: 'Guides', children: [{ type: 'page', pageId: 'e' }] },
    ] },
  ] },
] as unknown as SourceNavigationNode[];

const build = (extra: TreePage[]) => buildNavigation([...listed, ...extra], { sourceNavigation, placeUnlisted: true });
const routesUnder = (node: unknown, out: string[] = []): string[] => {
  if (Array.isArray(node)) { for (const item of node) routesUnder(item, out); return out; }
  if (!node || typeof node !== 'object') return out;
  const record = node as Record<string, unknown>;
  if (typeof record.path === 'string') out.push(record.path);
  for (const value of Object.values(record)) if (Array.isArray(value)) routesUnder(value, out);
  return out;
};
const languages = (navigation: Record<string, unknown>) => (navigation as { languages: Array<Record<string, unknown>> }).languages;
const tabsOf = (navigation: Record<string, unknown>, language: string) =>
  (languages(navigation).find((entry) => entry.language === language)!.tabs as Array<Record<string, unknown>>);

describe('placing pages the sidebar never named', () => {
  it('puts a page in the container the source already publishes its folder in', () => {
    const { navigation } = build([page('x', 'docs/deploy/render', ['docs', 'deploy'])]);
    const deploy = (tabsOf(navigation, 'en')[0].groups as Array<Record<string, unknown>>).find((group) => group.group === 'Deploy')!;
    expect(routesUnder(deploy)).toContain('docs/deploy/render');
    expect(tabsOf(navigation, 'en')).toHaveLength(1);
  });

  it('keeps a page in its own language rather than beside the languages, which cannot be represented', () => {
    const { navigation } = build([page('x', 'docs/fr/deploy/render', ['docs', 'fr', 'deploy'])]);
    expect(routesUnder(languages(navigation).find((entry) => entry.language === 'fr'))).toContain('docs/fr/deploy/render');
    expect(routesUnder(languages(navigation).find((entry) => entry.language === 'en'))).not.toContain('docs/fr/deploy/render');
  });

  it('opens a section the sidebar has no container for as a container of its own, at the level that holds one', () => {
    const { navigation } = build([
      page('x', 'docs/help-center/oauth', ['docs', 'help center']),
      page('y', 'docs/fr/help-center/oauth', ['docs', 'fr', 'help center']),
    ]);
    for (const [language, route] of [['en', 'docs/help-center/oauth'], ['fr', 'docs/fr/help-center/oauth']]) {
      const added = tabsOf(navigation, language).find((tab) => tab.tab === 'help center');
      expect(added, language).toBeDefined();
      expect(routesUnder(added)).toEqual([route]);
    }
    // it is a tab because that is what this level holds; nothing else moved
    expect(tabsOf(navigation, 'en').map((tab) => tab.tab)).toEqual(['Documentation', 'help center']);
  });

  it('writes a section front page as the container own page rather than a child repeating its name', () => {
    const { navigation } = build([page('x', 'docs/deploy', ['docs'], 'Deploy overview')]);
    const deploy = (tabsOf(navigation, 'en')[0].groups as Array<Record<string, unknown>>).find((group) => group.group === 'Deploy')!;
    expect(deploy.path).toBe('docs/deploy');
    expect((deploy.pages as Array<Record<string, unknown>>).map((entry) => entry.path)).toEqual(['docs/deploy/vercel', 'docs/deploy/gitlab']);
  });

  it('never reads the site home as a section front page, however many routes sit under it', () => {
    const unplaced: TreePage[] = [];
    buildNavigation([...listed, page('home', 'docs', ['docs'], 'Introduction')], { sourceNavigation, placeUnlisted: true, unplaced });
    expect(unplaced.map((entry) => entry.newPath)).toEqual(['docs']);
  });

  it('reports a page in no folder at all instead of inventing a container for it', () => {
    const unplaced: TreePage[] = [];
    const { navigation } = buildNavigation([...listed, page('x', 'docs/status', ['docs'], 'Status')], { sourceNavigation, placeUnlisted: true, unplaced });
    expect(unplaced.map((entry) => entry.newPath)).toEqual(['docs/status']);
    expect(routesUnder(navigation)).not.toContain('docs/status');
  });
});

// gitbook.com/docs: "Skill" (skill.md) and its pages (skill/*) are in no sidebar; the migration showed
// a "Skill" page and a "Skill" group side by side
describe('a section the sidebar never named, with a page at its own address', () => {
  it('opens on that page instead of listing it beside its own group', () => {
    // a sidebar of groups: beside a tab, the unlisted section would be a level the source does not
    // state, which exact mode refuses rather than inventing a tab for it
    const tabNavigation = [
      { type: 'group', label: 'Deploy', children: [{ type: 'page', pageId: 'a' }, { type: 'page', pageId: 'b' }] },
      { type: 'group', label: 'Guides', children: [{ type: 'page', pageId: 'c' }] },
    ] as unknown as SourceNavigationNode[];
    const pages = [
      page('a', 'docs/deploy/vercel', ['docs', 'deploy']),
      page('b', 'docs/deploy/gitlab', ['docs', 'deploy']),
      page('c', 'docs/guides/start', ['docs', 'guides']),
      page('s', 'docs/skill', ['docs'], 'Skill'),
      page('w', 'docs/skill/write-docs', ['docs', 'Skill']),
      page('r', 'docs/skill/review', ['docs', 'Skill']),
    ];
    const { navigation } = buildNavigation(pages, { sourceNavigation: tabNavigation, placeUnlisted: true });
    const entries: Array<Record<string, unknown>> = [];
    const visit = (node: unknown): void => {
      if (Array.isArray(node)) { node.forEach(visit); return; }
      if (!node || typeof node !== 'object') return;
      entries.push(node as Record<string, unknown>);
      for (const value of Object.values(node)) if (Array.isArray(value)) visit(value);
    };
    visit(navigation);
    const skill = entries.filter((entry) => entry.group === 'Skill' || entry.title === 'Skill');
    expect(skill).toHaveLength(1);
    expect(skill[0]).toMatchObject({ group: 'Skill', path: 'docs/skill' });
    expect(routesUnder(skill[0])).toEqual(expect.arrayContaining(['docs/skill', 'docs/skill/write-docs', 'docs/skill/review']));
  });
});

// A folder's route is where its own pages sit: a page at an address only shared as a stretch of a
// deeper page's route opens no folder and stays a page of its container
describe('a page at a directory no folder of its siblings stands for', () => {
  it('stays an entry of its container, and a folder still opens on the page at its own address', () => {
    const navigation = [
      { type: 'group', label: 'Deploy', children: [{ type: 'page', pageId: 'a' }] },
    ] as unknown as SourceNavigationNode[];
    const pages = [
      page('a', 'docs/deploy/vercel', ['docs', 'deploy']),
      page('o', 'docs/guides', ['docs'], 'Guides overview'),
      page('s', 'docs/guides/skill', ['docs'], 'Skill'),
      page('w', 'docs/guides/skill/write-docs', ['docs', 'Skill']),
    ];
    const built = buildNavigation(pages, { sourceNavigation: navigation, placeUnlisted: true }).navigation;
    const entries: Array<Record<string, unknown>> = [];
    const visit = (node: unknown): void => {
      if (Array.isArray(node)) { node.forEach(visit); return; }
      if (!node || typeof node !== 'object') return;
      entries.push(node as Record<string, unknown>);
      for (const value of Object.values(node)) if (Array.isArray(value)) visit(value);
    };
    visit(built);
    expect(entries.filter((entry) => entry.path === 'docs/guides')).toEqual([expect.objectContaining({ title: 'Guides overview' })]);
    expect(entries.find((entry) => entry.group === 'Skill')).toMatchObject({ path: 'docs/guides/skill' });
  });
});

// A site whose top level is six tabs, with 142 pages its sidebar never named: placed by URL folder,
// they came out as groups beside the tabs, which no navigation can state
describe('pages the sidebar never named, on a site whose top level is tabs', () => {
  it('go into the tab that lists their folder, as a group named for it, and a folder no tab lists becomes a tab of its own', () => {
    const tabs = [
      { type: 'group', kind: 'tab', label: 'Home', children: [{ type: 'page', pageId: 'intro' }] },
      { type: 'group', kind: 'tab', label: 'API Reference', children: [{ type: 'group', label: 'Orders', children: [{ type: 'page', pageId: 'order' }] }] },
    ] as unknown as SourceNavigationNode[];
    const pages = [
      page('intro', 'introduction', ['Docs']),
      page('order', 'api-reference/orders/create-order', ['Docs', 'API reference', 'Orders']),
      page('verify', 'api-reference/endpoint/verify', ['Docs', 'API reference', 'Endpoint'], 'Verify'),
      page('hooks', 'knowledge-base/webhooks/setup', ['Docs', 'Knowledge base', 'Webhooks'], 'Webhook setup'),
      page('test', 'custom-mode-test', ['Docs'], 'Custom mode test'),
    ];
    const { navigation } = buildNavigation(pages, { sourceNavigation: tabs, placeUnlisted: true }) as { navigation: { tabs: Array<Record<string, unknown>> } };

    expect(navigation.tabs.map((tab) => tab.tab)).toEqual(['Home', 'API Reference', 'Knowledge base']);
    expect(routesUnder(navigation.tabs[0])).toEqual(['introduction', 'custom-mode-test']);
    expect(JSON.stringify(navigation.tabs[1])).toContain('"group":"Endpoint"');
    expect(routesUnder(navigation.tabs[1])).toEqual(expect.arrayContaining(['api-reference/orders/create-order', 'api-reference/endpoint/verify']));
    expect(JSON.stringify(navigation.tabs[2])).toContain('"group":"Webhooks"');
    expect(JSON.stringify(navigation)).not.toContain('"Docs"');
  });

  it('leave a top-level page no tab lists unplaced, rather than in a tab named for nothing', () => {
    const tabs = [
      { type: 'group', kind: 'tab', label: 'Guides', children: [{ type: 'page', pageId: 'guide' }] },
      { type: 'group', kind: 'tab', label: 'API', children: [{ type: 'page', pageId: 'order' }] },
    ] as unknown as SourceNavigationNode[];
    const pages = [page('guide', 'guides/start', ['Docs']), page('order', 'api/create-order', ['Docs']), page('changelog', 'changelog', ['Docs'], 'Changelog')];
    const unplaced: TreePage[] = [];
    const { navigation } = buildNavigation(pages, { sourceNavigation: tabs, placeUnlisted: true, unplaced }) as { navigation: { tabs: Array<Record<string, unknown>> } };
    expect(navigation.tabs.map((tab) => tab.tab)).toEqual(['Guides', 'API']);
    expect(unplaced.map((entry) => entry.id)).toEqual(['changelog']);
  });
});

// a live site: four entries were written with title "" where the manifest stated sidebarTitle ""
describe('a navigation entry recorded with an empty label', () => {
  it('is written with the page\'s title, as the sidebar shows it', () => {
    const nav = [{ type: 'group', label: 'References', children: [{ type: 'page', pageId: 'sample', title: '' }] }] as unknown as SourceNavigationNode[];
    const { navigation } = buildNavigation([page('sample', 'references/sample-response', ['Docs', 'References'], 'SDK Sample Response')], { sourceNavigation: nav }) as { navigation: unknown };
    expect(JSON.stringify(navigation)).toContain('"title":"SDK Sample Response"');
    expect(JSON.stringify(navigation)).not.toContain('"title":""');
  });
});
