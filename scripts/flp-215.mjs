import { readFileSync } from "node:fs";
import { scanFlp, channelEventRange } from "../src/flp/fst.ts";
import { parseFlp } from "../src/flp/project.ts";

/**
 * Decode event 215 (168 bytes, once per channel).
 *
 * Strategy: collect one sample per channel, then find which byte positions vary.
 * Positions that never vary across 322 channels are structural (flags, sizes,
 * defaults); positions that vary carry data, and their variation pattern hints at
 * what the field means.
 */

const bytes = new Uint8Array(readFileSync(
  "C:/Users/ab853/Documents/Image-Line/FL Studio/Projects/Backup/LiMiNAL DRiVE PART 2 (autosaved at 19h37).flp",
));
const layout = scanFlp(bytes);
const project = parseFlp(bytes);

const samples = [];
for (let order = 0; order < layout.channelStarts.length; order++) {
  const e = channelEventRange(layout, order).find((x) => x.id === 215);
  if (!e) continue;
  samples.push({
    order,
    name: project.channels[order]?.name ?? "",
    kind: project.channels[order]?.kind,
    buf: Buffer.from(bytes.subarray(e.payloadOffset, e.payloadOffset + e.size)),
    size: e.size,
  });
}

console.log(`收集到 ${samples.length} 个 215 样本`);
const sizes = new Map();
for (const s of samples) sizes.set(s.size, (sizes.get(s.size) ?? 0) + 1);
console.log(`size 分布: ${[...sizes.entries()].map(([z, n]) => `${z}×${n}`).join(" ")}`);

const base = samples.filter((s) => s.size === 168);
console.log(`\n用 ${base.length} 个 168 字节样本分析`);

// 找变化位置
const varying = [];
const constant = [];
for (let i = 0; i < 168; i++) {
  const values = new Set(base.map((s) => s.buf[i]));
  if (values.size === 1) constant.push(i);
  else varying.push({ at: i, count: values.size, sample: [...values].slice(0, 5) });
}

console.log(`\n恒定位置 ${constant.length}/168，变化位置 ${varying.length}`);
console.log(`\n变化位置（按字节）：`);
for (const v of varying) {
  const i32 = Math.floor(v.at / 4);
  const byteInWord = v.at % 4;
  console.log(`  字节 ${String(v.at).padStart(3)} (i32[${i32}] 第${byteInWord}字节): ${v.count} 种值, 例 ${v.sample.map((x) => x.toString(16).padStart(2, "0")).join(",")}`);
}
