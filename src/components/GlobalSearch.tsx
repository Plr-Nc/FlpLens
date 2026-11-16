import { useEffect, useMemo, useRef, useState } from 'react';
import type { Project } from '../flp/project.ts';
import { countHits, searchProject } from '../flp/search.ts';
import type { SearchHit } from '../flp/search.ts';

/**
 * Header search across channels, patterns, effects and samples.
 *
 * `onPick` decides what a hit means — the search layer only knows indices, the
 * app knows which tab or selection that implies.
 */
export function GlobalSearch(props: {
  project: Project | null;
  onPick: (hit: SearchHit) => void;
}) {
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState(false);
  const [cursor, setCursor] = useState(0);
  const boxRef = useRef<HTMLDivElement>(null);

  const groups = useMemo(
    () => (props.project ? searchProject(props.project, query) : []),
    [props.project, query],
  );
  const flat = useMemo(() => groups.flatMap((group) => group.hits), [groups]);
  const total = countHits(groups);

  // A different project invalidates any open result panel.
  useEffect(() => {
    setQuery('');
    setOpen(false);
  }, [props.project]);

  // Click outside closes; a dropdown that stays after focus leaves feels broken.
  useEffect(() => {
    if (!open) return;
    const onDown = (event: MouseEvent) => {
      if (!boxRef.current?.contains(event.target as Node)) setOpen(false);
    };
    window.addEventListener('mousedown', onDown);
    return () => window.removeEventListener('mousedown', onDown);
  }, [open]);

  const choose = (hit: SearchHit) => {
    props.onPick(hit);
    setOpen(false);
    setQuery('');
  };

  const onKeyDown = (event: React.KeyboardEvent) => {
    if (event.key === 'Escape') {
      setOpen(false);
      return;
    }
    if (!flat.length) return;
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      setCursor((value) => (value + 1) % flat.length);
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      setCursor((value) => (value - 1 + flat.length) % flat.length);
    } else if (event.key === 'Enter') {
      event.preventDefault();
      const hit = flat[cursor];
      if (hit) choose(hit);
    }
  };

  if (!props.project) return null;

  let position = -1;

  return (
    <div className="global-search" ref={boxRef}>
      <input
        className="global-search-input"
        placeholder="搜索通道 / 样式 / 效果器 / 采样"
        value={query}
        spellCheck={false}
        onChange={(event) => {
          setQuery(event.target.value);
          setOpen(event.target.value.trim().length > 0);
          setCursor(0);
        }}
        onFocus={() => query.trim() && setOpen(true)}
        onKeyDown={onKeyDown}
      />

      {open && (
        <div className="global-search-panel">
          {total === 0 && <div className="global-search-empty">没有匹配项</div>}
          {groups.map((group) => (
            <div className="global-search-group" key={group.kind}>
              <div className="global-search-title">{group.title}</div>
              {group.hits.map((hit) => {
                position += 1;
                const active = position === cursor;
                return (
                  <button
                    key={`${hit.kind}-${hit.index}-${hit.label}`}
                    className={'global-search-hit' + (active ? ' is-active' : '')}
                    onMouseEnter={() => setCursor(flat.indexOf(hit))}
                    onClick={() => choose(hit)}
                  >
                    <span className="hit-label">{hit.label}</span>
                    <span className="hit-detail">{hit.detail}</span>
                  </button>
                );
              })}
            </div>
          ))}
          {total > 0 && (
            <div className="global-search-foot">
              {total} 个结果 · ↑↓ 选择 · Enter 跳转
            </div>
          )}
        </div>
      )}
    </div>
  );
}
