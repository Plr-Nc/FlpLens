import { useEffect, useMemo, useState } from 'react';
import type { Note, Pattern, Project } from '../flp/project.ts';
import { TimelineView } from '../components/TimelineView.tsx';
import { ExportMidi } from '../components/ExportMidi.tsx';

const LOW_KEY = 21;
const HIGH_KEY = 108;
const KEY_HEAD = 34;
const LANE_DEFAULT = 96;

/** Which note property the bottom strip plots. */
type ControlParam = 'velocity' | 'pan' | 'length' | 'key';

const PARAMS: Array<{ id: ControlParam; label: string }> = [
  { id: 'velocity', label: '力度' },
  { id: 'pan', label: '声像' },
  { id: 'length', label: '时值' },
  { id: 'key', label: '音高' },
];

const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];

function noteName(key: number): string {
  return `${NOTE_NAMES[((key % 12) + 12) % 12]}${Math.floor(key / 12) - 1}`;
}

export function StyleView(props: {
  /** Channel to filter by when the view opens; the chips can still override. */
  focusChannel?: number | null;
  project: Project;
  pattern: Pattern | null;
  ppq: number;
  /** Channel indices that actually appear in this pattern. */
  onPickPattern: (index: number) => void;
}) {
  const { pattern, project } = props;
  const [rowHeight, setRowHeight] = useState(12);

  /*
   * Selecting a channel in the rack re-targets the filter without remounting the
   * view — remounting would also reset row height and the control-lane setting,
   * which the user tuned deliberately.
   */
  useEffect(() => {
    if (props.focusChannel !== null && props.focusChannel !== undefined) {
      setChannelFilter(props.focusChannel);
    }
  }, [props.focusChannel]);
  /*
   * The channel filter starts from whatever the rack has selected, so clicking a
   * channel on the right actually goes somewhere. It still resets when a
   * different pattern is opened — the filter belongs to the pattern being read.
   */
  const [channelFilter, setChannelFilter] = useState<number | 'all'>(props.focusChannel ?? 'all');
  const [param, setParam] = useState<ControlParam>('velocity');
  const [laneHeight, setLaneHeight] = useState(LANE_DEFAULT);
  const [selectedNote, setSelectedNote] = useState<{ note: Note; index: number } | null>(null);

  const notes = pattern?.notes ?? [];

  const channelsInPattern = useMemo(() => {
    const seen = new Map<number, number>();
    for (const note of notes) seen.set(note.channel, (seen.get(note.channel) ?? 0) + 1);
    return [...seen.entries()].sort((a, b) => a[0] - b[0]);
  }, [notes]);

  const visibleNotes = useMemo(
    () => (channelFilter === 'all' ? notes : notes.filter((note) => note.channel === channelFilter)),
    [notes, channelFilter],
  );

  const bounds = useMemo(() => {
    if (visibleNotes.length === 0) return null;
    let maxTick = 0;
    let low = 127;
    let high = 0;
    for (const note of visibleNotes) {
      const end = note.position + note.length;
      if (end > maxTick) maxTick = end;
      if (note.key < low) low = note.key;
      if (note.key > high) high = note.key;
    }
    return { maxTick, low: Math.max(LOW_KEY, low - 2), high: Math.min(HIGH_KEY, high + 2) };
  }, [visibleNotes]);

  const ppq = props.ppq || 96;

  if (!pattern) {
    return <div className="empty">左边选一个样式</div>;
  }

  const totalTicks = Math.max((bounds?.maxTick ?? 0) + ppq, ppq * 8);
  const low = bounds?.low ?? 48;
  const high = bounds?.high ?? 72;
  const keyCount = high - low + 1;
  const span = Math.max(1, high - low);


  return (
    <div className="style-view">
      <div className="style-head">
        <ExportMidi project={project} pattern={pattern} ppq={ppq} />
        <span className="style-title">{pattern.name || `样式 ${pattern.index + 1}`}</span>
        <div className="style-channels">
          <button
            className={'chip' + (channelFilter === 'all' ? ' active' : '')}
            onClick={() => {
              setChannelFilter('all');
              setSelectedNote(null);
            }}
          >
            全部 <em>{notes.length}</em>
          </button>
          {channelsInPattern.map(([index, count]) => {
            const entry = project.channels.find((c) => c.index === index);
            return (
              <button
                key={index}
                className={'chip' + (channelFilter === index ? ' active' : '')}
                style={entry?.color ? { borderColor: channelFilter === index ? undefined : entry.color } : undefined}
                title={`通道 ${index + 1}`}
                onClick={() => {
                  setChannelFilter(index);
                  setSelectedNote(null);
                }}
              >
                {entry?.name || `通道 ${index + 1}`} <em>{count}</em>
              </button>
            );
          })}
        </div>
      </div>

      <TimelineView
        key={`${pattern.index}-${channelFilter}`}
        className="pr-timeline"
        totalTicks={totalTicks}
        leadingInset={KEY_HEAD}
        ppq={ppq}
        initialPxPerBeat={48}
        minPxPerBeat={6}
        maxPxPerBeat={400}
        rowHeight={rowHeight}
        minRowHeight={4}
        maxRowHeight={26}
        onRowHeightChange={setRowHeight}
        smoothZoom={visibleNotes.length <= 800}
        laneHeight={laneHeight}
        onLaneHeightChange={setLaneHeight}
        minLaneHeight={70}
        maxLaneHeight={260}
        laneHeader={
          <>
            <span className="lane-label">当前显示</span>
            <select
              className="lane-select"
              value={param}
              onChange={(event) => setParam(event.target.value as ControlParam)}
            >
              {PARAMS.map((entry) => (
                <option key={entry.id} value={entry.id}>
                  {entry.label}
                </option>
              ))}
            </select>
            <span className="lane-hint">
              {param === 'velocity' && `0 – 127 · 当前 ${selectedNote?.note.velocity ?? '—'}`}
              {param === 'pan' && `L 0 / C 64 / R 127 · 当前 ${selectedNote?.note.pan ?? '—'}`}
              {param === 'length' && `最长 4 拍 · 当前 ${selectedNote ? (selectedNote.note.length / ppq).toFixed(2) : '—'} 拍`}
              {param === 'key' && `MIDI ${low} – ${high} · 当前 ${selectedNote?.note.key ?? '—'}`}
            </span>
          </>
        }
        renderControlLane={({ pxPerTick }) => (
          <>
            <div className="lane-axis" />
            {visibleNotes.map((note, index) => {
              const value =
                param === 'velocity'
                  ? note.velocity / 127
                  : param === 'pan'
                    ? note.pan / 128
                    : param === 'length'
                      ? Math.min(1, note.length / (ppq * 4))
                      : (note.key - low) / span;
              // 5px grip + 24px header sit above the bars.
              const bodyHeight = Math.max(18, laneHeight - 29);
              const height = Math.max(3, Math.min(1, Math.max(0, value)) * (bodyHeight - 8));
              return (
                <div
                  key={index}
                  className={
                    'lane-bar' +
                    (note.channel % 2 === 1 ? ' alt' : '') +
                    (selectedNote?.index === index ? ' current' : '')
                  }
                  style={{
                    // The lane track is already inset by the key column, so the
                    // bar uses raw tick space — adding KEY_HEAD again would
                    // offset every bar by 34 px from its note.
                    left: note.position * pxPerTick,
                    height,
                  }}
                  title={`${PARAMS.find((entry) => entry.id === param)?.label} = ${
                    param === 'velocity'
                      ? note.velocity
                      : param === 'pan'
                        ? note.pan
                        : param === 'length'
                          ? `${(note.length / ppq).toFixed(2)} 拍`
                          : note.key
                  }`}
                />
              );
            })}
          </>
        )}
        renderRuler={({ pxPerTick }) => {
          const beatPx = ppq * pxPerTick;
          const beats = Math.ceil(totalTicks / ppq) + 1;
          return Array.from({ length: beats }, (_, beat) => (
            <span
              key={beat}
              className={'tl-tick' + (beat % 4 === 0 ? ' bar' : '')}
              style={{ left: KEY_HEAD + beat * beatPx }}
            >
              {beat % 4 === 0 ? beat / 4 + 1 : ''}
            </span>
          ));
        }}
        renderOverview={() => (
          <>
            {visibleNotes.map((note, index) => (
              <div
                key={index}
                className="ov-note"
                style={{
                  left: `${(note.position / totalTicks) * 100}%`,
                  width: `${Math.max(0.4, (note.length / totalTicks) * 100)}%`,
                  top: `${((high - note.key) / span) * 92}%`,
                }}
              />
            ))}
          </>
        )}
        renderContent={({ pxPerTick, viewport }) => {
          const ROW_SLACK = 4;
          const TIME_SLACK_PX = 600;
          const rowH = Math.max(1, rowHeight);
          const firstIndex = Math.max(0, Math.floor(viewport.top / rowH) - ROW_SLACK);
          const lastIndex = Math.min(
            keyCount - 1,
            Math.ceil((viewport.top + viewport.height) / rowH) + ROW_SLACK,
          );
          const tickStart = (viewport.left - TIME_SLACK_PX - KEY_HEAD) / pxPerTick;
          const tickEnd = (viewport.left + viewport.width + TIME_SLACK_PX - KEY_HEAD) / pxPerTick;

          return (
            <div style={{ position: 'relative', height: `calc(var(--row-h) * ${keyCount})` }}>
              {Array.from({ length: lastIndex - firstIndex + 1 }, (_, offset) => {
                const index = firstIndex + offset;
                const key = high - index;
                const isC = key % 12 === 0;
                const isBlack = [1, 3, 6, 8, 10].includes(((key % 12) + 12) % 12);
                return (
                  <div
                    key={key}
                    className={
                      'pr-key-row' + (isC ? ' c' : '') + (isBlack ? ' black' : '')
                    }
                    style={{ top: `calc(var(--row-h) * ${index})`, height: 'var(--row-h)' }}
                  >
                    {/* Every key is labelled; the size follows the row height so
                        it stays legible whether rows are 4px or 26px tall. */}
                    <span
                      className={'pr-key-label' + (isC ? ' c' : '') + (isBlack ? ' black' : '')}
                      style={{
                        lineHeight: 'var(--row-h)',
                        fontSize: 'clamp(5px, calc(var(--row-h) - 2px), 11px)',
                      }}
                    >
                      {noteName(key)}
                    </span>
                  </div>
                );
              })}
              {visibleNotes.map((note, index) => {
                // Only notes inside the visible key/time rectangle get a node.
                if (
                  note.position + note.length < tickStart ||
                  note.position > tickEnd ||
                  note.key > high - firstIndex ||
                  note.key < high - lastIndex
                ) {
                  return null;
                }
                const selected = selectedNote?.index === index;
                const noteWidth = Math.max(2, note.length * pxPerTick);
                // Name the pitch inside the note when there is room for it; a
                // 3px sliver just stays a colour block.
                const showLabel = noteWidth >= 24 && rowHeight >= 8;
                return (
                  <div
                    key={index}
                    className={
                      'pr-note' +
                      (note.channel % 2 === 1 ? ' alt' : '') +
                      (selected ? ' selected' : '')
                    }
                    style={{
                      left: KEY_HEAD + note.position * pxPerTick,
                      top: `calc(var(--row-h) * ${high - note.key})`,
                      width: noteWidth,
                      height: 'calc(var(--row-h) - 1px)',
                      // Velocity drives lightness, the way FL shades notes.
                      filter: `brightness(${(0.5 + (note.velocity / 127) * 0.75).toFixed(2)})`,
                    }}
                    title={`${noteName(note.key)} · 力度 ${note.velocity} · 声像 ${note.pan}`}
                    onClick={() => setSelectedNote({ note, index })}
                  >
                    {showLabel && (
                      <span
                        className="pr-note-label"
                        style={{ fontSize: 'clamp(5px, calc(var(--row-h) - 3px), 10px)' }}
                      >
                        {noteName(note.key)}
                      </span>
                    )}
                  </div>
                );
              })}
            </div>
          );
        }}
      />

    </div>
  );
}
