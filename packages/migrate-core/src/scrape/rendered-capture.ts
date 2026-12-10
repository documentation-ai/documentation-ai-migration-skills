/**
 * Reading a site through Chrome (`--fetcher chrome`).
 *
 * Some documentation is built in the browser. The HTML a server sends is a template: the page's
 * own script writes the brand's name into the text, hides what this brand's readers do not have,
 * and builds each code sample from JSON only when a reader picks it. Fetching such a page captures
 * text no reader sees and misses text every reader sees, and the exactness gates cannot tell,
 * because they compare the migration with what was captured. This reads each page the way a
 * reader meets it instead: rendered at a desktop width, with everything a reader can open opened,
 * every state of a choice box the profile declares recorded, and what stays hidden from every
 * reader left out and listed.
 *
 * The rendered page is what discovery and acquisition freeze, so verification, `rebase` and
 * `discover --offline` work from it exactly as they do from a fetched page.
 */
import { join } from 'node:path';
import { sha256 } from '../session/ids.js';
import { Fetcher, type FetchedPage, type FetchOptions } from './fetcher.js';
import type { ScrapeProfile } from './profiles.js';
import { cachedRenderer, EXPAND_INTERACTIVE, openChromeSession } from '../verify/chrome-session.js';

/** The width the docs are read at on a desktop: a narrower page may swap its sidebar and tabs for their phone versions. */
const DESKTOP = { width: 1440, height: 900 };
/** States one choice box may have before the capture refuses the page rather than run for hours. */
const MAX_CHOICE_STATES = 400;
/** A page that runs a large choice box for minutes is still working, not stuck. */
const RENDER_TIMEOUT_MS = 60_000;
/** How long one page's capture may run, all its choice boxes included, before it is stopped as stuck. */
const CAPTURE_DEADLINE_MS = 10 * 60_000;

/** What the capture of one page did, recorded in the page itself so the frozen bytes carry it. */
export interface CaptureNotes {
  /** Elements no reader of this page sees once everything a reader can open is open; left out of the capture. */
  hidden: Array<{ element: string; text: string }>;
  /** Choice boxes, the labels of their drop-down lists, and how many states each recorded. */
  choices: Array<{ widget: string; labels: string[]; states: number }>;
  /** Why the page could not be captured. */
  error?: string;
}

const NOTES_COMMENT = /<!-- dai-capture (\{[\s\S]*?\}) -->/;

/** The capture's record of a rendered page, or undefined for a page Chrome did not capture. */
export function captureNotesOf(html: string): CaptureNotes | undefined {
  const match = NOTES_COMMENT.exec(html);
  return match ? JSON.parse(match[1]) as CaptureNotes : undefined;
}

/**
 * The script the capture runs in each page before the DOM is read. It is a string, not a
 * serialised function, because a compiled function can carry helpers the page does not have.
 * It never throws: a failure is written into the record, which `openSourceRenderer` turns into an
 * error that names the page.
 */
