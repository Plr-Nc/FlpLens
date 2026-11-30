import { ByteReader } from './stream.ts';


/**
 * Extract one channel from a project and repack it as a standalone `.fst`.
 *
 * `.fst` turned out to be the same container as `.flp` — `FLhd` + `FLdt` — with
 * the header's format field set to 32 instead of 0. The payload is a subset of
 * the project's event stream: the events that define one channel, including its
 * plugin state block, which is copied byte for byte because its internal layout
 * belongs to the plugin, not to FL.
 *
 * So this is a repack, not a synthesis: nothing is regenerated from parsed
 * values, and anything we cannot read is preserved rather than approximated.
 */

/**
 * Event ids that only appear in the playlist section.
 *
 * Observed after a channel's own events: the placement counter (65) plus its
 * per-field companions. Cutting the run here is what keeps channel 0 from
 * absorbing the whole arrangement.
 */
const PLAYLIST_EVENTS = new Set<number>([65, 150, 157, 158, 164]);

/** Event id that opens a channel definition. */
const NEW_CHANNEL_ID = 64;
/** Event id carrying the FL version string. */
const VERSION_EVENT_ID = 199;

export type RawEvent = {
  id: number;
  /** Absolute offset of the event id byte. */
  offset: number;
  /** Absolute offset of the first payload byte. */
  payloadOffset: number;
  size: number;
};

export type FlpLayout = {
  /** Offset of the FLdt payload. */
  dataStart: number;
  dataEnd: number;
  events: RawEvent[];
  /** Offsets where a NEW_CHANNEL begins, in file order. */
  channelStarts: number[];
};

/** Walk the event stream once and record where everything sits. */
export function scanFlp(bytes: Uint8Array): FlpLayout | null {
  if (bytes.length < 12) return null;
  const magic = String.fromCharCode(bytes[0], bytes[1], bytes[2], bytes[3]);
  if (magic !== 'FLhd') return null;

  try {
    const reader = new ByteReader(bytes);
    reader.take(4);
    const headerLength = reader.u32();
    reader.take(headerLength);
    if (String.fromCharCode(bytes[reader.pos], bytes[reader.pos + 1], bytes[reader.pos + 2], bytes[reader.pos + 3]) !== 'FLdt') {
      return null;
    }
    reader.take(4);
    const dataLength = reader.u32();
    const dataStart = reader.pos;
    const dataEnd = Math.min(dataStart + dataLength, bytes.length);

    const events: RawEvent[] = [];
    const channelStarts: number[] = [];

    while (reader.pos < dataEnd) {
      const offset = reader.pos;
      const id = reader.u8();
      let size: number;
      if (id < 64) size = 1;
      else if (id < 128) size = 2;
      else if (id < 192) size = 4;
      else size = reader.varint();
      if (reader.pos + size > dataEnd) break;
      const payloadOffset = reader.pos;
      reader.take(size);
      events.push({ id, offset, payloadOffset, size });
      if (id === NEW_CHANNEL_ID) channelStarts.push(offset);
    }

    return { dataStart, dataEnd, events, channelStarts };
  } catch {
    return null;
  }
}

/**
 * Collect the events belonging to one channel.
 *
 * A channel's definition is contiguous, but the playlist section can sit directly
 * after the first channel, so the run is cut at the first playlist-only event as
 * well as at the next channel start. Without that, channel 0's "definition" would
 * swallow the entire arrangement.
 */
export function channelEventRange(layout: FlpLayout, order: number): RawEvent[] {
  const starts = layout.channelStarts;
  if (order < 0 || order >= starts.length) return [];
  const begin = starts[order];
  const hardEnd = order + 1 < starts.length ? starts[order + 1] : layout.dataEnd;

  const out: RawEvent[] = [];
  for (const event of layout.events) {
    if (event.offset < begin) continue;
    if (event.offset >= hardEnd) break;
    if (PLAYLIST_EVENTS.has(event.id)) break;
    out.push(event);
  }
  return out;
}

/**
 * Byte length of the id plus any length prefix.
 *
 * Ids below 192 have no length field at all — their payload size is implied by
 * the id class (1, 2 or 4 bytes). Only ids 192+ carry a varint length. Writing a
 * length prefix for the lower classes was the bug that made every generated file
 * parse as garbage.
 */
function headerSize(event: RawEvent): number {
  if (event.id < 192) return 1;
  let value = event.size;
  let bytes = 2;
  while (value >= 0x80) {
    value >>>= 7;
    bytes += 1;
  }
  return bytes;
}

