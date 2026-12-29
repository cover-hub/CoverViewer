// 옮기기 창 (잘라내기): 고른 영상을 등록한 영상 폴더 안의 다른 폴더로 옮긴다.
// 옮길 곳 고르기(자주 쓰는 폴더·배우 폴더 제안·최근 옮긴 곳·연결된 영상 폴더의 폴더 나무) → 계획(main이 디스크를 보고 만든다) → 진행·취소 → 결과·되돌리기.
// 같은 드라이브는 이름 바꾸기, 다른 드라이브는 복사해 끝까지 비교한 뒤 원본을 지운다 (main의 videos/move.ts). 옮긴 기록도 여기서 보고 되돌린다.
// 뷰어·폴더별 보기(배우 폴더 머리말 포함)·품번 없음 타일·작품 탭(고른 작품)에서 openMove(파일들, 이름, 처음 옮길 곳)로 연다. 창이 떠 있는 동안 뒤 화면의 단축키·뒤로 가기는 막는다.
// 확인 창의 글·main에 보낼 요청·자주 쓰는 폴더 같은 순수 도우미는 moveHelpers.ts, 폴더 나무·결과·옮긴 기록 조각은 move/에 있다.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { MAX_MOVE_FAVORITES } from '@shared/types'
import { folderKey } from '@shared/videoPaths'
import { MAX_MOVE, type MoveEntry, type MoveJournalInfo, type MovePlan, type MoveProgress, type MoveResult, type VideoFile } from '@shared/videoTypes'
import {
  badName,
  destLabel,
  discardConfirmTexts,
  etaText,
  favoriteBlocked,
  favoriteLabel,
  isFavorite,
  moveConfirmText,
  moveRequest,
  parentDir,
  pinFavorite,
  sameDest,
  SEP,
  undoConfirmText,
  unpinFavorite,
  usableItems,
  type Dest,
} from '../moveHelpers'
import { actressDests } from '../actressFolders'
import { useFileConfirm } from '../confirm'
import { shouldTakeNotices } from '../noticeGate'
import { useRouter } from '../router'
import { useApp, useViewerActions } from '../store'
import { errMsg, formatBytes, isTyping } from '../util'
import { placeOf, useActressFolders, useVideos } from '../videos'
import { Icon } from './Icon'
import { DestTree } from './move/DestTree'
import { JournalBox } from './move/JournalBox'
import { MoveLog } from './move/MoveLog'
import { ResultView } from './move/ResultView'

const api = window.api.videos

type Open = { mode: 'move'; files: VideoFile[]; title: string; dest: Dest | null; onMoved?: (entry: MoveEntry) => void } | { mode: 'log' }

let listener: ((o: Open) => void) | null = null
let shown = false

/**
 * 옮기기 창을 연다 (files: 옮길 후보, title: 창 머리에 보일 이름).
 * dest: 처음 옮길 곳 (배우 폴더 머리말의 "배우 폴더로 옮기기"). 없으면 그 작품의 배우 폴더 제안 첫 번째를 고른다. 옮기기 전에 계획을 보고 한 번 더 묻는 것은 같다
 * onMoved: 이 창에서 옮기거나 되돌린 파일마다 그 옮긴 기록을 알린다 (재생 뒤 알림이 옮긴 파일을 따라가게)
 */
export function openMove(files: VideoFile[], title: string, dest?: Dest, onMoved?: (entry: MoveEntry) => void): void {
  listener?.({ mode: 'move', files, title, dest: dest ?? null, onMoved })
}

/** 옮긴 기록 창을 연다 (되돌리기) */
export function openMoveLog(): void {
  listener?.({ mode: 'log' })
}

/** 옮기기 창이 떠 있는지 (뷰어 단축키가 받지 않게) */
export function moveDialogOpen(): boolean {
  return shown
}

/** 이번에 켤 때 main이 정리한 것(끊긴 중복 정리·옮기기)의 알림. 옮긴 기록 창에도 보인다 */
const startupNotes: string[] = []

