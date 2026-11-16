import type { Project } from './project.ts';
import { pluginLabel } from './project.ts';
import { channelKindName } from './events.ts';

/**
 * Cross-cutting search over one project.
 *
 * The UI had two separate filters — one over pattern names, one over channel
 * names — so answering "where is the tape stop" or "which pattern uses Serum"
 * meant guessing which box to type in, and effects were not searchable at all.
 * This walks every searchable collection once and returns tagged hits.
 */

export type SearchKind = 'channel' | 'pattern' | 'plugin' | 'sample';

export type SearchHit = {
  kind: SearchKind;
  /** Primary text shown in the row. */
  label: string;
  /** Secondary text: type, vendor, usage count. */
  detail: string;
  /** Channel or pattern index the UI can jump to. */
  index: number;
  /** Where the match happened, for highlighting intent in the detail line. */
  matched: string;
};

export type SearchGroup = {
  kind: SearchKind;
  title: string;
  hits: SearchHit[];
};

const KIND_TITLE: Record<SearchKind, string> = {
  channel: '通道',
  pattern: '样式',
  plugin: '插件与效果器',
  sample: '采样',
};

/** Per-kind cap, so one huge category cannot bury the others. */
const PER_KIND_LIMIT = 8;

export function searchProject(project: Project, query: string): SearchGroup[] {
  const needle = query.trim().toLowerCase();
  if (needle.length === 0) return [];

  const hits: SearchHit[] = [];

  for (const channel of project.channels) {
    const haystack = `${channel.name} ${channel.internalName} ${channel.vst?.name ?? ''} ${channel.vst?.vendor ?? ''}`;
    if (!haystack.toLowerCase().includes(needle)) continue;
    hits.push({
      kind: 'channel',
      label: channel.name,
      detail: `${channelKindName(channel.kind)}${channel.vst ? ` · ${channel.vst.name}` : ''}`,
      index: channel.index,
      matched: channel.name,
    });
  }

  for (const pattern of project.patterns) {
    const haystack = `${pattern.name} 样式 ${pattern.index + 1}`;
    if (!haystack.toLowerCase().includes(needle)) continue;
    hits.push({
      kind: 'pattern',
      label: pattern.name || `样式 ${pattern.index + 1}`,
      detail: `${pattern.notes.length} 个音符`,
      index: pattern.index,
      matched: pattern.name,
    });
  }

  // Effects live on mixer inserts; searching them answers "which bus has X".
  for (const insert of project.mixer) {
    for (const slot of insert.slots) {
      const name = pluginLabel(slot) || slot.internalName;
      if (!name) continue;
      const haystack = `${name} ${slot.vst?.vendor ?? ''}`;
      if (!haystack.toLowerCase().includes(needle)) continue;
      hits.push({
        kind: 'plugin',
        label: name,
        detail: `insert ${insert.index + 1}${insert.name ? ` · ${insert.name}` : ''}${
          slot.vst?.vendor ? ` · ${slot.vst.vendor}` : ''
        }`,
        index: insert.index,
        matched: name,
      });
    }
  }

  for (const channel of project.channels) {
    if (!channel.samplePath) continue;
    if (!channel.samplePath.toLowerCase().includes(needle)) continue;
    hits.push({
      kind: 'sample',
      label: channel.samplePath.split(/[\\/]/).pop() ?? channel.samplePath,
      detail: `用于 ${channel.name}`,
      index: channel.index,
      matched: channel.samplePath,
    });
  }

  const order: SearchKind[] = ['channel', 'pattern', 'plugin', 'sample'];
  return order
    .map((kind) => ({
      kind,
      title: KIND_TITLE[kind],
      hits: hits.filter((hit) => hit.kind === kind).slice(0, PER_KIND_LIMIT),
    }))
    .filter((group) => group.hits.length > 0);
}

/** Total hits across groups, for the "N 个结果" label. */
export function countHits(groups: SearchGroup[]): number {
  return groups.reduce((sum, group) => sum + group.hits.length, 0);
}
