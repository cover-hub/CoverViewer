// 폴더별 보기: 왼쪽 폴더 나무, 오른쪽에 그 폴더의 작품(표지 카드)과 품번 없는 영상(썸네일).
// 디스크의 폴더 구조 그대로 (영상 폴더 › 배우 › 이름 …). 하위 폴더 포함 여부를 고를 수 있다.
// 카드·영상을 Ctrl+클릭으로 고르고 끌어 왼쪽 폴더 나무·하위 폴더·경로 칸에 놓으면 그 폴더로 옮기기 창을 연다 (folderDrag.ts).
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type DragEvent, type PointerEvent } from 'react'
import type { WorkSummary } from '@shared/types'
import type { VideoFile } from '@shared/videoTypes'
import {
  boxOf,
  boxPick,
  dragFiles,
  dragLabel,
  dragPick,
  dragTitle,
  DRAG_TYPE,
  dropBlocked,
  EMPTY_PICK,
  overlaps,
  pickCount,
  pickInView,
  togglePick,
  type Box,
  type FolderPick,
  type Grabbed,
} from '../folderDrag'
import { buildTree, type FolderNode } from '../folderTree'
import { useRouter } from '../router'
import { useApp } from '../store'
import { useSortPref } from '../useSortPref'
import { useTabPage, useTabScope, useTabSession, useTabValue } from '../tabState'
import { codePaging, orderedWorks } from '../viewerPaging'
import { errMsg, formatBytes } from '../util'
import { dirOf, isCardWork, useActressFolders, useVideos } from '../videos'
import { folderWorks, WORKS_DEFAULT_DIR, WORKS_SORT_LABEL, WORKS_SORTS } from '../worksView'
import { EMPTY_VIDEO_FILES, EMPTY_VIDEO_ROOTS } from '../videoListing'
import { ActressFolderHead } from './ActressFolderHead'
import { CodeNameButton } from './CodeNameButton'
import { CoverGrid } from './CoverCard'
import { Icon } from './Icon'
import { openMove, openMoveLog } from './MoveDialog'
import { Pagination } from './Pagination'
import { SortBar } from './SortBar'
import { useRequestThumbs, VideoTile } from './VideoTile'

const TILE_PAGE = 120
/** 하위 폴더가 이보다 많으면 접어 두고 "모두 보기"로 펼친다 (작품이 너무 아래로 밀리지 않게) */
const SUB_FOLD = 24
const RULE_LABEL = { nocode: '품번 없는 폴더', skip: '훑지 않음' } as const
/** 끄는 동안 접힌 폴더 위에 이만큼 머물면 펼친다 (ms) */
const EXPAND_DELAY = 700
/** 범위 고르기: 이만큼(px) 움직여야 시작한다 (그냥 누른 것과 가른다) */
const BOX_START = 5
/** 범위 고르기 중 화면 위·아래 끝에서 이만큼(px) 안이면 스크롤한다 */
const BOX_EDGE = 48
/** 범위 고르기를 시작하지 않는 곳: 카드·영상(끌면 옮기기), 단추·입력 칸·하위 폴더 칸 */
const BOX_SKIP = '[data-card],[data-tile],button,input,textarea,select,a,label,.subfolders'

/** 세로로 스크롤하는 가장 가까운 상자 (없으면 문서) */
function scrollParent(el: HTMLElement): HTMLElement {
  for (let p = el.parentElement; p; p = p.parentElement) {
    const y = getComputedStyle(p).overflowY
    if ((y === 'auto' || y === 'scroll') && p.scrollHeight > p.clientHeight) return p
  }
  return (document.scrollingElement as HTMLElement | null) ?? document.documentElement
}

/** 끌어 놓을 폴더 칸에 붙일 것: 처리기, 놓을 수 있는지 표시(class), 놓을 수 없는 까닭 */
interface DropTarget {
  className: string
  why: string | null
  handlers: {
    onDragOver(e: DragEvent<HTMLElement>): void
    onDragLeave(e: DragEvent<HTMLElement>): void
    onDrop(e: DragEvent<HTMLElement>): void
  }
}
type DropFor = (node: FolderNode, where: 'tree' | 'sub' | 'crumb') => DropTarget