/**
 * 켤 때 정리한 것을 알린다 (main이 모아 둔 것을 한 번 가져온다). 알림은 금방 사라지므로 옮긴 기록 창에도 남긴다.
 * PIN을 켜 두면 잠금 화면이 덮은 채 시작하므로 잠금이 풀린 뒤에 가져온다 (noticeGate.ts. 그 전에 가져가면 toast를 놓친다)
 */
export function MoveNotices() {
  const { toast, locked } = useApp()
  const taken = useRef(false)
  useEffect(() => {
    if (!shouldTakeNotices(locked, taken.current)) return
    // 가져가기는 main에서 한 번뿐이다. StrictMode가 효과를 두 번 돌려도 ref가 남아 둘째 실행은 건너뛰고,
    // 처음에 가져간 알림은 되돌림(cleanup)에서 막지 않아 버리지 않는다 (둘째 호출은 빈 목록)
    taken.current = true
    api.takeNotices().then(
      (notes) => {
        for (const n of notes) {
          startupNotes.push(n)
          toast(n, { label: '옮긴 기록', run: openMoveLog })
        }
      },
      () => {},
    )
  }, [locked, toast])
  return null
}

const PHASE: Record<MoveProgress['phase'], string> = {
  rename: '같은 드라이브: 이름 바꾸는 중',
  copy: '다른 드라이브: 복사하는 중',
  verify: '다른 드라이브: 끝까지 비교하는 중',
  finish: '원본을 지우고 이름 붙이는 중',
}

export function MoveDialog() {
  const [open, setOpen] = useState<{ o: Open; n: number } | null>(null)
  useEffect(() => {
    let n = 0
    listener = (o) => setOpen({ o, n: ++n })
    return () => {
      listener = null
    }
  }, [])
  useEffect(() => {
    shown = !!open
  }, [open])
  if (!open) return null
  return <MoveBody key={open.n} open={open.o} onClose={() => setOpen(null)} />
}

type Phase = 'pick' | 'run' | 'done' | 'log'

