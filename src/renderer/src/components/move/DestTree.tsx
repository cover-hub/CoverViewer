// 옮기기 창: 옮길 곳 고르기의 폴더 나무 (MoveDialog).
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import type { MoveDir, VideoRootInfo } from '@shared/videoTypes'
import { sameDest, SEP, type Dest } from '../../moveHelpers'
import { errMsg } from '../../util'
import { Icon } from '../Icon'

const api = window.api.videos

/** 옮길 곳 고르기의 폴더 나무: 디스크에서 한 단계씩 읽는다 (훑지 않음 폴더 등은 고를 수 없다) */
export function DestTree({ root, dest, made, onPick }: { root: VideoRootInfo; dest: Dest | null; made: Map<string, string[]>; onPick(d: Dest): void }) {
  /** 폴더 경로 → 하위 폴더 (못 읽었으면 그 까닭). 없으면 읽는 중 */
  const [kids, setKids] = useState<Map<string, MoveDir[] | { error: string }>>(new Map())
  /** 사용자가 펼친 폴더 */
  const [opened, setOpened] = useState<Set<string>>(() => new Set(['']))
  /** 고른 곳의 위 폴더들은 늘 펼쳐 보인다 */
  const ancestors = useMemo(() => {
    if (!dest || dest.root !== root.id) return new Set<string>()
    const parts = dest.dir.split(SEP).filter(Boolean)
    return new Set(parts.slice(0, -1).map((_, i) => parts.slice(0, i + 1).join(SEP)))
  }, [dest, root.id])
  const openList = useMemo(() => [...new Set([...opened, ...ancestors])], [opened, ancestors])

  // 펼친 폴더의 하위 폴더를 처음 한 번 읽는다
  const asked = useRef(new Set<string>())
  useEffect(() => {
    for (const rel of openList) {
      if (asked.current.has(rel)) continue
      asked.current.add(rel)
      api.moveDirs(root.id, rel).then(
        (list) => setKids((m) => new Map(m).set(rel, list)),
        (e) => setKids((m) => new Map(m).set(rel, { error: errMsg(e) })),
      )
    }
  }, [openList, root.id])

  const toggle = (rel: string) =>
    setOpened((s) => {
      const n = new Set(s)
      if (n.has(rel)) n.delete(rel)
      else n.add(rel)
      return n
    })

  const rows = (rel: string, depth: number): ReactNode => {
    const list = kids.get(rel)
    const virtual = made.get(`${root.id}|${rel}`) ?? []
    if (!list && !virtual.length)
      return (
        <li className="muted small" style={{ paddingLeft: 6 + depth * 14 }}>
          읽는 중…
        </li>
      )
    if (list && !Array.isArray(list))
      return (
        <li className="err small" style={{ paddingLeft: 6 + depth * 14 }}>
          {list.error}
        </li>
      )
    const disk = list ?? []
    const extra = virtual.filter((n) => !disk.some((d) => d.name.toLowerCase() === n.toLowerCase()))
    const all: (MoveDir & { fresh?: boolean })[] = [...disk, ...extra.map((name) => ({ name, rel: rel ? `${rel}${SEP}${name}` : name, blocked: null, fresh: true }))]
    return all.map((d) => {
      const isOpen = opened.has(d.rel) || ancestors.has(d.rel)
      const loaded = kids.get(d.rel)
      // 하위 폴더가 없으면 펼치기 단추를 숨긴다 (아직 안 읽은 폴더는 펼쳐 봐야 안다). 새 폴더 안의 새 폴더도 보인다
      const inner = made.get(`${root.id}|${d.rel}`)?.length ?? 0
      const empty = d.fresh ? !inner : Array.isArray(loaded) && !loaded.length && !inner
      const on = sameDest(dest, { root: root.id, dir: d.rel })
      return (
        <li key={d.rel}>
          <div
            className={`tree-row${on ? ' on' : ''}${d.blocked ? ' blocked' : ''}`}
            style={{ paddingLeft: 6 + depth * 14 }}
            title={d.blocked ?? d.rel}
            onClick={() => !d.blocked && onPick({ root: root.id, dir: d.rel })}
          >
            {empty ? (
              <span className="tree-twist" />
            ) : (
              <button
                className={`tree-twist${isOpen ? ' open' : ''}`}
                onClick={(e) => {
                  e.stopPropagation()
                  toggle(d.rel)
                }}
              >
                <Icon name="forward" size={12} />
              </button>
            )}
            <Icon name="folder" size={14} />
            <span className="tree-name">{d.name}</span>
            {d.fresh && <span className="tree-new">새 폴더</span>}
            {d.blocked && <span className="tree-rule">옮길 수 없음</span>}
          </div>
          {isOpen && !empty && <ul>{rows(d.rel, depth + 1)}</ul>}
        </li>
      )
    })
  }

  const top = sameDest(dest, { root: root.id, dir: '' })
  return (
    <div className="move-tree">
      <ul className="tree">
        <li>
          <div className={`tree-row${top ? ' on' : ''}`} onClick={() => onPick({ root: root.id, dir: '' })} title={root.current ?? root.path}>
            <span className="tree-twist" />
            <Icon name="database" size={14} />
            <span className="tree-name">{root.label} (맨 위)</span>
          </div>
          <ul>{rows('', 1)}</ul>
        </li>
      </ul>
    </div>
  )
}