function storage(key: string): string | null {
  try {
    return localStorage.getItem(key)
  } catch {
    return null
  }
}
function savedTree(): string[] {
  try {
    const saved: unknown = JSON.parse(storage('videos.tree') ?? '[]')
    return Array.isArray(saved) ? saved.filter((v): v is string => typeof v === 'string') : []
  } catch {
    return []
  }
}

function TreeNode({
  node,
  selected,
  open,
  toggle,
  select,
  rules,
  dropFor,
}: {
  node: FolderNode
  selected: string
  open: Set<string>
  toggle(key: string): void
  select(key: string): void
  rules: Map<string, Record<string, 'nocode' | 'skip'>>
  dropFor: DropFor
}) {
  const expanded = open.has(node.key)
  const rule = node.rel ? rules.get(node.root)?.[node.rel] : undefined
  const drop = dropFor(node, 'tree')
  return (
    <li>
      <div
        className={`tree-row${selected === node.key ? ' on' : ''}${drop.className}`}
        style={{ paddingLeft: 6 + node.depth * 14 }}
        onClick={() => select(node.key)}
        title={drop.why ?? (node.rel || node.name)}
        {...drop.handlers}
      >
        {node.children.length ? (
          <button
            className={`tree-twist${expanded ? ' open' : ''}`}
            onClick={(e) => {
              e.stopPropagation()
              toggle(node.key)
            }}
          >
            <Icon name="forward" size={12} />
          </button>
        ) : (
          <span className="tree-twist" />
        )}
        <Icon name={node.depth === 0 ? 'database' : 'folder'} size={14} />
        <span className="tree-name">{node.name}</span>
        {drop.why ? <span className="drop-why">{drop.why}</span> : rule && <span className="tree-rule">{RULE_LABEL[rule]}</span>}
        <em className="tree-count">{node.count.toLocaleString()}</em>
      </div>
      {expanded && node.children.length > 0 && (
        <ul>
          {node.children.map((c) => (
            <TreeNode key={c.key} node={c} selected={selected} open={open} toggle={toggle} select={select} rules={rules} dropFor={dropFor} />
          ))}
        </ul>
      )}
    </li>
  )
}

