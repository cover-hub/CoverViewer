// 중복 정리: 같은 작품(같은 분할, 또는 크기까지 같은) 파일이 여러 개인 묶음.
// 묶음마다 남길 파일·둘 자리·남는 이름·평점·자막을 고르고 계획을 확인한 뒤 정리한다 (DupGroupCard).
// 남길 파일은 고른 자리로 옮기고 나머지는 윈도우 휴지통으로 보낸다 (되살릴 수 있다, 영구 삭제는 하지 않는다).
// 같은 드라이브 안에서 옮긴 것은 아래 "정리 기록"에서 되돌린다.
// 품번 없는 영상의 중복(크기까지 같음·비슷함)도 같은 목록과 같은 정리 길로 다룬다 ("품번 없는 영상" 보기).
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { dirOf } from '@shared/videoPaths'
import type { DedupeEntry, VideoFile } from '@shared/videoTypes'
import { useConfirm, useFileConfirm } from '../confirm'
import { withinDir } from '../actressFolders'
import {
  batchBarText,
  batchConfirmText,
  batchDoneText,
  dedupeConfirmText,
  dedupeDoneText,
  dedupeRequest,
  dedupeRecoveryText,
  dedupeDiscardConfirmText,
  dupBatch,
  dupChoice,
  runBatch,
  undoDedupeConfirmText,
  type DupChoice,
  type DupPlan,
} from '../dupPlan'
import { dupListView, needsPick, type DupGroup, type DupShow, type DupSort } from '../dups'
import { useMinuteNow } from '../clock'
import { useApp, useKoTitles, useViewerActions } from '../store'
import { useTabPage, useTabScope, useTabValue } from '../tabState'
import { restoredChoice } from '../tabStateView'
import { errMsg, relativeTime, titleOf } from '../util'
import { useActressFolders, useOwnedSummaries, useVideos } from '../videos'
import { ActressFolderSummary } from './ActressFolderHead'
import { DupGroupCard } from './DupGroupCard'
import { Icon } from './Icon'
import { Pagination } from './Pagination'
import { useRequestThumbs } from './VideoTile'

const PER_PAGE = 30
const SEP = '\\'
const NO_PICK: Partial<DupChoice> = {}

type Sort = DupSort
type Show = DupShow

const api = window.api.videos

