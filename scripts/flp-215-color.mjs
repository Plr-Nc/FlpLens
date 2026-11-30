import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { scanFlp, channelEventRange } from "../src/flp/fst.ts";
import { parseFlp } from "../src/flp/project.ts";

/**
 * Check whether i32[24] inside event 215 is the channel colour.
 *
 * Two independent readings of the same fact are compared:
 *   - the parsed `channel.color` (decoded from event 128)
 *   - the raw u32 at offset 96 of event 215
 * If they agree across all 322 channels, 215 is carrying a colour copy.
 */

const bytes = new Uint8Array(readFileSync(
  "C:/Users/ab853/Documents/Image-Line/FL Studio/Projects/Backup/LiMiNAL DRiVE PART 2 (autosaved at 19h37).flp",
));
const layout = scanFlp(bytes);
const project = parseFlp(bytes);

const rows = [];
for (let order = 0; order < layout.channelStarts.length; order++) {
  const e = channelEventRange(layout, order).find((x) => x.id === 215);
  if (!e || e.size !== 168) continue;
  const at = e.payloadOffset + 96;
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(at, true);
  const ch = project.channels[order];
  rows.push({ order, name: ch?.name ?? "", color: ch?.color ?? null, inner: v });
}

console.log(`通道数 ${rows.length}`);

// 逐通道比对
let match = 0;
const examples = [];
for (const r of rows) {
  const same = r.color !== null && (r.color >>> 0) === (r.inner >>> 0);
  if (same) match++;
  else if (examples.length < 6) examples.push(r);
}
console.log(`color 与 i32[24] 完全相等: ${match}/${rows.length}`);

if (examples.length) {
  console.log(`\n不相等的例子（前 6 个）：`);
  console.log("通道 | 名称                          | color      | i32[24]    | color 掩码后");
  for (const r of examples) {
    const c = r.color === null ? "null" : "0x" + (r.color >>> 0).toString(16).padStart(8, "0");
    const i = "0x" + (r.inner >>> 0).toString(16).padStart(8, "0");
    const masked = r.inner !== 0 ? "0x" + ((r.inner >>> 0) & 0x00ffffff).toString(16).padStart(6, "0") : "—";
    console.log(`${String(r.order).padStart(3)} | ${r.name.slice(0, 28).padEnd(28)} | ${c} | ${i} | ${masked}`);
  }
}

// 低位 24 位比对
let low24 = 0;
for (const r of rows) {
  if (r.color === null) continue;
  if (((r.color >>> 0) & 0x00ffffff) === ((r.inner >>> 0) & 0x00ffffff)) low24++;
}
console.log(`\n只看低 24 位相等: ${low24}/${rows.length}`);

// 统计选几个有代表性的通道，输出色块 HTML
const OUT = "J:/STUDY/Github/flp-viewer/_fst-test/colors";
mkdirSync(OUT, { recursive: true });
const picks = rows.filter((r) => r.inner !== 0).slice(0, 24);
let html = `<html><body style="background:#111;color:#ddd;font:12px system-ui;padding:12px">
<h3>215 的 i32[24] 与解析出的 channel.color 对比</h3>
<table><tr><th align=left>通道</th><th>名称</th><th>color</th><th>i32[24]</th></tr>`;
for (const r of picks) {
  const a = (r.color ?? 0) >>> 0;
  const b = r.inner >>> 0;
  const css = (v) => `#${(v & 0x00ffffff).toString(16).padStart(6, "0")}`;
  html += `<tr><td>${r.order}</td><td>${r.name.slice(0, 30)}</td>
    <td style="background:${css(a)};width:80px">&nbsp;</td>
    <td style="background:${css(b)};width:80px">&nbsp;</td>
    <td>0x${a.toString(16).padStart(8, "0")}</td>
    <td>0x${b.toString(16).padStart(8, "0")}</td></tr>`;
}
html += `</table></body></html>`;
writeFileSync(`${OUT}/compare.html`, html);
console.log(`\n色块对比表: ${OUT}/compare.html`);