export function pageCaptureScript(profile: ScrapeProfile): string {
  const config = {
    widgets: profile.choiceWidgets ?? [],
    nav: profile.navSelector ?? '',
    navChildList: profile.navChildListSelector ?? '',
    openable: profile.openableSelector ?? '',
    maxStates: MAX_CHOICE_STATES,
    deadlineMs: CAPTURE_DEADLINE_MS,
  };
  return `(async (config) => {
  const notes = { hidden: [], choices: [] };
  const deadline = Date.now() + config.deadlineMs;
  // A choice's handler may ask the server for its sample and redraw when the answer comes. The
  // page is settled when nothing is in flight and nothing has changed for a moment.
  let inFlight = 0;
  const send = XMLHttpRequest.prototype.send;
  XMLHttpRequest.prototype.send = function (...args) {
    inFlight++;
    this.addEventListener('loadend', () => { inFlight--; }, { once: true });
    return send.apply(this, args);
  };
  const pageFetch = window.fetch;
  window.fetch = function (...args) { inFlight++; return pageFetch.apply(this, args).finally(() => { inFlight--; }); };
  const settle = (quietMs, maxMs) => new Promise((ready) => {
    const started = Date.now();
    let changed = started;
    const observer = new MutationObserver(() => { changed = Date.now(); });
    observer.observe(document.documentElement, { subtree: true, childList: true, attributes: true, characterData: true });
    const check = () => {
      const now = Date.now();
      if ((inFlight <= 0 && now - changed >= quietMs) || now - started >= maxMs) { observer.disconnect(); ready(); return; }
      setTimeout(check, 25);
    };
    setTimeout(check, 25);
  });
  const visible = (element) => typeof element.checkVisibility === 'function' ? element.checkVisibility() : element.getClientRects().length > 0;
  const text = (node) => (node.textContent || '').replace(/\\s+/g, ' ').trim();
  const describe = (element) => element.tagName.toLowerCase() + (element.id ? '#' + element.id : '') + Array.from(element.classList).map((name) => '.' + name).join('');
  // A drop-down list's label is the text just before it in its box ("Brand:").
  const labelBefore = (control, widget) => {
    const walker = document.createTreeWalker(widget, NodeFilter.SHOW_TEXT);
    let label = '';
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      if (control.contains(node) || (control.compareDocumentPosition(node) & Node.DOCUMENT_POSITION_FOLLOWING)) break;
      if (node.parentElement && node.parentElement.closest('select')) continue;
      const value = node.data.replace(/\\s+/g, ' ').trim();
      if (value) label = value;
    }
    return label;
  };
  try {
    // The page's own script fills it in after load; wait until it has stopped.
    await settle(1000, 20000);
    await (${EXPAND_INTERACTIVE});
    await settle(300, 5000);

    const recorded = [];
    for (const spec of config.widgets) {
      for (const widget of Array.from(document.querySelectorAll(spec.widget))) {
        if (!visible(widget)) continue;
        const controls = () => {
          const found = spec.selects ? Array.from(widget.querySelectorAll(spec.selects)).filter(visible).map((element) => ({ kind: 'select', element, count: element.options.length })) : [];
          if (spec.tabs) {
            const lists = [];
            for (const tab of Array.from(widget.querySelectorAll(spec.tabs)).filter(visible)) {
              const list = lists.find((entry) => entry.parent === tab.parentElement);
              if (list) list.items.push(tab); else lists.push({ kind: 'tabs', parent: tab.parentElement, items: [tab] });
            }
            for (const list of lists) found.push({ kind: 'tabs', element: list.parent, items: list.items, count: list.items.length });
          }
          return found;
        };
        const outputs = widget.querySelectorAll(spec.output);
        if (outputs.length !== 1) throw new Error('a choice box (' + describe(widget) + ') holds ' + outputs.length + ' outputs where the profile expects one');
        // Text in the box outside its controls and its output would be lost with the controls, so
        // it must be a drop-down list's label; anything else stops the capture.
        const labels = controls().filter((control) => control.kind === 'select').map((control) => labelBefore(control.element, widget));
        const walker = document.createTreeWalker(widget, NodeFilter.SHOW_TEXT);
        for (let node = walker.nextNode(); node; node = walker.nextNode()) {
          const parent = node.parentElement;
          const value = node.data.replace(/\\s+/g, ' ').trim();
          if (!value || !parent || !visible(parent) || parent.closest('select') || outputs[0].contains(node)) continue;
          if (controls().some((control) => control.kind === 'tabs' && control.element.contains(node))) continue;
          if (!labels.includes(value)) throw new Error('a choice box (' + describe(widget) + ') holds text outside its choices: "' + value.slice(0, 80) + '"');
        }
        let states = 0;
        const walk = async (level) => {
          const current = controls();
          if (level >= current.length) {
            if (++states > config.maxStates) throw new Error('a choice box (' + describe(widget) + ') has more than ' + config.maxStates + ' states');
            if (Date.now() > deadline) throw new Error('the choice boxes on this page were still being read after ' + Math.round(config.deadlineMs / 60000) + ' minutes');
            const output = widget.querySelector(spec.output).cloneNode(true);
            output.removeAttribute('id');
            output.removeAttribute('style');
            return { output };
          }
          const control = current[level];
          const branches = [];
          for (let index = 0; index < control.count; index++) {
            const now = controls()[level];
            if (!now || now.kind !== control.kind || now.count !== control.count) throw new Error('a choice in ' + describe(widget) + ' changed while its options were read');
            let label;
            if (now.kind === 'select') {
              label = text(now.element.options[index]);
              if (now.element.selectedIndex !== index) {
                now.element.selectedIndex = index;
                now.element.dispatchEvent(new Event('change', { bubbles: true }));
              }
            } else {
              label = text(now.items[index]);
              now.items[index].click();
            }
            await settle(150, 4000);
            branches.push({ label, node: await walk(level + 1) });
          }
          return { kind: control.kind, label: control.kind === 'select' ? labelBefore(control.element, widget) : '', branches };
        };
        const tree = await walk(0);
        // One option is no choice: its content stands alone, and a lone tab still names its code.
        const build = (node) => {
          if (node.output) return [node.output];
          const built = node.branches.map((branch) => ({ label: branch.label, nodes: build(branch.node) }));
          if (built.length === 1) {
            const only = built[0];
            if (node.kind === 'tabs' && only.nodes.length === 1 && only.nodes[0].matches('pre') && !only.nodes[0].hasAttribute('data-dai-choice')) only.nodes[0].setAttribute('data-dai-choice', only.label);
            return only.nodes;
          }
          // Language tabs over one code block each are a code group; a drop-down list's options are tabs.
          const code = node.kind === 'tabs' && built.every((branch) => branch.nodes.length === 1 && branch.nodes[0].matches('pre'));
          const group = document.createElement('div');
          group.setAttribute('data-dai-choices', code ? 'code' : 'tabs');
          if (node.label) group.setAttribute('data-dai-choices-label', node.label);
          for (const branch of built) {
            if (code) { branch.nodes[0].setAttribute('data-dai-choice', branch.label); group.append(branch.nodes[0]); continue; }
            const choice = document.createElement('div');
            choice.setAttribute('data-dai-choice', branch.label);
            choice.append(...branch.nodes);
            group.append(choice);
          }
          return [group];
        };
        recorded.push({ widget, nodes: build(tree) });
        notes.choices.push({ widget: describe(widget), labels, states });
      }
    }
    // Every box is read before any is replaced: one box's handler may read another's controls.
    for (const { widget, nodes } of recorded) widget.replaceChildren(...nodes);

    // A picture the page sizes with its stylesheet states no size of its own, and the platform then
    // draws it as wide as the column: a 100-pixel tile icon became a page-wide picture. The size
    // readers see is written on it, where the HTML reader carries a picture's width and height.
    for (const image of Array.from(document.querySelectorAll('img'))) {
      if (image.hasAttribute('width') || image.hasAttribute('height')) continue;
      // A picture that did not load measures as the browser's broken-image box, not as anything the source drew.
      if (!image.complete || image.naturalWidth === 0) continue;
      // The layout size, not the box on screen: an entrance animation (a tile flipping in) draws
      // the picture flat at first, and the screen box would read as nothing.
      if (image.offsetWidth < 1 || image.offsetHeight < 1) continue;
      image.setAttribute('width', String(image.offsetWidth));
      image.setAttribute('height', String(image.offsetHeight));
    }

    // What is still hidden is hidden from every reader of this page (another brand's section, a
    // phone's copy of the tabs) and is left out. Two exceptions a reader opens with a click: a
    // collapsed list of subpages in the sidebar, which discovery reads as the group it is, and
    // what the profile names as openable (a dialog behind a button).
    const navs = config.nav ? Array.from(document.querySelectorAll(config.nav)) : [];
    const kept = new Set(['SCRIPT', 'STYLE', 'TEMPLATE', 'NOSCRIPT', 'LINK', 'META', 'TITLE']);
    const sweep = (parent, inNav) => {
      for (const child of Array.from(parent.children)) {
        if (kept.has(child.tagName)) continue;
        const isNav = navs.includes(child);
        const holdsNav = !isNav && navs.some((nav) => child.contains(nav));
        const nav = inNav || isNav;
        const collapsedList = nav && config.navChildList && child.matches(config.navChildList);
        const openable = config.openable && child.matches(config.openable);
        if (!isNav && !holdsNav && !collapsedList && !openable && getComputedStyle(child).display === 'none') {
          const value = text(child);
          if (value) notes.hidden.push({ element: describe(child), text: value.slice(0, 160) });
          child.remove();
          continue;
        }
        // An SVG is drawn whole: its <defs> and <title> are hidden parts of the picture, not content.
        if (child.namespaceURI === 'http://www.w3.org/2000/svg') continue;
        sweep(child, nav);
      }
    };
    sweep(document.body, false);
  } catch (error) {
    notes.error = String(error && error.message ? error.message : error);
  }
  // A hyphen is the one character a comment cannot hold twice in a row; JSON reads it back escaped.
  const record = JSON.stringify(notes).split('-').join(String.fromCharCode(92) + 'u002d');
  document.body.appendChild(document.createComment(' dai-capture ' + record + ' '));
  return true;
})(${JSON.stringify(config)})`;
}

