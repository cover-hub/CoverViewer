// 옮긴 기록 창: 옮긴 묶음 목록과 되돌리기 (MoveDialog).
import { useMemo } from 'react'
import type { MoveEntry, VideoRootInfo } from '@shared/videoTypes'
import { useMinuteNow } from '../../clock'
import { destLabel, parentDir, SEP } from '../../moveHelpers'
import { relativeTime } from '../../util'

/** 옮긴 기록: 한 번에 옮긴 묶음마다 (최근 것 먼저) */
export function MoveLog({ log, roots, onUndo }: { log: MoveEntry[]; roots: Map<string, VideoRootInfo>; onUndo(batch: string, count: number): void }) {
  const now = useMinuteNow()
  const batches = useMemo(() => {
    const m = new Map<string, MoveEntry[]>()
    for (const e of log) m.set(e.batch, [...(m.get(e.batch) ?? []), e])
    return [...m.entries()]
      .map(([batch, list]) => ({ batch, list, at: Math.max(...list.map((e) => e.at)) }))
      .sort((a, b) => b.at - a.at)
      .slice(0, 60)
  }, [log])
  if (!batches.length) return <p className="muted">옮긴 기록이 없습니다.</p>
  const where = (e: MoveEntry, side: 'from' | 'to') => destLabel({ root: e[side][0], dir: parentDir(e[side][1]) }, roots)
  return (
    <ul className="move-log">
      {batches.map(({ batch, list, at }) => {
        const left = list.filter((e) => !e.undone)
        const froms = [...new Set(list.map((e) => where(e, 'from')))]
        return (
          <li key={batch} className={left.length ? '' : 'undone'}>
            <span className="muted small">{relativeTime(at, now)}</span>
            <span className="ml-where" title={`${froms.join(', ')} → ${where(list[0], 'to')}`}>
              <b>{list.length}개</b> → {where(list[0], 'to')} <span className="muted">(원래: {froms.length > 1 ? `${froms[0]} 외 ${froms.length - 1}곳` : froms[0]})</span>
              {list.some((e) => e.copied) && <span className="warn-tag">다른 드라이브</span>}
            </span>
            {left.length ? (
              <button className="btn small" onClick={() => onUndo(batch, left.length)}>
                되돌리기{left.length < list.length ? ` (${left.length}개)` : ''}
              </button>
            ) : (
              <span className="muted small">되돌림</span>
            )}
            <details>
              <summary>파일 {list.length}개</summary>
              <ul>
                {list.map((e) => (
                  <li key={e.id}>
                    {e.to[1].split(SEP).pop()}
                    {e.subs.length ? ` (자막 ${e.subs.length})` : ''}
                    {e.undone ? ' · 되돌림' : ''}
                  </li>
                ))}
              </ul>
            </details>
          </li>
        )
      })}
    </ul>
  )
}