export function FolderBrowser({ folder, active }: { folder?: string; active: boolean }) {
  const scope = useTabScope()
  const session = useTabSession()
  const { push } = useRouter()
  const { settings, toast, catalog } = useApp()
  const { listing, owned, played, isOnline, playAll, roots: rootMap } = useVideos()
  const [openKeys, setOpenKeys] = useTabValue<string[]>(scope, 'open', savedTree, (v, f) => (Array.isArray(v) ? v.filter((key): key is string => typeof key === 'string') : f))
  const open = useMemo(() => new Set(openKeys), [openKeys])
  const [deep, setDeep] = useTabValue(scope, 'deep', () => storage('videos.deep') !== '0')
  const [query, setQuery] = useTabValue(scope, 'query', '')
  const [selectedFolder, setSelectedFolder] = useTabValue(scope, 'folder', () => storage('videos.folder') ?? '')
  const { sort: workSort, dir: workDir, setSort: setWorkSort, toggleDir: toggleWorkDir } = useSortPref('videos.sort.browse', WORKS_SORTS, 'added', WORKS_DEFAULT_DIR)
  const selectedReset = folder ?? selectedFolder
  const [workPage, setWorkPage] = useTabPage(scope, JSON.stringify([selectedReset, deep, workSort, workDir]), 'workPage')
  const [tilePage, setTilePage] = useTabPage(scope, JSON.stringify([selectedReset, deep]), 'tilePage')
  const [editing, setEditing] = useState<string | null>(null)
  const [summaries, setSummaries] = useState<WorkSummary[]>([])
  const [allSub, setAllSub] = useTabValue(scope, 'allSub', false)

  const files = listing?.files ?? EMPTY_VIDEO_FILES
  const roots = listing?.roots ?? EMPTY_VIDEO_ROOTS
  const { tops, byKey } = useMemo(() => buildTree(files, roots), [files, roots])
  const rules = useMemo(() => new Map(roots.map((r) => [r.id, r.rules])), [roots])
  const actressFolders = useActressFolders(active)
  const treeRef = useRef<HTMLElement>(null)
  const [treeTarget] = useState(() => {
    const saved = session?.read(scope, 'treeScroll')
    return typeof saved === 'number' && Number.isFinite(saved) ? Math.max(0, saved) : 0
  })
  const treeRestoring = useRef(treeTarget > 0)
  const recordTree = useCallback(() => {
    if (active && !treeRestoring.current && treeRef.current) session?.write(scope, 'treeScroll', treeRef.current.scrollTop)
  }, [active, session, scope])
  // 폴더 목록·펼친 나무가 늦게 도착해도 왼쪽의 독립 스크롤을 되살린다.
  useLayoutEffect(() => {
    if (!treeRestoring.current || !treeRef.current) return
    treeRef.current.scrollTop = treeTarget
    if (Math.abs(treeRef.current.scrollTop - treeTarget) < 1) treeRestoring.current = false
  }, [byKey, openKeys, query, treeTarget])
  useEffect(() => {
    recordTree()
    return session?.capture(recordTree)
  }, [session, recordTree])
  const cancelTreeRestore = () => {
    treeRestoring.current = false
  }

  const selectedKey = folder && byKey.has(folder) ? folder : byKey.has(selectedFolder) ? selectedFolder : (tops[0]?.key ?? '')
  const node = byKey.get(selectedKey) ?? null
  const root = node ? roots.find((r) => r.id === node.root) : null

  useEffect(() => {
    if (active && folder) setSelectedFolder(folder)
  }, [active, folder, setSelectedFolder])

  // 폴더를 옮길 때마다 화면을 쌓아 두어 뒤로 가기(마우스 뒤로 버튼·Backspace·Alt+←)로 이전 폴더에 돌아간다.
  const select = (key: string) => {
    setSelectedFolder(key)
    setQuery('')
    if (key !== selectedKey) push({ name: 'videos', tab: 'browse', folder: key })
  }
  const toggle = (key: string) =>
    setOpenKeys((s) => {
      const n = new Set(s)
      if (n.has(key)) n.delete(key)
      else n.add(key)
      return [...n]
    })

  // 고른 폴더가 보이게 위 폴더들을 연다
  useEffect(() => {
    if (!active || !node) return
    const need: string[] = []
    for (let p = node.parent; p; p = p.parent) if (!open.has(p.key)) need.push(p.key)
    if (need.length) setOpenKeys((s) => [...new Set([...s, ...need])])
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, selectedKey])

  /** 고른 폴더의 파일 (하위 폴더 포함 여부) */
  const inFolder = useMemo(() => {
    if (!node) return []
    return files.filter((f) => {
      if (f.root !== node.root) return false
      const d = dirOf(f)
      if (!node.rel) return deep || d === ''
      return d === node.rel || (deep && d.startsWith(`${node.rel}\\`))
    })
  }, [files, node, deep])

  const workCodes = useMemo(
    () => folderWorks(inFolder, owned, played, actressFolders.summaries, workSort, workDir),
    [inFolder, owned, played, actressFolders.summaries, workSort, workDir],
  )

  const tiles = useMemo(
    () =>
      inFolder
        .filter((f) => !f.code || f.kind === 'none' || !isCardWork(f.code, owned.get(f.code) ?? { files: [], online: false }))
        .sort((a, b) => dirOf(a).localeCompare(dirOf(b), 'ko', { numeric: true }) || a.name.localeCompare(b.name, 'ko', { numeric: true })),
    [inFolder, owned],
  )

  const perPage = settings.perPage
  const workPages = Math.max(1, Math.ceil(workCodes.length / perPage))
  const currentWorkPage = Math.min(workPage, workPages)
  const pageCodes = workCodes.slice((currentWorkPage - 1) * perPage, currentWorkPage * perPage)
  const pageKey = pageCodes.join(',')
  useEffect(() => {
    if (!active) return
    let alive = true
    if (!pageCodes.length) {
      setSummaries([])
      return
    }
    window.api
      .byCodes(pageCodes)
      .then((l) => alive && setSummaries(orderedWorks(pageCodes, l)))
      .catch((e) => toast(errMsg(e)))
    return () => {
      alive = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pageKey, active, catalog?.importedAt])

  const paging = useMemo(
    () => codePaging(workCodes, perPage, currentWorkPage, (codes) => window.api.byCodes(codes), setWorkPage),
    [workCodes, perPage, currentWorkPage, setWorkPage],
  )

  const tilePages = Math.max(1, Math.ceil(tiles.length / TILE_PAGE))
  const currentTilePage = Math.min(tilePage, tilePages)
  const pageTiles = tiles.slice((currentTilePage - 1) * TILE_PAGE, currentTilePage * TILE_PAGE)
  useRequestThumbs(pageTiles, active)

  // ---- 고르기 (Ctrl+클릭)와 끌어 옮기기 ----
  // 고른 것은 그 폴더·하위 폴더 포함 여부에서만 (바꾸면 비운다). 파일 작업의 선택이라 탭 기록에 되살리지 않는다.
  const viewKey = JSON.stringify([selectedKey, deep])
  const [pickState, setPickState] = useState<{ at: string; pick: FolderPick }>({ at: '', pick: EMPTY_PICK })
  const tileIds = useMemo(() => tiles.map((f) => f.id), [tiles])
  const pick = useMemo(() => pickInView(pickState.at === viewKey ? pickState.pick : EMPTY_PICK, workCodes, tileIds), [pickState, viewKey, workCodes, tileIds])
  const flipPick = useCallback((g: Grabbed) => setPickState((s) => ({ at: viewKey, pick: togglePick(s.at === viewKey ? s.pick : EMPTY_PICK, g) })), [viewKey])
  const onPickCode = useCallback((code: string) => flipPick({ code }), [flipPick])
  const onPickTile = useCallback((tile: string) => flipPick({ tile }), [flipPick])
  const canDrag = !!root?.online
  const cardPick = useMemo(() => ({ mode: false, picked: pick.codes, onPick: onPickCode, drag: canDrag }), [pick.codes, onPickCode, canDrag])
  const picked = pickCount(pick)
  const pickedFiles = useMemo(() => (picked ? dragFiles(inFolder, pick) : []), [picked, inFolder, pick])

  /** 지금 끄는 것 (같은 창 안에서만 받는다) */
  const dragging = useRef<{ files: VideoFile[]; title: string } | null>(null)
  const [over, setOver] = useState<{ at: string; why: string | null } | null>(null)
  const overRef = useRef(over)
  const expandTimer = useRef<number | undefined>(undefined)
  const clearOver = () => {
    window.clearTimeout(expandTimer.current)
    overRef.current = null
    setOver(null)
  }
  const onDragStart = (e: DragEvent<HTMLElement>) => {
    const el = (e.target as HTMLElement).closest?.<HTMLElement>('[data-card],[data-tile]')
    if (!el?.draggable) return
    const g: Grabbed = el.dataset.tile ? { tile: el.dataset.tile } : { code: el.dataset.card ?? '' }
    const p = dragPick(pick, g)
    const files = dragFiles(inFolder, p)
    if (!files.length) {
      e.preventDefault()
      return
    }
    dragging.current = { files, title: dragTitle(p, files) }
    e.dataTransfer.effectAllowed = 'move'
    e.dataTransfer.setData(DRAG_TYPE, String(files.length))
    // 마우스 옆에는 카드 그림 대신 몇 개를 옮기는지 보인다
    const ghost = document.createElement('div')
    ghost.className = 'drag-ghost'
    ghost.textContent = dragLabel(files)
    document.body.appendChild(ghost)
    e.dataTransfer.setDragImage(ghost, -12, -8)
    window.setTimeout(() => ghost.remove(), 0)
  }
  // 카드 사이 빈 곳에서 누른 채 끌면 사각형에 걸린 카드·영상을 고른다 (Ctrl을 누르고 시작하면 지금 고른 것에 더한다).
  // 좌표는 스크롤한 만큼 더한 내용 좌표로 둬서, 끝에 닿아 스크롤해도 처음 누른 자리가 따라간다.
  const mainRef = useRef<HTMLElement>(null)
  const [box, setBox] = useState<Box | null>(null)
  const boxStop = useRef<(() => void) | null>(null)
  useEffect(() => () => boxStop.current?.(), [])
  const onPointerDown = (e: PointerEvent<HTMLElement>) => {
    const main = mainRef.current
    if (e.button !== 0 || !main || (e.target as HTMLElement).closest(BOX_SKIP)) return
    boxStop.current?.()
    const scroller = scrollParent(main)
    const docScroll = scroller === document.scrollingElement || scroller === document.documentElement
    const view = () => (docScroll ? { top: 0, bottom: window.innerHeight } : scroller.getBoundingClientRect())
    const down = { x: e.clientX, y: e.clientY }
    const start = { x: e.clientX, y: e.clientY + scroller.scrollTop }
    const base = e.ctrlKey || e.metaKey ? pick : EMPTY_PICK
    const at = viewKey
    let last = down
    let started = false
    let frame = 0
    const update = () => {
      const top = scroller.scrollTop
      const r = boxOf(start, { x: last.x, y: last.y + top })
      setBox({ left: r.left, top: r.top - top, right: r.right, bottom: r.bottom - top })
      const hits: Grabbed[] = []
      main.querySelectorAll<HTMLElement>('[data-card],[data-tile]').forEach((el) => {
        const b = el.getBoundingClientRect()
        if (!overlaps(r, { left: b.left, top: b.top + top, right: b.right, bottom: b.bottom + top })) return
        if (el.dataset.tile) hits.push({ tile: el.dataset.tile })
        else if (el.dataset.card) hits.push({ code: el.dataset.card })
      })
      setPickState({ at, pick: boxPick(base, hits) })
    }
    // 끝에 닿아 있으면 매 화면마다 조금씩 스크롤하고 사각형을 다시 잰다
    const tick = () => {
      const v = view()
      const step = last.y < v.top + BOX_EDGE ? -Math.ceil((v.top + BOX_EDGE - last.y) / 3) : last.y > v.bottom - BOX_EDGE ? Math.ceil((last.y - v.bottom + BOX_EDGE) / 3) : 0
      if (step) {
        scroller.scrollTop += step
        update()
      }
      frame = requestAnimationFrame(tick)
    }
    const onMove = (ev: globalThis.PointerEvent) => {
      last = { x: ev.clientX, y: ev.clientY }
      if (!started) {
        if (Math.hypot(last.x - down.x, last.y - down.y) < BOX_START) return
        started = true
        document.body.classList.add('box-picking')
        window.getSelection()?.removeAllRanges()
        frame = requestAnimationFrame(tick)
      }
      update()
    }
    const stop = () => {
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', stop)
      window.removeEventListener('pointercancel', stop)
      cancelAnimationFrame(frame)
      document.body.classList.remove('box-picking')
      boxStop.current = null
      setBox(null)
    }
    boxStop.current = stop
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', stop)
    window.addEventListener('pointercancel', stop)
  }

  const onDragEnd = () => {
    dragging.current = null
    clearOver()
  }
  useEffect(() => () => window.clearTimeout(expandTimer.current), [])
  const dropFor: DropFor = (n, where) => {
    const at = `${where}:${n.key}`
    const dest = { root: n.root, dir: n.rel }
    const here = over?.at === at ? over : null
    return {
      className: here ? (here.why ? ' drop-no' : ' drop-ok') : '',
      why: here?.why ?? null,
      handlers: {
        onDragOver(e) {
          const d = dragging.current
          if (!d || !e.dataTransfer.types.includes(DRAG_TYPE)) return
          let cur = overRef.current
          if (cur?.at !== at) {
            cur = { at, why: dropBlocked(dest, d.files, rootMap)?.why ?? null }
            overRef.current = cur
            setOver(cur)
            window.clearTimeout(expandTimer.current)
            // 나무의 접힌 폴더 위에 머물면 펼쳐 그 아래 폴더에도 놓을 수 있게 한다
            if (where === 'tree' && n.children.length && !open.has(n.key))
              expandTimer.current = window.setTimeout(() => setOpenKeys((s) => (s.includes(n.key) ? s : [...s, n.key])), EXPAND_DELAY)
          }
          if (cur.why) {
            e.dataTransfer.dropEffect = 'none'
            return
          }
          e.preventDefault()
          e.dataTransfer.dropEffect = 'move'
        },
        onDragLeave(e) {
          if (e.currentTarget.contains(e.relatedTarget as Node | null)) return
          if (overRef.current?.at === at) clearOver()
        },
        onDrop(e) {
          const d = dragging.current
          if (!d) return
          e.preventDefault()
          dragging.current = null
          clearOver()
          const block = dropBlocked(dest, d.files, rootMap)
          if (block) toast(block.why)
          // 옮길 곳만 정해 옮기기 창을 연다. 계획·확인·실행은 창이 늘 하던 대로 (창에서 옮길 곳·파일을 바꿀 수 있다)
          else openMove(d.files, d.title, dest)
        },
      },
    }
  }

  const matches = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) return null
    return [...byKey.values()].filter((n) => n.depth > 0 && n.name.toLowerCase().includes(q)).slice(0, 200)
  }, [query, byKey])

  if (!roots.length)
    return (
      <div className="empty">
        <p>등록한 영상 폴더가 없습니다.</p>
        <p className="muted small">"폴더 관리" 탭에서 영상 폴더를 추가하세요.</p>
      </div>
    )

  const crumbs: FolderNode[] = []
  for (let p: FolderNode | null = node; p; p = p.parent) crumbs.unshift(p)
  let lastDir = ''

  return (
    <div className="browse">
      <aside ref={treeRef} className="browse-tree" onScroll={recordTree} onWheel={cancelTreeRestore} onPointerDown={cancelTreeRestore} onKeyDown={cancelTreeRestore}>
        <div className="searchbox small">
          <Icon name="search" size={15} />
          <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="폴더 이름 찾기" />
        </div>
        {matches ? (
          <ul className="tree flat">
            {matches.length === 0 && <li className="muted small">맞는 폴더가 없습니다</li>}
            {matches.map((n) => {
              const drop = dropFor(n, 'tree')
              return (
                <li key={n.key}>
                  <div className={`tree-row${selectedKey === n.key ? ' on' : ''}${drop.className}`} onClick={() => select(n.key)} title={drop.why ?? n.rel} {...drop.handlers}>
                    <Icon name="folder" size={14} />
                    <span className="tree-name">
                      {n.name}
                      <small className="muted"> {n.parent?.depth ? n.parent.name : roots.find((r) => r.id === n.root)?.label}</small>
                    </span>
                    {drop.why && <span className="drop-why">{drop.why}</span>}
                    <em className="tree-count">{n.count.toLocaleString()}</em>
                  </div>
                </li>
              )
            })}
          </ul>
        ) : (
          <ul className="tree">
            {tops.map((n) => (
              <TreeNode key={n.key} node={n} selected={selectedKey} open={open} toggle={toggle} select={select} rules={rules} dropFor={dropFor} />
            ))}
          </ul>
        )}
      </aside>

      <section ref={mainRef} className="browse-main" onDragStart={onDragStart} onDragEnd={onDragEnd} onPointerDown={onPointerDown}>
        {box && <div className="box-pick" style={{ left: box.left, top: box.top, width: box.right - box.left, height: box.bottom - box.top }} />}
        {node && (
          <>
            <div className="crumbs">
              {crumbs.map((c, i) => {
                const drop = dropFor(c, 'crumb')
                return (
                  <span key={c.key}>
                    {i > 0 && <Icon name="forward" size={13} />}
                    <button
                      className={`link${c.key === selectedKey ? ' here' : ''}${drop.className}`}
                      onClick={() => select(c.key)}
                      title={drop.why ?? undefined}
                      {...drop.handlers}
                    >
                      {c.name}
                    </button>
                  </span>
                )
              })}
              {root && !root.online && <span className="warn-tag">연결 안 됨 · 재생 불가</span>}
            </div>
            <div className="filterbar">
              <span className="muted small">
                영상 {inFolder.length.toLocaleString()}개 · {formatBytes(inFolder.reduce((a, f) => a + f.size, 0))} · 작품 {workCodes.length.toLocaleString()}편 · 품번 없음{' '}
                {tiles.length.toLocaleString()}개
              </span>
              <label className="check" title="끄면 이 폴더에 바로 든 영상만 봅니다">
                <input type="checkbox" checked={deep} onChange={(e) => setDeep(e.target.checked)} /> 하위 폴더 포함
              </label>
              <div className="spacer" />
              {root?.online && inFolder.length > 0 && (
                <button
                  className="btn small"
                  title={`이 폴더${deep ? '(하위 폴더 포함)' : ''}의 영상을 경로 순서대로 이어서 재생합니다`}
                  onClick={() => {
                    const ids = inFolder
                      .filter(isOnline)
                      .sort((a, b) => dirOf(a).localeCompare(dirOf(b), 'ko', { numeric: true }) || a.name.localeCompare(b.name, 'ko', { numeric: true }))
                      .map((f) => f.id)
                    void playAll(ids, node.name)
                  }}
                >
                  <Icon name="play" size={14} /> 이어서 재생
                </button>
              )}
              {node.rel && root?.online && (
                <button
                  className="btn small"
                  title="탐색기에서 이 폴더 열기"
                  onClick={() => {
                    const f = inFolder.find((x) => dirOf(x) === node.rel) ?? inFolder[0]
                    if (f) void window.api.videos.reveal(f.id).catch((e) => toast(errMsg(e)))
                  }}
                >
                  <Icon name="folder" size={14} /> 탐색기에서 열기
                </button>
              )}
              {root?.online && inFolder.length > 0 && (
                <button
                  className="btn small"
                  title={`이 폴더${deep ? '(하위 폴더 포함)' : ''}의 영상을 다른 폴더로 옮깁니다. 옮길 파일은 창에서 고릅니다 (잘라내기, 등록한 영상 폴더 안으로)\n카드·영상을 왼쪽 폴더로 끌어 놓아도 됩니다 (Ctrl+클릭이나 카드 사이 빈 곳에서 끌어 여러 개 고르기)`}
                  onClick={() =>
                    openMove(
                      [...inFolder].sort((a, b) => dirOf(a).localeCompare(dirOf(b), 'ko', { numeric: true }) || a.name.localeCompare(b.name, 'ko', { numeric: true })),
                      node.name,
                    )
                  }
                >
                  <Icon name="move" size={14} /> 옮기기
                </button>
              )}
              {root?.online && inFolder.length > 0 && <CodeNameButton target={{ root: node.root, rel: node.rel }} />}
              <button className="btn small ghost" title="옮긴 기록 보기·되돌리기" onClick={openMoveLog}>
                <Icon name="history" size={14} /> 옮긴 기록
              </button>
            </div>

            {picked > 0 && (
              <div className="pick-bar" role="toolbar" aria-label="고른 영상">
                <Icon name="check" size={14} />
                <span>
                  고름: {dragTitle(pick, pickedFiles)} · 영상 {pickedFiles.length.toLocaleString()}개
                </span>
                <span className="muted small">
                  {canDrag ? '고른 것 하나를 끌어 왼쪽 폴더·하위 폴더·위 경로에 놓으면 옮깁니다 (빈 곳에서 끌면 범위로 고르기)' : '연결 안 된 드라이브라 옮길 수 없습니다'}
                </span>
                <div className="spacer" />
                {canDrag && (
                  <button className="btn small" title="고른 것을 옮기기 창으로 (옮길 곳은 창에서 고릅니다)" onClick={() => openMove(pickedFiles, dragTitle(pick, pickedFiles))}>
                    <Icon name="move" size={14} /> 옮기기
                  </button>
                )}
                <button className="btn small ghost" onClick={() => setPickState({ at: '', pick: EMPTY_PICK })}>
                  <Icon name="close" size={14} /> 고르기 풀기
                </button>
              </div>
            )}

            {actressFolders.byKey.has(node.key) && <ActressFolderHead af={actressFolders.byKey.get(node.key)!} summaries={actressFolders.summaries} onOpenFolder={select} />}

            {node.children.length > 0 && (
              <div className="subfolders">
                {(allSub ? node.children : node.children.slice(0, SUB_FOLD)).map((c) => {
                  const rule = rules.get(c.root)?.[c.rel]
                  const drop = dropFor(c, 'sub')
                  return (
                    <button key={c.key} className={`subfolder${drop.className}`} onClick={() => select(c.key)} title={drop.why ?? c.rel} {...drop.handlers}>
                      <Icon name="folder" size={18} />
                      <span className="sf-name">{c.name}</span>
                      <span className="muted small">{drop.why ?? `${c.count.toLocaleString()}개${rule ? ` · ${RULE_LABEL[rule]}` : ''}`}</span>
                    </button>
                  )
                })}
                {node.children.length > SUB_FOLD && (
                  <button className="subfolder more" onClick={() => setAllSub((v) => !v)}>
                    <Icon name={allSub ? 'minus' : 'plus'} size={18} />
                    <span className="sf-name">{allSub ? '접기' : `하위 폴더 ${node.children.length.toLocaleString()}개 모두 보기`}</span>
                  </button>
                )}
              </div>
            )}

            {workCodes.length > 0 && (
              <>
                <h3 className="browse-head">
                  작품 <em>{workCodes.length.toLocaleString()}</em>
                  <SortBar options={WORKS_SORT_LABEL} sort={workSort} dir={workDir} onSort={setWorkSort} onDir={toggleWorkDir} />
                </h3>
                <CoverGrid items={summaries} active={active} paging={paging} pick={cardPick} />
                <Pagination page={currentWorkPage} pages={workPages} onPage={setWorkPage} />
              </>
            )}

            {tiles.length > 0 && (
              <>
                <h3 className="browse-head">
                  품번 없는 영상 <em>{tiles.length.toLocaleString()}</em>
                </h3>
                <div className="tiles">
                  {pageTiles.map((f) => {
                    const d = dirOf(f)
                    const head = deep && d !== lastDir && d !== node.rel
                    lastDir = d
                    return [
                      head ? (
                        <h4 key={`h:${f.id}`} className="tiles-head">
                          {d
                            .slice(node.rel ? node.rel.length + 1 : 0)
                            .split('\\')
                            .join(' › ')}
                        </h4>
                      ) : null,
                      <VideoTile key={f.id} f={f} editing={editing === f.id} onEdit={setEditing} picked={pick.tiles.has(f.id)} onPick={onPickTile} drag={canDrag} />,
                    ]
                  })}
                </div>
                <Pagination page={currentTilePage} pages={tilePages} onPage={setTilePage} />
              </>
            )}

            {inFolder.length === 0 && <div className="empty small-empty">이 폴더에는 영상이 바로 들어 있지 않습니다. 하위 폴더를 고르거나 "하위 폴더 포함"을 켜세요.</div>}
          </>
        )}
      </section>
    </div>
  )
}