export interface SourceRenderer {
  /** The page at this address as its readers see it; rendered once per run and kept in the workspace. */
  render: (url: string) => Promise<string>;
  close: () => Promise<void>;
}

/**
 * One Chrome for a whole stage, pinned to the source's host like the preview check's browser.
 * Each page is rendered once and kept under `source-cache/rendered`, so discovery and acquisition
 * read the same bytes, and a page whose capture failed is never kept.
 */
export async function openSourceRenderer(workspace: string, sourceUrl: string, profile: ScrapeProfile, options: { concurrency?: number } = {}): Promise<SourceRenderer> {
  const session = await openChromeSession(sourceUrl, { concurrency: options.concurrency });
  const prepare = pageCaptureScript(profile);
  const capture = async (url: string): Promise<string> => {
    const html = await session.render(url, { viewport: DESKTOP, prepare, timeoutMs: RENDER_TIMEOUT_MS });
    const notes = captureNotesOf(html);
    if (!notes) throw new Error(`${url}: Chrome returned the page without the capture's record`);
    if (notes.error) throw new Error(`${url}: ${notes.error}`);
    return html;
  };
  // Renders are kept per capture script: a profile or capture changed mid-migration renders again rather than reuse a page captured another way.
  return { render: cachedRenderer(capture, { directory: join(workspace, 'source-cache', 'rendered', sha256(prepare).slice(0, 16)) }), close: () => session.close() };
}

/**
 * A fetcher whose pages are rendered. Every request still goes through the plain fetcher first,
 * so robots, the allowed hosts, redirects, status and content type are decided exactly as they
 * are for a fetched site; only the body of an HTML page is replaced with its rendered capture.
 */
export class RenderingFetcher extends Fetcher {
  constructor(opts: FetchOptions, private readonly renderPage: (url: string) => Promise<string>) {
    super(opts);
  }

  override async get(url: string, opts: { useCache?: boolean; followRedirects?: boolean } = {}): Promise<FetchedPage> {
    const page = await super.get(url, opts);
    if (opts.followRedirects === false || page.status < 200 || page.status >= 300 || !/html/i.test(page.contentType)) return page;
    return { ...page, body: await this.renderPage(page.finalUrl), fromCache: false };
  }
}
