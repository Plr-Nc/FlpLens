import type { Project } from './project.ts';
import type { Pattern } from './project.ts';
import { pluginLabel } from './project.ts';
import { channelKindName } from './events.ts';
import { buildMidi } from './midi.ts';
import type { MidiTrackSpec } from './midi.ts';

/**
 * Cross-project transfer: pick pieces of one project and turn them into things
 * FL Studio accepts from a drag.
 *
 * This never writes FL's binary formats. It produces the three kinds of artefact
 * FL already ingests — MIDI files, audio paths, and a readable parameter sheet —
 * because a browser cannot write a `.flp` or `.fst` and reverse-engineering those
 * is out of bounds for this project.
 */

export type CrateKind = 'pattern' | 'channel' | 'insert';

export type CrateItem = {
  kind: CrateKind;
  /** Pattern index, channel index, or mixer insert index. */
  index: number;
  label: string;
  /** One line of context, e.g. note count or effect chain length. */
  detail: string;
  /** What dragging this into FL will actually do. */
  outcome: string;
  /** Searchable text, so the crate list can be filtered. */
  haystack: string;
};

export type Crate = {
  patterns: CrateItem[];
  channels: CrateItem[];
  inserts: CrateItem[];
};

export type CrateSelection = {
  patterns: number[];
  channels: number[];
  inserts: number[];
};

export const EMPTY_SELECTION: CrateSelection = { patterns: [], channels: [], inserts: [] };

export function buildCrate(project: Project): Crate {
  const patterns: CrateItem[] = project.patterns
    .filter((pattern) => pattern.notes.length > 0)
    .map((pattern) => {
      const channels = new Set(pattern.notes.map((note) => note.channel));
      return {
        kind: 'pattern' as const,
        index: pattern.index,
        label: pattern.name || `样式 ${pattern.index + 1}`,
        detail: `${pattern.notes.length} 音符 · ${channels.size} 个通道`,
        outcome: '导出 .mid，拖进 FL 生成新样式',
        haystack: `${pattern.name} 样式 ${pattern.index + 1}`.toLowerCase(),
      };
    });

  const channels: CrateItem[] = project.channels.map((channel) => {
    const parts: string[] = [channelKindName(channel.kind)];
    if (channel.vst) parts.push(channel.vst.name);
    else if (channel.internalName) parts.push(channel.internalName);
    if (channel.samplePath) parts.push('有采样');
    return {
      kind: 'channel' as const,
      index: channel.index,
      label: channel.name,
      detail: parts.join(' · '),
      outcome: channel.samplePath
        ? '导出参数 + 采样路径（采样文件需自行复制）'
        : '导出参数清单，照着重建设置',
      haystack: `${channel.name} ${channel.internalName} ${channel.vst?.name ?? ''}`.toLowerCase(),
    };
  });

  const inserts: CrateItem[] = project.mixer
    .map((insert) => ({
      insert,
      slots: insert.slots.filter((slot) => slot.internalName || slot.name || slot.vst),
    }))
    .filter((entry) => entry.slots.length > 0)
    .map(({ insert, slots }) => ({
      kind: 'insert' as const,
      index: insert.index,
      label: insert.name || `insert ${insert.index + 1}`,
      detail: slots.map((slot) => pluginLabel(slot) || slot.internalName).join(' → '),
      outcome: '导出效果器链清单，照着重排',
      haystack: `${insert.name} ${slots
        .map((slot) => `${pluginLabel(slot)} ${slot.vst?.vendor ?? ''}`)
        .join(' ')}`.toLowerCase(),
    }));

  return { patterns, channels, inserts };
}

export function countSelected(selection: CrateSelection): number {
  return selection.patterns.length + selection.channels.length + selection.inserts.length;
}

export function toggleSelection(
  selection: CrateSelection,
  kind: CrateKind,
  index: number,
): CrateSelection {
  const key = kind === 'pattern' ? 'patterns' : kind === 'channel' ? 'channels' : 'inserts';
  const current = selection[key];
  const next = current.includes(index)
    ? current.filter((value) => value !== index)
    : [...current, index];
  return { ...selection, [key]: next };
}

/* -------------------------------------------------------------------------- */
/* exports                                                                     */
/* -------------------------------------------------------------------------- */

function decibels(volume: number | null): string {
  if (volume === null) return '—';
  if (volume <= 0) return '-∞ dB';
  const db = 20 * Math.log10(volume / 0.78);
  return `${db >= 0 ? '+' : ''}${db.toFixed(1)} dB`;
}

function panLabel(pan: number | null): string {
  if (pan === null) return '—';
  if (Math.abs(pan) < 0.005) return '中心';
  return `${pan < 0 ? '左' : '右'} ${Math.round(Math.abs(pan) * 100)}`;
}