export function DupList({ active, recordsOnly = false }: { active: boolean; recordsOnly?: boolean }) {
  const scope = useTabScope()
  const now = useMinuteNow(active)
  const { settings, toast } = useApp()
  const { openViewer } = useViewerActions()
  const koTitles = useKoTitles()
  const { dups: codeDups, nocodeDups, isOnline, listing, roots } = useVideos()
  const listingNow = useRef({ listing, active })
  useLayoutEffect(() => {
    listingNow.current = { listing, active }
  }, [listing, active])
  const confirmJournal = useConfirm()
  const confirm = useFileConfirm(listing)
  const dups = useMemo(() => [...codeDups, ...nocodeDups], [codeDups, nocodeDups])
  const { folders } = useActressFolders(active && !recordsOnly)
  const [sort, setSort] = useTabValue<Sort>(scope, 'sort', 'spare', (v, f) => restoredChoice(v, ['spare', 'code'], f))
  const [show, setShow] = useTabValue<Show>(scope, 'show', 'all', (v, f) => restoredChoice(v, ['all', 'ready', 'editions', 'nocode'], f))
  const [page, setPage] = useTabPage(scope, JSON.stringify([sort, show]))
  const [notDupsOpen, setNotDupsOpen] = useTabValue(scope, 'notDupsOpen', false)
  const [trashOpen, setTrashOpen] = useTabValue<string[]>(scope, 'trashOpen', [], (v, f) => (Array.isArray(v) ? v.filter((key): key is string => typeof key === 'string') : f))
  const [busy, setBusy] = useState<string | null>(null)
  const [log, setLog] = useState<DedupeEntry[]>([])
  /** 묶음(signature)마다 사용자가 카드에서 고른 것. 한꺼번에 정리도 카드와 같은 선택을 쓴다 */
  const [picks, setPicks] = useState<ReadonlyMap<string, Partial<DupChoice>>>(new Map())
  const pick = useCallback((sig: string, p: Partial<DupChoice>) => setPicks((m) => new Map(m).set(sig, { ...m.get(sig), ...p })), [])
  /** 한꺼번에 정리하는 중: 몇 번째인지 */
  const [batchAt, setBatchAt] = useState<{ done: number; total: number } | null>(null)
  /** 한꺼번에 정리 멈추기 (지금 묶음은 끝까지 하고 다음 묶음부터 하지 않는다) */
  const stopRef = useRef(false)
  /** 모두 정리가 보내기 직전 지금 선택을 보려고 둔 picks (렌더 중에 고치지 않고 바뀐 뒤에 맞춘다) */
  const picksRef = useRef(picks)
  useEffect(() => {
    picksRef.current = picks
  }, [picks])

  const inActressFolder = useCallback(
    (f: VideoFile) => {
      const d = dirOf(f)
      return folders.some((a) => a.root === f.root && withinDir(d, a.rel))
    },
    [folders],
  )

  const loadLog = useCallback(() => api.dedupes().then(setLog, () => {}), [])
  useEffect(() => {
    if (active) void loadLog()
  }, [active, listing, loadLog])

  const groups = useMemo(() => dupListView(dups, show, sort, isOnline), [dups, show, sort, isOnline])

  const codes = useMemo(() => [...new Set(codeDups.map((g) => g.code))], [codeDups])
  const { map: summaries } = useOwnedSummaries(codes, active && !recordsOnly)
  const pages = Math.max(1, Math.ceil(groups.length / PER_PAGE))
  const currentPage = Math.min(page, pages)
  const pageGroups = groups.slice((currentPage - 1) * PER_PAGE, currentPage * PER_PAGE)
  // 보이는 쪽의 해상도를 먼저 읽게 한다
  useRequestThumbs(
    pageGroups.flatMap((g) => g.files).filter((f) => !f.width),
    active && !recordsOnly,
  )
  // 품번 없는 영상은 썸네일이 있어도 해상도가 없을 수 있다 (썸네일만 만들던 때의 것). 보이는 것부터 읽게 한다
  const unprobed = pageGroups
    .filter((g) => g.nocode)
    .flatMap((g) => g.files)
    .filter((f) => f.thumb && !f.width && isOnline(f))
    .map((f) => f.id)
    .join(',')
  useEffect(() => {
    if (active && !recordsOnly && unprobed) api.requestThumbs(unprobed.split(',')).catch(() => {})
  }, [active, recordsOnly, unprobed])

  const run = async (g: DupGroup, c: DupChoice, plan: DupPlan) => {
    if (listing?.pendingDedupe) return
    if (!(await confirm(dedupeConfirmText(g, plan), g.files))) return
    setBusy(g.key)
    try {
      const r = await api.dedupe(dedupeRequest(g, c, plan))
      toast(dedupeDoneText(r))
      void loadLog()
    } catch (e) {
      toast(`정리하지 못했습니다: ${errMsg(e)}`)
    } finally {
      setBusy(null)
    }
  }

  // 바로 정리할 수 있는 것 한꺼번에: 지금 순서대로, 카드에 보이는 선택 그대로 (dupPlan.ts의 dupBatch)
  const batch = useMemo(() => dupBatch(dupListView(dups, 'ready', sort, isOnline), picks, inActressFolder, roots, isOnline), [dups, sort, isOnline, picks, inActressFolder, roots])
  const runAll = async () => {
    if (listing?.pendingDedupe) return
    const items = batch.items
    if (
      !items.length ||
      !(await confirm(
        batchConfirmText(batch),
        items.flatMap((i) => i.g.files),
      ))
    )
      return
    stopRef.current = false
    setBusy('batch')
    try {
      // 하나씩 차례로 보낸다: main이 묶음마다 다시 확인하고(파일·크기·품번), 같은 잠금(옮기는 중·다른 정리 중)을 거친다. 첫 실패에서 멈춘다.
      // 그동안 카드 선택은 막혀 있지만, 보내기 직전 지금 선택이 처음 계획과 다르면 그 묶음에서 멈춘다
      const out = await runBatch(items, (req) => api.dedupe(req), {
        stop: () => stopRef.current,
        current: (item) => dupChoice(item.g, picksRef.current.get(item.g.signature) ?? {}, inActressFolder),
        onAt: (i) => setBatchAt({ done: i, total: items.length }),
        errText: errMsg,
      })
      toast(batchDoneText(out.results, items.length, out.failed, out.stopped))
    } finally {
      setBatchAt(null)
      setBusy(null)
      void loadLog()
    }
  }

  const notDup = async (g: DupGroup) => {
    try {
      await api.setNotDup(g.signature, true)
      toast(`${g.code || '품번 없는 영상 묶음'}을(를) 중복 아님으로 두었습니다 (아래 목록에서 되돌림)`)
    } catch (e) {
      toast(errMsg(e))
    }
  }

  const undo = async (e: DedupeEntry) => {
    if (listing?.pendingDedupe) return
    if (!(await confirm(undoDedupeConfirmText(e)))) return
    try {
      await api.undoDedupe(e.id)
      toast('원래 자리로 되돌렸습니다. 휴지통으로 보낸 파일은 윈도우 휴지통에서 복원하세요')
      void loadLog()
    } catch (err) {
      toast(`되돌리지 못했습니다: ${errMsg(err)}`)
    }
  }

  const counts = {
    all: dups.length,
    ready: dups.filter((g) => !needsPick(g) && g.files.every((f) => isOnline(f) && !f.dvd)).length,
    editions: dups.filter((g) => g.editions).length,
    nocode: nocodeDups.length,
  }
  const notDups = listing?.notDup ?? []
  const archives = listing?.dedupeArchives ?? []
  const discardJournal = async () => {
    const pending = listing?.pendingDedupe
    const token = listing?.dedupeToken
    if (!pending || !token || busy !== null) return
    const valid = () => listingNow.current.active && listingNow.current.listing?.dedupeToken === token && !!listingNow.current.listing.pendingDedupe
    if ((await confirmJournal(dedupeDiscardConfirmText(pending), valid)) !== true) return
    setBusy('discard')
    try {
      toast(await api.discardDedupeJournal(token))
    } catch (e) {
      toast(`기록을 버리지 못했습니다: ${errMsg(e)}`)
    } finally {
      setBusy(null)
    }
  }

  const history = (
    <section className="dup-log">
      <h3>정리 기록</h3>
      {listing?.pendingDedupe && (
        <div className="dup-pending">
          <p role="alert" className="dup-recovery">
            {dedupeRecoveryText(listing.pendingDedupe)}
          </p>
          <button className="btn small" disabled={busy !== null || !listing.dedupeToken} onClick={() => void discardJournal()}>
            기록만 버리기
          </button>
        </div>
      )}
      {archives.length > 0 && (
        <details className="dup-archives">
          <summary>보관한 중복 정리 기록 {archives.length}건</summary>
          {archives
            .slice()
            .reverse()
            .map((e) => (
              <section key={e.id}>
                <span className="muted small">{relativeTime(e.at, now)}</span>
                <p className="dup-recovery">{e.note}</p>
              </section>
            ))}
        </details>
      )}
      {log.length === 0 && <p className="muted small">완료한 정리 기록은 없습니다.</p>}
      <ul>
        {log.slice(0, 50).map((e) => (
          <li key={e.id} className={e.undone ? 'undone' : ''}>
            <span className="muted small">{relativeTime(e.at, now)}</span>
            <strong>{e.code ?? '품번 없음'}</strong>
            <span className="dl-name" title={e.to[1]}>
              {e.to[1].split(SEP).pop()}
            </span>
            <details
              open={trashOpen.includes(e.id)}
              onToggle={(event) => {
                const expanded = event.currentTarget.open
                setTrashOpen((current) => (expanded ? [...new Set([...current, e.id])] : current.filter((id) => id !== e.id)))
              }}
            >
              <summary className="muted small">휴지통 {e.trashed.length}개</summary>
              <ul className="muted small">
                {e.trashed.map((p) => (
                  <li key={p}>{p}</li>
                ))}
              </ul>
            </details>
            {e.copied && <span className="tag-mini">다른 드라이브</span>}
            <div className="spacer" />
            {e.undone ? (
              <span className="muted small">되돌림</span>
            ) : e.copied ? (
              <span className="muted small" title="다른 드라이브로 복사했습니다. 원본은 윈도우 휴지통에서 복원할 수 있습니다">
                되돌리기 없음
              </span>
            ) : (
              <button className="btn small" disabled={!!listing?.pendingDedupe} onClick={() => void undo(e)}>
                되돌리기
              </button>
            )}
          </li>
        ))}
      </ul>
    </section>
  )
  if (recordsOnly) return history

  return (
    <div className="dups">
      <ActressFolderSummary active={active} />
      {dups.length > 0 && (
        <div className="filterbar">
          <span className="dup-summary">
            같은 작품 여러 파일 <b>{codeDups.length.toLocaleString()}</b>건
            {nocodeDups.length > 0 && (
              <>
                {' '}
                · 품번 없는 영상 <b>{nocodeDups.length.toLocaleString()}</b>건
              </>
            )}
          </span>
          <div className="seg-group sub">
            {(
              [['all', '전체'], ['ready', '바로 정리할 수 있는 것'], ['editions', '판 다름'], ...(nocodeDups.length ? [['nocode', '품번 없는 영상']] : [])] as [Show, string][]
            ).map(([s, label]) => (
              <button
                key={s}
                className={show === s ? 'on' : ''}
                onClick={() => {
                  setShow(s)
                  setPage(1)
                }}
                title={
                  s === 'ready'
                    ? '드라이브가 모두 연결돼 있고 판이 같으며 길이가 크게 다르지 않은 묶음 (품번 없는 영상은 크기까지 같은 것)'
                    : s === 'editions'
                      ? '무수정(UC) 유출판·AI판·LTX·중국어 자막(-C)·자막 박힌 스트리밍판이 섞인 묶음'
                      : s === 'nocode'
                        ? '품번 없는 영상: 크기까지 같은 것, 길이·장면이 비슷한 것 (비슷한 것은 확인 필요)'
                        : undefined
                }
              >
                {label} <em className="seg-count">{counts[s].toLocaleString()}</em>
              </button>
            ))}
          </div>
          <div className="seg-group sub">
            {(
              [
                ['spare', '확보 용량 순'],
                ['code', '품번순'],
              ] as [Sort, string][]
            ).map(([s, label]) => (
              <button
                key={s}
                className={sort === s ? 'on' : ''}
                onClick={() => {
                  setSort(s)
                  setPage(1)
                }}
              >
                {label}
              </button>
            ))}
          </div>
          <div className="spacer" />
          <span className="muted small">남길 파일과 자리를 고르고 "정리"를 누르면 계획을 한 번 더 보여 줍니다. 지우는 것은 윈도우 휴지통으로만.</span>
        </div>
      )}

      {show === 'ready' && (batch.items.length > 0 || batch.unknownRes + batch.lengthDiff + batch.torrent + batch.series > 0 || batchAt) && (
        <div className="dup-batch">
          {batchAt ? (
            <>
              <span>
                한꺼번에 정리하는 중 {batchAt.done + 1} / {batchAt.total}
              </span>
              <span className="spinner" />
              <div className="spacer" />
              <button className="btn small" title="지금 묶음은 끝까지 하고 다음 묶음부터 하지 않습니다" onClick={() => (stopRef.current = true)}>
                멈추기
              </button>
            </>
          ) : (
            <>
              <span className="muted small">{batchBarText(batch)}</span>
              <div className="spacer" />
              <button className="btn small primary" disabled={busy !== null || !!listing?.pendingDedupe || !batch.items.length} onClick={() => void runAll()}>
                <Icon name="trash" size={14} /> 모두 정리 ({batch.items.length.toLocaleString()}개)
              </button>
            </>
          )}
        </div>
      )}

      {dups.length === 0 ? (
        <div className="empty">
          <p>같은 작품이 여러 파일로 있는 경우도, 같거나 비슷한 품번 없는 영상도 없습니다.</p>
        </div>
      ) : groups.length === 0 ? (
        <div className="empty small-empty">이 보기에 맞는 묶음이 없습니다.</div>
      ) : (
        <div className="dup-groups">
          {pageGroups.map((g) => {
            const s = summaries.get(g.code)
            return (
              <DupGroupCard
                key={g.signature}
                g={g}
                summary={s}
                title={s ? titleOf(s, settings, koTitles) : null}
                inActressFolder={inActressFolder}
                picked={picks.get(g.signature) ?? NO_PICK}
                onPick={(p) => pick(g.signature, p)}
                busy={busy !== null || !!listing?.pendingDedupe}
                onOpen={() => s && openViewer([s], 0)}
                onRun={(grp, c, plan) => void run(grp, c, plan)}
                onNotDup={(grp) => void notDup(grp)}
              />
            )
          })}
        </div>
      )}
      <Pagination page={currentPage} pages={pages} onPage={setPage} />

      {notDups.length > 0 && (
        <details className="dup-notdup" open={notDupsOpen} onToggle={(e) => setNotDupsOpen(e.currentTarget.open)}>
          <summary>중복 아님으로 둔 묶음 {notDups.length.toLocaleString()}개</summary>
          <ul>
            {notDups.map((sig) => (
              <li key={sig}>
                <span className="muted small">
                  {sig
                    .split('\n')
                    .map((l) => l.slice(0, l.lastIndexOf('|')))
                    .join(' · ')}
                </span>
                <div className="spacer" />
                <button className="btn small" onClick={() => void api.setNotDup(sig, false).catch((e) => toast(errMsg(e)))}>
                  다시 보이기
                </button>
              </li>
            ))}
          </ul>
        </details>
      )}

      {(log.length > 0 || listing?.pendingDedupe || archives.length > 0) && history}
    </div>
  )
}
