/**
 * The components that sit in running text: a badge, a tooltip and an icon. The platform draws all three
 * itself, so a source's own is written as the platform's, on the line it sits in, rather than as an HTML
 * span, an `<abbr>` or nothing.
 */
import { DEFAULT_ICON_LIBRARY, loadContract, migrateIcon, type IconLibrary } from '@dai/content-contract';
import type { Inline, InlineComponentName, InlineComponentNode } from './types.js';

type SourceProps = Record<string, string | number | boolean | null>;

/** What each source calls them. Fern draws a changelog entry's tags as chips, which is what a badge is. */
const SOURCE_NAMES: Record<string, Record<string, InlineComponentName>> = {
  mintlify: { Badge: 'Badge', Tooltip: 'Tooltip', Icon: 'Icon' },
  fern: { Badge: 'Badge', ChangelogTags: 'Badge', Tooltip: 'Tooltip', Icon: 'Icon' },
  dai: { Badge: 'Badge', Tooltip: 'Tooltip', Icon: 'Icon' },
};

/** Fern states an icon's size in quarters of a rem: 4 is 16 pixels. */
const FERN_ICON_SIZE_UNIT = 4;

export function inlineComponentName(sourceName: unknown, platform: string): InlineComponentName | undefined {
  return typeof sourceName === 'string' ? SOURCE_NAMES[platform]?.[sourceName] : undefined;
}

const stated = (value: SourceProps[string] | undefined): string | undefined => (value === null || value === undefined || value === false || String(value).trim() === '' ? undefined : String(value).trim());
const compact = (props: Record<string, string | undefined>): Record<string, string> => Object.fromEntries(Object.entries(props).filter((entry): entry is [string, string] => entry[1] !== undefined));

/** The value when the contract lists it for this prop; a source's other names (Mintlify's `inline` size) are the platform's default. */
function listed(component: InlineComponentName, prop: string, value: string | undefined): string | undefined {
  const accepted = loadContract().components.find((entry) => entry.name === component)?.props[prop]?.enum;
  return value !== undefined && accepted?.includes(value.toLowerCase()) ? value.toLowerCase() : undefined;
}

/** The colour a badge states, or the one its intent names (Fern), under the platform's own name for it. */
function badgeColor(props: SourceProps): string | undefined {
  const value = stated(props.color) ?? stated(props.intent);
  return value && (loadContract().valueMaps.Badge?.color?.[value.toLowerCase()] ?? value);
}

function platformProps(name: InlineComponentName, props: SourceProps, platform: string): Record<string, string> {
  if (platform === 'dai') return compact(Object.fromEntries(Object.entries(props).map(([key, value]) => [key, stated(value)])));
  switch (name) {
    case 'Badge': return compact({
      color: badgeColor(props),
      size: listed('Badge', 'size', stated(props.size)),
      shape: listed('Badge', 'shape', stated(props.shape)),
      // Fern calls the border `outlined`
      stroke: stated(props.stroke) ?? stated(props.outlined),
      disabled: stated(props.disabled),
      icon: stated(props.icon),
    });
    case 'Tooltip': return compact({ tip: stated(props.tip), headline: stated(props.headline), cta: stated(props.cta), href: stated(props.href) });
    case 'Icon': return compact({
      icon: stated(props.icon) ?? stated(props.src),
      size: platform === 'fern' && Number(props.size) ? String(Number(props.size) * FERN_ICON_SIZE_UNIT) : stated(props.size),
      color: stated(props.color) ?? stated(props.lightModeColor),
    });
  }
}

/** The platform's component for a source's, or what is left of it when it states nothing to draw: a tooltip without a tip is its words, an icon without a name is nothing. */
export function inlineComponent(name: InlineComponentName, source: { props: SourceProps; children: Inline[] }, platform: string, base: Pick<InlineComponentNode, 'id' | 'src'>): Inline[] {
  const props = platformProps(name, source.props, platform);
  if (name === 'Icon') return props.icon ? [{ ...base, type: 'inlineComponent', name, props, ...(iconTypeOf(source.props)), children: [] }] : [];
  if (!source.children.length || (name === 'Tooltip' && !props.tip && !props.headline)) return source.children;
  return [{ ...base, type: 'inlineComponent', name, props, ...(props.icon ? iconTypeOf(source.props) : {}), children: source.children }];
}

const iconTypeOf = (props: SourceProps): { iconType?: string } => (typeof props.iconType === 'string' ? { iconType: props.iconType } : {});

/** The component with its icon written for the site's icon library, and what was said about it. An icon nothing draws leaves the page; a badge keeps its words. */
export function withSiteIcon(node: InlineComponentNode, library: IconLibrary = DEFAULT_ICON_LIBRARY): { node: Inline; note?: string } {
  if (!node.props.icon) return { node };
  const { iconType, ...rest } = node;
  const migrated = migrateIcon(node.props.icon, library, { style: iconType });
  if (!migrated.value && node.name === 'Icon') return { node: { id: node.id, src: node.src, type: 'text', value: '' }, note: migrated.note };
  const props = Object.entries(node.props).flatMap(([key, value]) => (key !== 'icon' ? [[key, value]] : migrated.value ? [[key, migrated.value]] : []));
  return { node: { ...rest, props: Object.fromEntries(props) }, note: migrated.note };
}
