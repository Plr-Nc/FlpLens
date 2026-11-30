import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { scanFlp, buildFst } from "../src/flp/fst.ts";

/**
 * Round 2: start from the user's own default 3x Osc state, which has no unusual
 * plugin settings, so any visible change must come from the bytes we touch.
 *
 * A written-channel state is already a finished `.fst`; editing one field and
 * reserialising it keeps everything else byte-identical.
 */

const BASE = "C:/Users/ab853/Desktop/fsttest/3xosc/A1-default(通道).fst";
const OUT = "J:/STUDY/Github/flp-viewer/_fst-test/exp2";
mkdirSync(OUT, { recursive: true });

const bytes = new Uint8Array(readFileSync(BASE));
const layout = scanFlp(bytes);
const level = layout.events.find((e) => e.id === 219);
if (!level) throw new Error("A1 里没有 219");

const p = bytes.subarray(level.payloadOffset, level.payloadOffset + level.size);
const i32 = [];
for (let i = 0; i + 4 <= p.length; i += 4) i32.push(new DataView(p.buffer, p.byteOffset).getUint32(i, true));
console.log(`A1 的 219 (${level.size} 字节) = [${i32.join(", ")}]`);
console.log(`音量字段在绝对偏移 ${level.payloadOffset + 4}，原值 ${i32[1]}`);

const volumeAt = level.payloadOffset + 4;

// 只改音量，其他一律不动
const variants = [
  { name: "W0-vol-default-10000", value: 10000, note: "0 dB 基准" },
  { name: "W1-vol-7079", value: 7079, note: "待测（猜测 -3 dB）" },
  { name: "W2-vol-5000", value: 5000, note: "待测（猜测 -6 dB）" },
];

for (const v of variants) {
  const copy = new Uint8Array(bytes);
  new DataView(copy.buffer, copy.byteOffset, copy.byteLength).setUint32(volumeAt, v.value, true);
  writeFileSync(`${OUT}/${v.name}.fst`, copy);
  console.log(`  ${v.name}.fst  ${copy.length} 字节  音量=${v.value}  ${v.note}`);
}

// 自检
const files = variants.map((v) => readFileSync(`${OUT}/${v.name}.fst`));
for (let i = 1; i < files.length; i++) {
  let diffs = 0;
  const positions = [];
  for (let k = 0; k < files[0].length; k++) {
    if (files[0][k] !== files[i][k]) { diffs++; positions.push(k); }
  }
  console.log(`  W0 vs ${variants[i].name}: 差异 ${diffs} 处 @ ${positions.join(",")}`);
}
