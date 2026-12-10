/**
 * The customer report as one printable page.
 *
 * One self-contained HTML file: no external stylesheet, font or script, because it is printed to
 * PDF by a headless browser with no network and is often forwarded as a standalone file afterwards.
 *
 * It is written for a person who reads nothing else: a verdict, four numbers, what we need from
 * them, what changed along the way (every change, one plain sentence each) and how the move was
 * done, in plain sentences over one or two pages. No checks, lists, addresses or technical words:
 * those stay in customer-report.json and report/summary.md, for the team.
 */
import type { CustomerReport } from './customer-data.js';

/** Platform ids are internal handles; a customer document spells the product's own name. */
const PLATFORM_NAMES: Record<string, string> = {
  gitbook: 'GitBook', mintlify: 'Mintlify', readme: 'ReadMe', document360: 'Document360',
  docusaurus: 'Docusaurus', nextra: 'Nextra', fern: 'Fern', madcap: 'MadCap Flare',
  readthedocs: 'Read the Docs', paymentz: 'its previous platform (Paymentz)', generic: 'its previous platform',
};

const escape = (value: string): string =>
  value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

export function renderCustomerReportHtml(report: CustomerReport): string {
  const page = report.onePage;
  const date = new Date(report.generatedAt).toISOString().slice(0, 10);
  const renderNumberBox = (value: number, label: string): string => `<div><b>${value}</b><span>${escape(label)}</span></div>`;
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<title>Migration report — ${escape(report.source.location)}</title>
<style>
  @page { size: A4; margin: 18mm 18mm 18mm; }
  * { box-sizing: border-box; }
  html { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  body { margin: 0; background: #fff; color: #15202b; font: 11pt/1.5 "Helvetica Neue", Helvetica, Arial, sans-serif; }
  h1 { font-size: 20pt; line-height: 1.15; margin: 0 0 4pt; }
  h2 { font-size: 12pt; margin: 18pt 0 6pt; padding-bottom: 3pt; border-bottom: 1pt solid #15202b; }
  p { margin: 0 0 6pt; }
  .eyebrow { font-size: 8pt; letter-spacing: .16em; text-transform: uppercase; color: #5a6b7c; margin: 0 0 8pt; }
  .head { border-bottom: 2pt solid #15202b; padding-bottom: 10pt; }
  .verdict { font-size: 12pt; font-weight: bold; margin: 10pt 0 0; padding: 8pt 10pt; border-left: 3pt solid ${report.release.allowed ? '#1b7552' : '#9a5c12'}; background: ${report.release.allowed ? '#f0f7f3' : '#fbf5ec'}; }
  .counts { display: table; width: 100%; table-layout: fixed; border-collapse: separate; border-spacing: 6pt 0; margin: 14pt 0 0; }
  .counts > div { display: table-cell; border: .75pt solid #cfd8e2; padding: 8pt; text-align: center; }
  .counts b { display: block; font-size: 18pt; line-height: 1.1; }
  .counts span { font-size: 8pt; text-transform: uppercase; letter-spacing: .06em; color: #5a6b7c; }
  ol, ul { margin: 0 0 0 16pt; padding: 0; }
  li { margin-bottom: 6pt; break-inside: avoid; }
  .none { color: #1b7552; font-weight: bold; }
  footer { margin-top: 18pt; padding-top: 7pt; border-top: .5pt solid #cfd8e2; font-size: 9pt; color: #44586b; }
  footer p { margin: 0 0 3pt; }
</style></head>
<body>

<header class="head">
  <p class="eyebrow">Documentation migration report</p>
  <h1>${escape(report.source.location)}</h1>
  <p>Moved from ${escape(PLATFORM_NAMES[report.source.platform] ?? report.source.platform)} to Documentation.AI · ${escape(date)}</p>
  <p class="verdict">${escape(page.verdict)}</p>
</header>

<div class="counts">
  ${renderNumberBox(page.numbers.pagesMoved, 'Pages moved')}
  ${renderNumberBox(page.numbers.redirects, 'Old addresses redirected')}
  ${renderNumberBox(page.numbers.pictures, 'Pictures')}
  ${renderNumberBox(page.numbers.toDo, 'For you to do')}
</div>

<h2>What we need from you</h2>
${page.needsYou.length ? `<ol>${page.needsYou.map((line) => `<li>${escape(line)}</li>`).join('')}</ol>` : '<p class="none">Nothing. No decision is waiting on you.</p>'}

<h2>What changed along the way</h2>
${page.goodToKnow.length ? `<ul>${page.goodToKnow.map((line) => `<li>${escape(line)}</li>`).join('')}</ul>` : '<p class="none">Nothing else changed along the way.</p>'}
<h2>How your site was moved</h2>
<ul>${page.howItWasDone.map((line) => `<li>${escape(line)}</li>`).join('')}</ul>

<footer>
  ${page.previewUrl ? `<p>See your new site: ${escape(page.previewUrl)}</p>` : ''}
  ${page.capturedOn ? `<p>Copy of your current site taken on ${escape(page.capturedOn)}.</p>` : ''}
  <p>Your Documentation.AI contact has the full lists behind this page.</p>
</footer>

</body></html>
`;
}
