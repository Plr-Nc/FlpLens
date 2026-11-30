import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildCrate,
  channelsToSheet,
  countSelected,
  describeExport,
  EMPTY_SELECTION,
  insertsToSheet,
  patternToMidi,
  toggleSelection,
} from '../src/flp/crate.ts';

function project(overrides = {}) {
  return {
    meta: { ppq: 96, tempo: 140, timeSignature: { numerator: 4, denominator: 4 } },
    channels: [],
    patterns: [],
    mixer: [],
    ...overrides,
  };
}

const channel = (index, extra = {}) => ({
  index,
  kind: 2,
  name: `ch${index}`,
  internalName: '',
  vst: null,
  samplePath: '',
  volume: null,
  pan: null,
  ...extra,
});

const note = (channelIndex, position = 0) => ({
  position,
  length: 96,
  key: 60,
  channel: channelIndex,
  velocity: 100,
  pan: 0,
  pattern: 0,
});

test('crate lists only patterns that carry notes', () => {
  const p = project({
    patterns: [
      { index: 0, name: 'Intro', color: null, notes: [note(0), note(0, 96)] },
      { index: 1, name: '', color: null, notes: [] },
      { index: 2, name: 'Chorus', color: null, notes: [note(1)] },
    ],
  });
  const crate = buildCrate(p);
  assert.deepEqual(
    crate.patterns.map((item) => item.label),
    ['Intro', 'Chorus'],
  );
  assert.equal(crate.patterns[0].detail, '2 音符 · 1 个通道');
});

test('crate lists mixer inserts that actually carry effects', () => {
  const p = project({
    mixer: [
      { index: 0, name: 'Master', color: null, slots: [{ index: 0, internalName: 'Fruity Limiter', name: '', vst: null }] },
      { index: 1, name: 'Empty', color: null, slots: [{ index: 0, internalName: '', name: '', vst: null }] },
    ],
  });
  const crate = buildCrate(p);
  assert.equal(crate.inserts.length, 1);
  assert.equal(crate.inserts[0].label, 'Master');
  assert.match(crate.inserts[0].detail, /Fruity Limiter/);
});

test('selection toggles on and off', () => {
  let selection = EMPTY_SELECTION;
  selection = toggleSelection(selection, 'pattern', 3);
  assert.deepEqual(selection.patterns, [3]);
  assert.equal(countSelected(selection), 1);

  selection = toggleSelection(selection, 'channel', 7);
  assert.equal(countSelected(selection), 2);

  selection = toggleSelection(selection, 'pattern', 3);
  assert.deepEqual(selection.patterns, []);
  assert.equal(countSelected(selection), 1);
  // Untouched groups survive.
  assert.deepEqual(selection.channels, [7]);
});

test('channel sheet contains levels, plugin and sample path', () => {
  const p = project({
    channels: [
      channel(0, { name: 'Kick', volume: 0.78, pan: 0, samplePath: 'D:/Samples/kick.wav' }),
      channel(1, { name: 'Bass', volume: 0.5, pan: -0.5, vst: { name: 'Serum', vendor: 'Xfer', path: '' } }),
    ],
  });
  const sheet = channelsToSheet(p, [0, 1]);
  assert.match(sheet, /\| 1 \| Kick \|/);
  assert.match(sheet, /\+0\.0 dB/);
  assert.match(sheet, /左 50/);
  assert.match(sheet, /Serum/);
  assert.match(sheet, /D:\/Samples\/kick\.wav/);
});

test('channel sheet with nothing selected says so instead of throwing', () => {
  const sheet = channelsToSheet(project(), []);
  assert.match(sheet, /未选择/);
});

test('insert sheet keeps the signal order', () => {
  const p = project({
    mixer: [
      {
        index: 2,
        name: 'Drum Bus',
        color: null,
        slots: [
          { index: 0, internalName: 'Fruity Soft Clipper', name: '', vst: null },
          { index: 1, internalName: '', name: 'Pro-L 2', vst: null },
        ],
      },
    ],
  });
  const sheet = insertsToSheet(p, [2]);
  const lines = sheet.split('\n');
  const first = lines.findIndex((line) => line.includes('Fruity Soft Clipper'));
  const second = lines.findIndex((line) => line.includes('Pro-L 2'));
  assert.ok(first > 0 && second > first, '效果器顺序应保持');
});

test('export summary names what was produced', () => {
  assert.match(
    describeExport({ patterns: [0, 1], channels: [2], inserts: [] }),
    /2 个 MIDI、1 个通道参数/,
  );
  assert.match(describeExport(EMPTY_SELECTION), /没有选择/);
});

test('a pattern converts to a well-formed MIDI file', () => {
  const p = project({
    channels: [channel(0, { name: 'Bass', volume: 0.78 }), channel(1, { name: 'Lead' })],
    patterns: [
      {
        index: 0,
        name: 'Chorus',
        color: null,
        notes: [note(0, 0), note(0, 96), note(1, 48)],
      },
    ],
  });
  const bytes = patternToMidi(p, p.patterns[0]);

  assert.equal(String.fromCharCode(...bytes.slice(0, 4)), 'MThd');
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  assert.equal(view.getUint16(8), 1, 'format 1');
  const declared = view.getUint16(10);
  assert.equal(view.getUint16(12), 96, 'ppq 沿用工程设置');

  // One conductor track (tempo + time signature) plus one track per channel.
  assert.equal(declared, 3);
  let at = 8 + view.getUint32(4);
  let chunks = 0;
  while (at < bytes.length) {
    assert.equal(String.fromCharCode(...bytes.slice(at, at + 4)), 'MTrk');
    const length = new DataView(bytes.buffer, bytes.byteOffset).getUint32(at + 4);
    chunks += 1;
    at += 8 + length;
  }
  assert.equal(chunks, declared, 'header 的轨道数必须等于实际块数');
});
