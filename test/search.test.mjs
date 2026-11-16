import { test } from 'node:test';
import assert from 'node:assert/strict';
import { countHits, searchProject } from '../src/flp/search.ts';

function project(overrides = {}) {
  return {
    meta: { version: '25.1.4.4951' },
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
  ...extra,
});

test('empty query returns nothing', () => {
  const p = project({ channels: [channel(0, { name: 'Bass' })] });
  assert.deepEqual(searchProject(p, ''), []);
  assert.deepEqual(searchProject(p, '   '), []);
});

test('matches channels by name, internal name and plugin', () => {
  const p = project({
    channels: [
      channel(0, { name: 'Bass' }),
      channel(1, { name: 'Lead', vst: { name: 'Serum', vendor: 'Xfer', path: '' } }),
      channel(2, { name: 'Pad', internalName: '3x Osc' }),
    ],
  });
  assert.equal(countHits(searchProject(p, 'bass')), 1);
  assert.equal(countHits(searchProject(p, 'serum')), 1);
  assert.equal(countHits(searchProject(p, '3x')), 1);
});

test('finds effects inside mixer inserts and names the bus', () => {
  const p = project({
    mixer: [
      {
        index: 3,
        name: 'Drum Bus',
        color: null,
        slots: [{ index: 0, internalName: 'khs Tape Stop', name: '', vst: null }],
      },
    ],
  });
  const groups = searchProject(p, 'tape');
  const plugins = groups.find((g) => g.kind === 'plugin');
  assert.ok(plugins, 'effect hit should be in its own group');
  assert.equal(plugins.hits[0].label, 'khs Tape Stop');
  assert.match(plugins.hits[0].detail, /insert 4/);
  assert.match(plugins.hits[0].detail, /Drum Bus/);
});

test('finds patterns by name and by number', () => {
  const p = project({
    patterns: [
      { index: 0, name: 'Intro', color: null, notes: [] },
      { index: 4, name: '', color: null, notes: [{ position: 0, length: 1, key: 60, channel: 0, velocity: 100, pan: 0, pattern: 4 }] },
    ],
  });
  assert.equal(countHits(searchProject(p, 'intro')), 1);
  // "样式 5" is how an unnamed pattern is displayed; the number must match.
  assert.equal(countHits(searchProject(p, '样式 5')), 1);
});

test('finds samples by file name and by channel', () => {
  const p = project({
    channels: [channel(0, { name: 'Kick', samplePath: 'D:/Samples/kick_01.wav' })],
  });
  const groups = searchProject(p, 'kick_01');
  const samples = groups.find((g) => g.kind === 'sample');
  assert.equal(samples.hits.length, 1);
  assert.equal(samples.hits[0].label, 'kick_01.wav');
});

test('groups come back in a fixed order and each is capped', () => {
  const channels = Array.from({ length: 20 }, (_, i) => channel(i, { name: `bass ${i}` }));
  const p = project({ channels });
  const groups = searchProject(p, 'bass');
  assert.equal(groups[0].kind, 'channel');
  // Per-kind cap keeps one category from burying the others.
  assert.ok(groups[0].hits.length <= 8, 'channel hits should be capped');
});

test('no match yields no groups', () => {
  const p = project({ channels: [channel(0, { name: 'Bass' })] });
  assert.deepEqual(searchProject(p, 'zzzz'), []);
});