/**
 * A parameter sheet for the selected channels.
 *
 * This is the honest limit of a read-only tool: the numbers are all here, but
 * rebuilding a channel means typing them into FL. Written as Markdown so it can
 * be read beside FL without switching windows.
 */
export function channelsToSheet(project: Project, indices: number[]): string {
  const lines: string[] = ['# 通道参数', ''];
  const chosen = project.channels.filter((channel) => indices.includes(channel.index));
  if (chosen.length === 0) return '# 通道参数\n\n（未选择）';

  lines.push('| # | 通道 | 类型 | 音量 | 声像 | 插件 | 采样 |');
  lines.push('|---|------|------|------|------|------|------|');
  for (const channel of chosen) {
    const plugin = channel.vst?.name ?? channel.internalName ?? '—';
    lines.push(
      `| ${channel.index + 1} | ${channel.name} | ${channelKindName(channel.kind)} | ` +
        `${decibels(channel.volume)} | ${panLabel(channel.pan)} | ${plugin} | ` +
        `${channel.samplePath || '—'} |`,
    );
  }

  const samples = chosen.filter((channel) => channel.samplePath);
  if (samples.length > 0) {
    lines.push('', '## 需要的采样文件', '');
    for (const channel of samples) {
      lines.push(`- \`${channel.samplePath}\`  ← ${channel.name}`);
    }
  }

  lines.push(
    '',
    '> 音量是 FL 的 0..1 内部值换算成的 dB，重建时以 FL 里显示的数值为准。',
  );
  return lines.join('\n');
}

/** Effect chains for the selected mixer inserts, in signal order. */
export function insertsToSheet(project: Project, indices: number[]): string {
  const lines: string[] = ['# 混音 insert 效果器链', ''];
  const chosen = project.mixer.filter((insert) => indices.includes(insert.index));
  if (chosen.length === 0) return '# 混音 insert\n\n（未选择）';

  for (const insert of chosen) {
    const slots = insert.slots.filter((slot) => slot.internalName || slot.name || slot.vst);
    lines.push(`## ${insert.name || `insert ${insert.index + 1}`}`);
    lines.push('');
    if (slots.length === 0) {
      lines.push('（空）');
    } else {
      slots.forEach((slot, position) => {
        const name = pluginLabel(slot) || slot.internalName || '（未识别）';
        const vendor = slot.vst?.vendor ? ` — ${slot.vst.vendor}` : '';
        lines.push(`${position + 1}. ${name}${vendor}`);
      });
    }
    lines.push('');
  }
  return lines.join('\n');
}

/** One-line summary shown after an export, so the user knows what to do next. */
export function describeExport(selection: CrateSelection): string {
  const parts: string[] = [];
  if (selection.patterns.length) parts.push(`${selection.patterns.length} 个 MIDI`);
  if (selection.channels.length) parts.push(`${selection.channels.length} 个通道参数`);
  if (selection.inserts.length) parts.push(`${selection.inserts.length} 条效果器链`);
  return parts.length ? `已导出 ${parts.join('、')}` : '没有选择任何内容';
}

/**
 * One pattern as a standalone MIDI file.
 *
 * Each channel in the pattern becomes its own MIDI track, because that is what
 * survives the round trip: FL turns a dropped MIDI file into one pattern, and the
 * track names become the channel labels — so a multi-channel pattern still
 * arrives separated rather than as a single anonymous blob.
 */
export function patternToMidi(project: Project, pattern: Pattern): Uint8Array {
  const channelIndices = [...new Set(pattern.notes.map((note) => note.channel))].sort((a, b) => a - b);

  const tracks: MidiTrackSpec[] = channelIndices.map((channelIndex, position) => {
    const channel = project.channels.find((entry) => entry.index === channelIndex);
    const notes = pattern.notes
      .filter((note) => note.channel === channelIndex)
      .map((note) => ({
        position: note.position,
        length: note.length,
        key: note.key,
        velocity: note.velocity,
        pan: note.pan,
        channel: channelIndex,
      }));
    const pans = notes.map((note) => note.pan);
    return {
      name: channel?.name || `通道 ${channelIndex + 1}`,
      midiChannel: position % 16,
      notes,
      pan: pans.length
        ? Math.round(pans.reduce((sum, value) => sum + value, 0) / pans.length)
        : 64,
      volume: channel?.volume != null ? Math.round(channel.volume * 127) : undefined,
    };
  });

  return buildMidi({
    ppq: project.meta.ppq || 96,
    bpm: project.meta.tempo || 120,
    timeSignature: project.meta.timeSignature,
    tracks: tracks.filter((track) => track.notes.length > 0),
    includeTempo: true,
    includeTimeSignature: true,
    includeNames: true,
    includePan: false,
    includeVolume: false,
    trimLeadingSilence: true,
  });
}