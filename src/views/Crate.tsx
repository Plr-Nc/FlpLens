import { useMemo, useState } from 'react';
import type { Project } from '../flp/project.ts';
import {
  buildCrate,
  patternToMidi,
  channelsToSheet,
  countSelected,
  describeExport,
  EMPTY_SELECTION,
  insertsToSheet,
  toggleSelection,
  type CrateItem,
  type CrateKind,
  type CrateSelection,
} from '../flp/crate.ts';
import { safeFileName } from '../components/saveFile.ts';

/**
 * Cross-project transfer.
 *
 * Pick pieces of the open project, then write them out in the three forms FL
 * Studio accepts from a drag: a `.mid` per pattern, and a readable sheet for
 * channel parameters and effect chains. Nothing here writes FL's own binary
 * formats — that is a deliberate boundary, and the UI says so where it matters.
 */
export function Crate(props: { project: Project; fileName: string | null }) {
  const { project, fileName } = props;
  const crate = useMemo(() => buildCrate(project), [project]);
  const [selection, setSelection] = useState<CrateSelection>(EMPTY_SELECTION);
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<CrateKind | 'all'>('all');
  const [status, setStatus] = useState('');

  const baseName = safeFileName((fileName ?? 'project').replace(/\.flp$/i, ''), 'project');
  const selectedCount = countSelected(selection);

  const needle = query.trim().toLowerCase();
  const visible = (kind: CrateKind): CrateItem[] => {
    const items = kind === 'pattern' ? crate.patterns : kind === 'channel' ? crate.channels : crate.inserts;
    return needle ? items.filter((item) => item.haystack.includes(needle)) : items;
  };

  const toggle = (kind: CrateKind, index: number) =>
    setSelection((current) => toggleSelection(current, kind, index));

  const isSelected = (kind: CrateKind, index: number) => {
    const key = kind === 'pattern' ? 'patterns' : kind === 'channel' ? 'channels' : 'inserts';
    return selection[key].includes(index);
  };

  /* ---- export ---------------------------------------------------------- */

  const writeMidi = async (): Promise<number> => {
    let written = 0;
    for (const index of selection.patterns) {
      const pattern = project.patterns.find((p) => p.index === index);
      if (!pattern) continue;
      const bytes = patternToMidi(project, pattern);
      const name = `${baseName}.${safeFileName(pattern.name || `pattern-${index + 1}`)}.mid`;
      // `Uint8Array<ArrayBufferLike>` is not a `BlobPart` under TS 5.8; a plain
      // ArrayBuffer view of the same bytes is.
      const blob = new Blob([bytes.slice().buffer as ArrayBuffer], { type: 'audio/midi' });
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = name;
      anchor.click();
      URL.revokeObjectURL(url);
      written += 1;
      // Give the browser a tick between downloads; several same-tick clicks get
      // collapsed into one by Chromium.
      await new Promise((resolve) => setTimeout(resolve, 120));
    }
    return written;
  };

  const writeSheet = async (): Promise<number> => {
    const sections: string[] = [];
    if (selection.channels.length) sections.push(channelsToSheet(project, selection.channels));
    if (selection.inserts.length) sections.push(insertsToSheet(project, selection.inserts));
    if (sections.length === 0) return 0;

    const text = sections.join('\n\n---\n\n');
    const blob = new Blob([`\uFEFF${text}`], { type: 'text/markdown' });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = `${baseName}.搬运清单.md`;
    anchor.click();
    URL.revokeObjectURL(url);
    return sections.length;
  };

  const doExport = async () => {
    if (selectedCount === 0) {
      setStatus('先勾选要从源工程带走的内容');
      return;
    }
    setStatus('正在导出…');
    try {
      const midi = selection.patterns.length ? await writeMidi() : 0;
      const sheets = selection.channels.length || selection.inserts.length ? await writeSheet() : 0;
      setStatus(
        `${describeExport(selection)}` +
          (midi > 1 ? `（${midi} 个 MIDI 文件逐个下载，留意浏览器是否拦截）` : '') +
          (sheets ? ' · 清单已下载' : ''),
      );
    } catch (error) {
      setStatus(`导出失败：${error instanceof Error ? error.message : '未知错误'}`);
    }
  };

  const clear = () => setSelection(EMPTY_SELECTION);
  const selectAllPatterns = () =>
    setSelection((current) => ({
      ...current,
      patterns: current.patterns.length === crate.patterns.length
        ? []
        : crate.patterns.map((item) => item.index),
    }));

  return (
    <div className="panel crate">
      <div className="crate-head">
        <div>
          <div className="crate-title">搬运 · 把源工程的内容带去别的工程</div>
          <div className="crate-sub">
            勾选要带走的内容，导出后在 FL Studio 里拖进去。不写入任何 FL 工程文件。
          </div>
        </div>
        <div className="crate-actions">
          <button onClick={doExport} disabled={selectedCount === 0}>
            导出已选 {selectedCount > 0 ? `（${selectedCount}）` : ''}
          </button>
          <button onClick={clear} disabled={selectedCount === 0}>
            清空
          </button>
        </div>
      </div>

      <div className="crate-bar">
        <input
          className="crate-filter"
          placeholder="搜索样式 / 通道 / 效果器"
          value={query}
          spellCheck={false}
          onChange={(event) => setQuery(event.target.value)}
        />
        {(['all', 'pattern', 'channel', 'insert'] as const).map((kind) => (
          <button
            key={kind}
            className={'crate-tab' + (filter === kind ? ' is-active' : '')}
            onClick={() => setFilter(kind)}
          >
            {kind === 'all'
              ? '全部'
              : kind === 'pattern'
                ? `样式 ${crate.patterns.length}`
                : kind === 'channel'
                  ? `通道 ${crate.channels.length}`
                  : `混音 ${crate.inserts.length}`}
          </button>
        ))}
        <button className="crate-tab crate-all" onClick={selectAllPatterns}>
          {selection.patterns.length === crate.patterns.length ? '取消全选样式' : '全选样式'}
        </button>
      </div>

      <div className="crate-list">
        {(filter === 'all' || filter === 'pattern') && (
          <Group
            title="样式"
            note="导出 .mid，拖进 FL 会建成新样式"
            items={visible('pattern')}
            kind="pattern"
            isSelected={isSelected}
            onToggle={toggle}
            empty="这个工程没有含音符的样式"
          />
        )}
        {(filter === 'all' || filter === 'channel') && (
          <Group
            title="通道"
            note="导出参数与采样路径，照着在新工程里重建"
            items={visible('channel')}
            kind="channel"
            isSelected={isSelected}
            onToggle={toggle}
            empty="没有匹配的通道"
          />
        )}
        {(filter === 'all' || filter === 'insert') && (
          <Group
            title="混音 insert"
            note="导出效果器链，照着在新工程里排"
            items={visible('insert')}
            kind="insert"
            isSelected={isSelected}
            onToggle={toggle}
            empty="没有带效果的 insert"
          />
        )}
      </div>

      <div className="crate-foot">
        <span>
          <b>拖进 FL 会怎样：</b>
          .mid → 新样式　·　采样文件 → 新 sampler 通道　·　参数与效果器链 → 手动照抄
        </span>
        <span className="crate-note">
          通道状态无法自动灌回 FL：那需要写 FL 的私有格式，本项目不做。
        </span>
      </div>

      {status && <div className="crate-status">{status}</div>}
    </div>
  );
}

function Group(props: {
  title: string;
  note: string;
  items: CrateItem[];
  kind: CrateKind;
  isSelected: (kind: CrateKind, index: number) => boolean;
  onToggle: (kind: CrateKind, index: number) => void;
  empty: string;
}) {
  return (
    <section className="crate-group">
      <div className="crate-group-head">
        <span className="crate-group-title">{props.title}</span>
        <span className="crate-group-count">{props.items.length}</span>
        <span className="crate-group-note">{props.note}</span>
      </div>
      {props.items.length === 0 ? (
        <div className="crate-empty">{props.empty}</div>
      ) : (
        props.items.map((item) => {
          const checked = props.isSelected(props.kind, item.index);
          return (
            <label className={'crate-item' + (checked ? ' is-checked' : '')} key={`${props.kind}-${item.index}`}>
              <input
                type="checkbox"
                checked={checked}
                onChange={() => props.onToggle(props.kind, item.index)}
              />
              <span className="crate-item-label">{item.label}</span>
              <span className="crate-item-detail">{item.detail}</span>
            </label>
          );
        })
      )}
    </section>
  );
}