/**
 * Write one event, reproducing the id/length encoding FL uses.
 *
 * Assembled into a pre-sized buffer rather than an array with spread: a Kontakt
 * channel carries a 556 KB state block, and `push(...payload)` overflows the
 * argument limit long before that.
 */
function writeEvent(out: Uint8Array, at: number, bytes: Uint8Array, event: RawEvent): number {
  let cursor = at;
  out[cursor++] = event.id;
  const size = event.size;
  if (event.id >= 192) {
    let value = size;
    while (value >= 0x80) {
      out[cursor++] = (value & 0x7f) | 0x80;
      value >>>= 7;
    }
    out[cursor++] = value;
  }
  // Ids below 192 carry their payload straight after the id.
  out.set(bytes.subarray(event.payloadOffset, event.payloadOffset + size), cursor);
  return cursor + size;
}

function u32le(value: number): number[] {
  return [value & 0xff, (value >> 8) & 0xff, (value >> 16) & 0xff, (value >> 24) & 0xff];
}

function u16le(value: number): number[] {
  return [value & 0xff, (value >> 8) & 0xff];
}

/**
 * Build an `.fst` for one channel.
 *
 * Header format 32 is what distinguishes a channel preset from a project; every
 * other field mirrors the source file so the preset inherits the same PPQ and
 * text encoding the events were written with.
 */
export function buildFst(bytes: Uint8Array, layout: FlpLayout, order: number): Uint8Array | null {
  const channelEvents = channelEventRange(layout, order);
  if (channelEvents.length === 0) return null;

  /*
   * Real presets open with the FL version event (199) before the channel starts.
   * It lives at the top of the project's stream, far from any channel, so it has
   * to be carried over explicitly — a preset without it would make FL guess.
   */
  const version = layout.events.find((event) => event.id === VERSION_EVENT_ID);
  const events = version ? [version, ...channelEvents] : channelEvents;

  let payloadLength = 0;
  for (const event of events) payloadLength += headerSize(event) + event.size;

  const HEADER = 22;
  const out = new Uint8Array(HEADER + payloadLength);
  // FLhd: magic, header length 6, format 32 (channel preset), one channel, ppq.
  out.set([0x46, 0x4c, 0x68, 0x64], 0);
  out.set(u32le(6), 4);
  out.set(u16le(32), 8);
  out.set(u16le(1), 10);
  const ppq = bytes.length >= 14 ? bytes[12] | (bytes[13] << 8) : 96;
  out.set(u16le(ppq || 96), 12);
  // FLdt: magic, payload length, payload.
  out.set([0x46, 0x4c, 0x64, 0x74], 14);
  out.set(u32le(payloadLength), 18);

  let at = HEADER;
  for (const event of events) at = writeEvent(out, at, bytes, event);
  return out;
}

/** Human-readable size, for the UI. */
export function formatBytes(value: number): string {
  if (value < 1024) return `${value} B`;
  if (value < 1024 * 1024) return `${(value / 1024).toFixed(1)} KB`;
  return `${(value / 1024 / 1024).toFixed(1)} MB`;
}

/** One channel that can be pulled out of a project. */
export type ExtractableChannel = {
  /** Position in the project's channel order, which is what buildFst takes. */
  order: number;
  startOffset: number;
  eventCount: number;
  /** Byte size the resulting preset would have, header included. */
  presetSize: number;
  hasPluginState: boolean;
};

/**
 * List every channel that can be extracted, with the size each preset would be.
 *
 * Cheap enough to run on a 46 MB project: it reuses the single scan pass and only
 * counts bytes, it does not build the presets.
 */
export function listExtractableChannels(layout: FlpLayout): ExtractableChannel[] {
  // buildFst prepends the version event, so the estimate has to count it too —
  // otherwise every size is short by exactly one event.
  const version = layout.events.find((event) => event.id === VERSION_EVENT_ID);
  const versionCost = version ? headerSize(version) + version.size : 0;

  const out: ExtractableChannel[] = [];
  for (let order = 0; order < layout.channelStarts.length; order++) {
    const events = channelEventRange(layout, order);
    if (events.length === 0) continue;
    let payload = versionCost;
    for (const event of events) payload += headerSize(event) + event.size;
    out.push({
      order,
      startOffset: layout.channelStarts[order],
      eventCount: events.length + (version ? 1 : 0),
      presetSize: 22 + payload,
      hasPluginState: events.some((event) => event.id === 213),
    });
  }
  return out;
}