function MoveBody({ open, onClose }: { open: Open; onClose(): void }) {
  const { locked, toast, settings, updateSettings } = useApp()
  const { closeViewer } = useViewerActions()
  const { push } = useRouter()
  const { roots, listing } = useVideos()
  const confirm = useFileConfirm(listing)
  const files = useMemo(() => (open.mode === 'move' ? open.files : []), [open])
  const [phase, setPhase] = useState<Phase>(open.mode === 'log' ? 'log' : 'pick')
  const [log, setLog] = useState<MoveEntry[]>([])
  const [progress, setProgress] = useState<MoveProgress | null>(null)
  /** 복사·비교 속도 (바이트/초, 최근 8초) */
  const [rate, setRate] = useState<number | null>(null)
  const [cancelling, setCancelling] = useState(false)
  const [result, setResult] = useState<{ r: MoveResult; undo: boolean; dest: Dest | null } | null>(null)
  /** 끝나지 않은 옮기기 진행 기록 (옮긴 기록 창에 보이고 "기록만 버리기"로 지운다) */
  const [journal, setJournal] = useState<MoveJournalInfo | null>(null)
  const loadLog = useCallback(
    () =>
      Promise.all([api.moves().catch(() => []), api.moveJournal().catch(() => null)]).then(([moves, j]) => {
        setLog(moves)
        setJournal(j)
      }),
    [],
  )
  useEffect(() => {
    void loadLog()
  }, [loadLog])

  // ---- 키·마우스: Esc로 닫기 (옮기는 중에는 닫지 않는다). 뒤 화면(뷰어 단축키·뒤로 가기)으로 가지 않게 막는다 ----
  const running = phase === 'run'
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (locked) return
      const inside = !!(e.target as HTMLElement | null)?.closest?.('.move-dialog')
      if (e.key === 'Escape') {
        e.preventDefault()
        e.stopPropagation()
        if (!running) onClose()
        return
      }
      // 창 안의 입력 칸은 그대로 (Enter로 새 폴더 만들기). Alt+←(뒤로 가기)는 막는다
      if (inside && isTyping(e) && !e.altKey) return
      e.stopPropagation()
      if (e.altKey || (e.key === 'Backspace' && !isTyping(e))) e.preventDefault()
    }
    const onMouse = (e: MouseEvent) => {
      if (e.button === 3 || e.button === 4) {
        e.preventDefault()
        e.stopPropagation()
      }
    }
    window.addEventListener('keydown', onKey, true)
    window.addEventListener('mousedown', onMouse, true)
    window.addEventListener('mouseup', onMouse, true)
    return () => {
      window.removeEventListener('keydown', onKey, true)
      window.removeEventListener('mousedown', onMouse, true)
      window.removeEventListener('mouseup', onMouse, true)
    }
  }, [running, onClose, locked])

  // ---- 진행 (main이 0.15초마다 보낸다) ----
  const samples = useRef<{ t: number; done: number }[]>([])
  useEffect(() => {
    if (phase !== 'run') return
    samples.current = []
    return api.onMoveProgress((p) => {
      setProgress(p)
      const now = Date.now()
      const s = samples.current
      s.push({ t: now, done: p.done })
      while (s.length > 2 && now - s[0].t > 8000) s.shift()
      setRate(now - s[0].t > 1000 && p.done > s[0].done ? ((p.done - s[0].done) / (now - s[0].t)) * 1000 : null)
    })
  }, [phase])

  // ---- 고르기: 옮길 파일·옮길 곳·계획 ----
  /** 처음에는 DVD를 뺀 모든 파일 (한 번에 MAX_MOVE개까지) */
  const allPick = () =>
    new Set(
      files
        .filter((f) => !f.dvd)
        .slice(0, MAX_MOVE)
        .map((f) => f.id),
    )
  const [picked, setPicked] = useState<Set<string>>(allPick)
  /** 처음 옮길 곳: 연 쪽이 정했으면 그것 (배우 폴더 머리말), 아니면 아래 배우 폴더 제안의 첫 번째 */
  const [dest, setDest] = useState<Dest | null>(open.mode === 'move' ? open.dest : null)
  /** 사용자가 옮길 곳을 직접 골랐거나 연 쪽이 정했다 (배우 폴더 제안으로 덮어쓰지 않는다) */
  const touched = useRef(open.mode === 'move' && !!open.dest)
  const [torrentOk, setTorrentOk] = useState(false)
  const ids = useMemo(() => files.filter((f) => picked.has(f.id)).map((f) => f.id), [files, picked])
  // 계획은 그 계획을 물은 파일·옮길 곳과 같을 때만 쓴다 (고른 것을 바꾸는 사이 옛 계획이 보이지 않게)
  const planKey = dest && ids.length ? `${dest.root}|${dest.dir}|${ids.join(',')}` : ''
  const [answer, setAnswer] = useState<{ key: string; plan: MovePlan | null; error: string | null } | null>(null)
  const plan = answer?.key === planKey ? answer.plan : null
  const planErr = answer?.key === planKey ? answer.error : null

  useEffect(() => {
    if (phase !== 'pick' || !dest || !ids.length) return
    let alive = true
    const key = `${dest.root}|${dest.dir}|${ids.join(',')}`
    const t = setTimeout(() => {
      api.movePlan({ ids, root: dest.root, dir: dest.dir }).then(
        (p) => alive && setAnswer({ key, plan: p, error: null }),
        (e) => alive && setAnswer({ key, plan: null, error: errMsg(e) }),
      )
    }, 120)
    return () => {
      alive = false
      clearTimeout(t)
    }
  }, [ids, dest, phase])

  const choose = (d: Dest) => {
    touched.current = true
    setDest(d)
  }

  // 배우 폴더 제안: 고른 작품의 배우 폴더 (이미 모두 그 폴더에 있으면 빼고)
  const codes = useMemo(() => [...new Set(files.filter((f) => f.kind !== 'none' && f.code).map((f) => f.code!))], [files])
  const { folders: actressFolders, summaries } = useActressFolders(phase === 'pick' && codes.length > 0)
  const suggestions = useMemo(() => actressDests(files, actressFolders, summaries, (root) => !!roots.get(root)?.online), [actressFolders, summaries, roots, files])
  useEffect(() => {
    if (!touched.current && suggestions[0]) setDest(suggestions[0].dest)
  }, [suggestions])

  // 자주 쓰는 폴더 (설정에 고정, 고를 수 없는 것은 까닭과 함께 흐리게). 고정·빼기는 설정 저장 길로 (main이 값을 다시 확인한다)
  const favorites = settings.moveFavorites
  const pinned = isFavorite(favorites, dest)
  const togglePin = (d: Dest) => {
    if (isFavorite(favorites, d)) {
      void updateSettings({ moveFavorites: unpinFavorite(favorites, d) })
      return
    }
    const next = pinFavorite(favorites, d, roots.get(d.root)?.label ?? '')
    if (next) void updateSettings({ moveFavorites: next })
    else toast(`자주 쓰는 폴더는 ${MAX_MOVE_FAVORITES}개까지입니다. 쓰지 않는 것을 빼고 고정하세요`)
  }

  // 최근 옮긴 곳 (옮긴 기록에서, 연결된 것만)
  const recent = useMemo(() => {
    const out: Dest[] = []
    for (const e of log) {
      const d = { root: e.to[0], dir: parentDir(e.to[1]) }
      if (e.undone || !roots.get(d.root)?.online || out.some((x) => sameDest(x, d))) continue
      out.push(d)
      if (out.length >= 6) break
    }
    return out
  }, [log, roots])

  const onlineRoots = (listing?.roots ?? []).filter((r) => r.online)
  const [treeRoot, setTreeRoot] = useState<string | null>(null)
  const shownRoot = (dest && roots.get(dest.root)?.online ? dest.root : null) ?? treeRoot ?? onlineRoots[0]?.id ?? null
  /** 화면에서 만든 새 폴더 (옮길 때 main이 만든다): 위 폴더 → 이름들 */
  const [made, setMade] = useState<Map<string, string[]>>(new Map())
  const [newName, setNewName] = useState('')
  const addFolder = () => {
    const name = newName.trim()
    if (!shownRoot || badName(name)) return
    const parent = dest && dest.root === shownRoot ? dest.dir : ''
    const key = `${shownRoot}|${parent}`
    setMade((m) => new Map(m).set(key, [...new Set([...(m.get(key) ?? []), name])]))
    setNewName('')
    choose({ root: shownRoot, dir: parent ? `${parent}${SEP}${name}` : name })
  }

  // ---- 실행 ----
  const usable = usableItems(plan, torrentOk, settings.qbitConfirm)
  const torrentCount = plan ? plan.items.filter((i) => !i.skip && i.torrent).length : 0
  const crossCount = usable.filter((i) => i.cross).length

  /** 연 쪽에 옮긴(되돌린) 파일을 알린다. 못 읽어도 옮긴 결과는 그대로다 */
  const tellMoved = async (batch: string | null) => {
    if (open.mode !== 'move' || !open.onMoved || !batch) return
    const moves = await api.moves().catch(() => [])
    for (const e of moves) if (e.batch === batch) open.onMoved(e)
  }

  const runMove = async () => {
    if (!plan || !dest || !usable.length) return
    if (
      !(await confirm(
        moveConfirmText(usable, dest, roots),
        files.filter((f) => usable.some((i) => i.id === f.id)),
      ))
    )
      return
    setPhase('run')
    setProgress(null)
    setCancelling(false)
    try {
      // 계획에서 확인한 파일만 보낸다. 다른 드라이브(원본을 지우는) 파일은 따로 알려, main이 그 밖의 파일은 원본을 지우지 않게 한다
      const req = moveRequest(usable, dest, settings.qbitConfirm && torrentOk)
      const r = await api.move(req)
      setResult({ r, undo: false, dest })
      await tellMoved(r.batch)
    } catch (e) {
      setResult({ r: { moved: 0, copied: 0, failed: [{ name: '옮기기', reason: errMsg(e) }], cancelled: 0, warnings: [], batch: null }, undo: false, dest })
    }
    setPhase('done')
    void loadLog()
  }

  const runUndo = async (batch: string, count: number) => {
    if (!(await confirm(undoConfirmText(count)))) return
    setPhase('run')
    setProgress(null)
    setCancelling(false)
    try {
      setResult({ r: await api.undoMove(batch), undo: true, dest: null })
      await tellMoved(batch)
    } catch (e) {
      setResult({ r: { moved: 0, copied: 0, failed: [{ name: '되돌리기', reason: errMsg(e) }], cancelled: 0, warnings: [], batch: null }, undo: true, dest: null })
    }
    setPhase('done')
    void loadLog()
  }

  const cancel = () => {
    setCancelling(true)
    void api.cancelMove()
  }

  const discardJournal = async () => {
    if (!journal?.canDiscard) return
    // 드라이브가 빠진 원본 지우기 기록은 두 번 묻는다 (moveHelpers.ts). 모두 "예"일 때만 main에 그 기록도 버려도 된다고 보낸다
    for (const text of discardConfirmTexts(journal)) if (!(await confirm(text))) return
    try {
      toast(await api.discardMoveJournal(journal.stranded === true))
    } catch (e) {
      toast(errMsg(e))
    }
    void loadLog()
  }

  const goTo = (d: Dest) => {
    closeViewer()
    push({ name: 'videos', tab: 'browse', folder: folderKey(d.root, d.dir) })
    onClose()
  }

  const undoing = (phase === 'run' && progress?.undo) || (phase === 'done' && result?.undo)
  const title = phase === 'log' ? '옮긴 기록' : undoing ? '옮긴 것 되돌리기' : open.mode === 'move' ? `옮기기 · ${open.title}` : '옮기기'

  return (
    <div className="move-overlay" onMouseDown={(e) => e.target === e.currentTarget && !running && phase !== 'pick' && onClose()}>
      <div className="move-dialog" role="dialog" aria-label={title}>
        <header className="move-head">
          <Icon name="move" size={18} />
          <h3 title={title}>{title}</h3>
          <div className="spacer" />
          {phase !== 'log' && phase !== 'run' && (log.length > 0 || journal || startupNotes.length > 0) && (
            <button className="btn small ghost" onClick={() => setPhase('log')}>
              <Icon name="history" size={14} /> 옮긴 기록
            </button>
          )}
          <button className="icon-btn" title={running ? '옮기는 중에는 닫을 수 없습니다 (취소를 누르세요)' : '닫기 (Esc)'} disabled={running} onClick={onClose}>
            <Icon name="close" size={18} />
          </button>
        </header>

        {phase === 'pick' && (
          <>
            <div className="move-body">
              <section className="move-pick">
                {favorites.length > 0 && (
                  <div>
                    <h4>자주 쓰는 폴더</h4>
                    <div className="move-chips">
                      {favorites.map((f) => {
                        const why = favoriteBlocked(f, roots)
                        const name = favoriteLabel(f, roots)
                        return (
                          <span key={`${f.root}|${f.dir}`} className={`move-chip fav${sameDest(dest, f) ? ' on' : ''}${why ? ' blocked' : ''}`}>
                            <button
                              className="fav-pick"
                              disabled={!!why}
                              title={why ? `${name}\n고를 수 없습니다: ${why.why}` : name}
                              onClick={() => choose({ root: f.root, dir: f.dir })}
                            >
                              <Icon name="star" size={13} fill={!why} />
                              <span>{name}</span>
                              {why && <em>{why.tag}</em>}
                            </button>
                            <button className="fav-x" title="자주 쓰는 폴더에서 빼기 (폴더와 파일은 그대로)" onClick={() => togglePin(f)}>
                              <Icon name="close" size={11} />
                            </button>
                          </span>
                        )
                      })}
                    </div>
                  </div>
                )}
                {suggestions.length > 0 && (
                  <div>
                    <h4>배우 폴더</h4>
                    <div className="move-chips">
                      {suggestions.map((s) => (
                        <button
                          key={`${s.dest.root}|${s.dest.dir}`}
                          className={`move-chip actress${sameDest(dest, s.dest) ? ' on' : ''}`}
                          title={destLabel(s.dest, roots)}
                          onClick={() => choose(s.dest)}
                        >
                          <Icon name="user" size={13} />
                          <span>{s.name}</span>
                        </button>
                      ))}
                    </div>
                  </div>
                )}
                {recent.length > 0 && (
                  <div>
                    <h4>최근 옮긴 곳</h4>
                    <div className="move-chips">
                      {recent.map((d) => (
                        <button key={`${d.root}|${d.dir}`} className={`move-chip${sameDest(dest, d) ? ' on' : ''}`} title={destLabel(d, roots)} onClick={() => choose(d)}>
                          <Icon name="history" size={13} />
                          <span>{destLabel(d, roots)}</span>
                        </button>
                      ))}
                    </div>
                  </div>
                )}
                <div>
                  <h4>영상 폴더 (연결된 것만)</h4>
                  <div className="move-roots seg-group sub">
                    {(listing?.roots ?? []).map((r) => (
                      <button
                        key={r.id}
                        className={shownRoot === r.id ? 'on' : ''}
                        disabled={!r.online}
                        title={r.online ? (r.current ?? r.path) : '연결돼 있지 않아 옮길 수 없습니다'}
                        onClick={() => {
                          setTreeRoot(r.id)
                          choose({ root: r.id, dir: '' })
                        }}
                      >
                        {r.label}
                      </button>
                    ))}
                  </div>
                </div>
                {shownRoot && roots.get(shownRoot) ? (
                  <DestTree key={shownRoot} root={roots.get(shownRoot)!} dest={dest} made={made} onPick={choose} />
                ) : (
                  <p className="muted small">연결된 영상 폴더가 없습니다. 외장하드를 연결하세요.</p>
                )}
                <div className="move-newdir">
                  <input
                    value={newName}
                    maxLength={120}
                    placeholder={dest ? '고른 폴더 안에 새 폴더' : '새 폴더 이름'}
                    onChange={(e) => setNewName(e.target.value)}
                    onKeyDown={(e) => e.key === 'Enter' && addFolder()}
                  />
                  <button className="btn small" disabled={!shownRoot || badName(newName)} onClick={addFolder} title="옮길 때 이 폴더를 만듭니다">
                    <Icon name="plus" size={14} /> 새 폴더
                  </button>
                </div>
              </section>

              <section className="move-plan">
                {dest ? (
                  <div className="move-target">
                    <span className="muted">옮길 곳</span>
                    <b>{destLabel(dest, roots)}</b>
                    {plan?.create && <span className="ok-tag">새 폴더</span>}
                    <div className="spacer" />
                    <button
                      className="btn small ghost"
                      title={
                        pinned ? '자주 쓰는 폴더에서 뺍니다 (폴더와 파일은 그대로)' : `다음에 한 번 눌러 고를 수 있게 자주 쓰는 폴더에 고정합니다 (${MAX_MOVE_FAVORITES}개까지)`
                      }
                      onClick={() => togglePin(dest)}
                    >
                      <Icon name="star" size={13} fill={pinned} /> {pinned ? '자주 쓰는 폴더에서 빼기' : '자주 쓰는 폴더에 고정'}
                    </button>
                  </div>
                ) : (
                  <div className="move-target muted">왼쪽에서 옮길 곳(등록한 영상 폴더 안)을 고르세요.</div>
                )}
                {planErr && <p className="err small">{planErr}</p>}
                {plan && (
                  <ul className="move-summary">
                    <li>
                      옮길 영상 {plan.count.toLocaleString()}개 · {formatBytes(plan.bytes)} (자막 포함)
                    </li>
                    {usable.length - crossCount > 0 && <li>같은 드라이브 {usable.length - crossCount}개: 이름 바꾸기로 바로 옮깁니다</li>}
                    {crossCount > 0 && (
                      <li className="warn">
                        다른 드라이브 {crossCount}개 · {formatBytes(plan.copyBytes)}: 복사하고 끝까지 비교한 뒤 원본을 지웁니다 (휴지통에 넣지 않음). USB 하드면 몇 분 걸릴 수
                        있습니다
                      </li>
                    )}
                    {plan.free !== null && (
                      <li className={plan.short ? 'bad' : ''}>
                        옮길 곳 빈 공간 {formatBytes(plan.free)} (여유 {formatBytes(plan.reserve)}는 남깁니다)
                        {plan.short && ` — 모자랍니다 (필요 ${formatBytes(plan.copyBytes)} + 여유 ${formatBytes(plan.reserve)})`}
                      </li>
                    )}
                    {usable.some((i) => i.sharedSubs > 0) && <li>같은 이름의 다른 영상(확장자만 다름)도 쓰는 자막은 복사만 하고 원래 자리에도 남깁니다</li>}
                    {plan.notes.map((n) => (
                      <li key={n} className="warn">
                        {n}
                      </li>
                    ))}
                  </ul>
                )}
                {settings.qbitConfirm && torrentCount > 0 && (
                  <label className="check small" style={{ marginBottom: 8 }}>
                    <input type="checkbox" checked={torrentOk} onChange={(e) => setTorrentOk(e.target.checked)} /> qBittorrent 저장 폴더의 파일 {torrentCount}개도 옮기기 (옮기면
                    공유가 끊깁니다)
                  </label>
                )}
                <h4>
                  옮길 파일 {picked.size}/{files.length}
                  {files.length > 1 && (
                    <button className="link small" style={{ marginLeft: 8 }} onClick={() => setPicked(picked.size ? new Set() : allPick())}>
                      {picked.size ? '모두 빼기' : '모두 고르기'}
                    </button>
                  )}
                </h4>
                <ul className="move-files">
                  {files.map((f) => {
                    const item = plan?.items.find((i) => i.id === f.id)
                    const on = picked.has(f.id)
                    const reason = f.dvd ? 'DVD 폴더는 옮기지 않습니다 (탐색기에서 폴더째 옮기세요)' : on ? (item?.skip ?? null) : null
                    return (
                      <li key={f.id} className={reason || !on ? 'skip' : ''}>
                        <input
                          type="checkbox"
                          checked={on}
                          disabled={f.dvd}
                          onChange={(e) =>
                            setPicked((s) => {
                              const n = new Set(s)
                              if (e.target.checked) n.add(f.id)
                              else n.delete(f.id)
                              return n
                            })
                          }
                        />
                        <span className="mv-name" title={f.name}>
                          {f.name}
                        </span>
                        <span>
                          {item && !item.skip && on && (item.cross ? <span className="warn-tag">다른 드라이브</span> : <span className="tag-mini">같은 드라이브</span>)}
                          {f.torrent && <span className="warn-tag">토렌트 폴더</span>}
                        </span>
                        <span className="mv-size">{formatBytes(f.size)}</span>
                        <span className={`mv-sub${reason ? ' reason' : ''}`} title={reason ?? placeOf(f, roots)}>
                          {reason ?? `${placeOf(f, roots)}${f.subs ? ` · 자막 ${f.subs}개 함께` : ''}${item?.sharedSubs ? ` (${item.sharedSubs}개는 다른 영상도 써서 복사)` : ''}`}
                        </span>
                      </li>
                    )
                  })}
                </ul>
              </section>
            </div>
            <footer className="move-foot">
              <span className="muted small">
                옮길 곳은 등록한 영상 폴더 안만 됩니다. 같은 이름이 있으면 덮어쓰지 않고 건너뜁니다. 정한 품번·영상 정보·평점(이름)·재생 기록은 따라갑니다.
              </span>
              <div className="spacer" />
              <button className="btn small" onClick={onClose}>
                닫기
              </button>
              <button className="btn small primary" disabled={!plan || !usable.length || plan.short} onClick={() => void runMove()}>
                <Icon name="move" size={14} /> 옮기기 {usable.length ? `${usable.length}개` : ''}
              </button>
            </footer>
          </>
        )}

        {phase === 'run' && (
          <div className="move-body single">
            <section className="move-pane">
              <div className="move-progress">
                {progress ? (
                  <>
                    <div className="mv-now" title={progress.name}>
                      {progress.undo ? '되돌리는 중' : '옮기는 중'} {progress.index}/{progress.count} · <b>{progress.name}</b>
                    </div>
                    <div className="move-bar">
                      <i style={{ width: `${Math.min(100, (progress.total ? progress.done / progress.total : (progress.index - 1) / progress.count) * 100).toFixed(1)}%` }} />
                    </div>
                    <div className="muted small">
                      {PHASE[progress.phase]}
                      {progress.total > 0 &&
                        ` · 복사·비교 ${formatBytes(Math.min(progress.done, progress.total))} / ${formatBytes(progress.total)}${rate ? ` · ${formatBytes(rate)}/s · 남은 시간 ${etaText((progress.total - progress.done) / rate)}` : ''}`}
                    </div>
                  </>
                ) : (
                  <div className="mv-now">
                    준비하는 중 <span className="spinner" />
                  </div>
                )}
                <p className="muted small">
                  다른 드라이브는 복사하고 끝까지 비교해 같을 때만 원본을 지웁니다. 취소하면 지금 복사하던 파일은 복사본만 지우고 원본은 그대로 둡니다 (원본을 지우기 시작한 파일은
                  끝까지 합니다).
                </p>
                <div>
                  <button className="btn" disabled={cancelling} onClick={cancel}>
                    {cancelling ? '취소하는 중…' : '취소'}
                  </button>
                </div>
              </div>
            </section>
          </div>
        )}

        {phase === 'done' && result && (
          <>
            <div className="move-body single">
              <section className="move-pane">
                <ResultView result={result.r} undo={result.undo} where={result.dest ? destLabel(result.dest, roots) : null} />
              </section>
            </div>
            <footer className="move-foot">
              <div className="spacer" />
              {result.dest && result.r.moved > 0 && (
                <button className="btn small" onClick={() => goTo(result.dest!)}>
                  <Icon name="folder" size={14} /> 옮긴 폴더 보기
                </button>
              )}
              {result.r.batch && (
                <button className="btn small" onClick={() => void runUndo(result.r.batch!, result.r.moved)}>
                  <Icon name="history" size={14} /> 되돌리기
                </button>
              )}
              <button className="btn small primary" onClick={onClose}>
                닫기
              </button>
            </footer>
          </>
        )}

        {phase === 'log' && (
          <div className="move-body single">
            <section className="move-pane">
              {journal && <JournalBox journal={journal} onDiscard={() => void discardJournal()} />}
              {startupNotes.length > 0 && (
                <div className="move-notes">
                  <h4>이번에 켤 때 정리한 것</h4>
                  <ul>
                    {startupNotes.map((n, i) => (
                      <li key={i}>{n}</li>
                    ))}
                  </ul>
                </div>
              )}
              <MoveLog log={log} roots={roots} onUndo={(batch, count) => void runUndo(batch, count)} />
            </section>
          </div>
        )}
      </div>
    </div>
  )
}
