// 내 영상 › 정리 후보: 평점도 재생 기록도 없이 오래된 작품을 취향이 낮고 큰 순으로 보여 준다. 여기서는 아무것도 저절로 보내지 않는다.
// 카드의 🗑나 "고르기"로 고른 것만, 작품 탭과 같은 확인(WorksPickBar → VideosProvider.trash)을 거쳐 윈도우 휴지통으로 간다.
import { useCallback, useEffect, useMemo, useState } from 'react'
import { useMinuteNow } from '../clock'
import { CLEANUP_MONTHS, CLEANUP_SORTS, cleanupCodes, cleanupNote, DEFAULT_CLEANUP, restoredCleanup, sortCleanup, workBytes, type CleanupSort } from '../cleanupView'
import { useApp } from '../store'
import { useTabPage, useTabScope, useTabValue } from '../tabState'
import { errMsg, formatBytes } from '../util'
import { emptySummary, useOwnedSummaries, useVideos } from '../videos'
import { codePaging } from '../viewerPaging'
import { pickedInView, togglePicked } from '../worksPick'
import { CoverGrid } from './CoverCard'
import { Icon } from './Icon'
import { PageStep, Pagination } from './Pagination'
import { WorksPickBar } from './WorksPickBar'

export function Cleanup({ active }: { active: boolean }) {
  const scope = useTabScope()
  const { settings, library, catalog } = useApp()
  const { owned, played } = useVideos()
  const [opts, setOpts] = useTabValue(scope, 'cleanup', DEFAULT_CLEANUP, restoredCleanup)
  const [page, setPage] = useTabPage(scope, JSON.stringify(opts))
  // 날짜 조건은 달 단위라 1분 시계로 충분하다 (자정을 넘겨도 다시 그려질 때 맞는다)
  const now = useMinuteNow(active)
  const day = Math.floor(now / 86_400_000) * 86_400_000

  // 가진 작품의 취향 점수 (main이 지금 기록으로 계산). 탭을 열 때와 취향 설정이 바뀔 때만 받는다:
  // 1,700편에 3초쯤 걸려 그동안 검색이 기다리고, 하나 보낼 때마다 다시 받으면 보던 순서가 뒤바뀐다
  const [scores, setScores] = useState<Record<string, number> | null>(null)
  const [error, setError] = useState('')
  const ready = !!catalog?.ready
  useEffect(() => {
    if (!active || !ready) return
    let alive = true
    window.api.ownedTaste().then(
      (r) => {
        if (!alive) return
        setScores(r)
        setError('')
      },
      (e) => alive && setError(errMsg(e)),
    )
    return () => {
      alive = false
    }
  }, [active, ready, catalog?.importedAt, settings.tasteMuted, settings.tasteBoosted, settings.tasteBoostFactors, settings.torrentTaste, settings.trashedTaste])

  const codes = useMemo(() => cleanupCodes(owned, played, library, { months: opts.months, online: opts.online }, day), [owned, played, library, opts.months, opts.online, day])
  const sorted = useMemo(() => sortCleanup(codes, owned, scores, opts.sort), [codes, owned, scores, opts.sort])
  const bytes = useMemo(() => codes.reduce((a, c) => a + workBytes(owned.get(c)!), 0), [codes, owned])

  // 취향으로 줄 세우는데 점수가 아직이면 기다린다 (보는 사이에 카드가 자리를 바꾸지 않게)
  const waiting = ready && !scores && !error && (opts.sort === 'mix' || opts.sort === 'taste')

  const perPage = settings.perPage
  const pages = Math.max(1, Math.ceil(sorted.length / perPage))
  const currentPage = Math.min(page, pages)
  const pageCodes = useMemo(() => sorted.slice((currentPage - 1) * perPage, currentPage * perPage), [sorted, currentPage, perPage])
  const { map: summaries, loading } = useOwnedSummaries(pageCodes, active)
  const items = useMemo(() => pageCodes.map((c) => summaries.get(c) ?? emptySummary(c)), [pageCodes, summaries])
  const notes = useMemo(() => new Map(pageCodes.map((c) => [c, cleanupNote(owned.get(c)!, scores?.[c], day)])), [pageCodes, owned, scores, day])
  const paging = useMemo(() => codePaging(sorted, perPage, currentPage, (list) => window.api.byCodes(list), setPage), [sorted, perPage, currentPage, setPage])

  const [picked, setPicked] = useState<Set<string>>(() => new Set())
  const [pickMode, setPickMode] = useState(false)
  const onPick = useCallback((code: string) => setPicked((p) => togglePicked(p, code)), [])
  const pick = useMemo(() => ({ mode: pickMode, picked, onPick }), [pickMode, picked, onPick])
  const pickedCodes = useMemo(() => pickedInView(picked, sorted), [picked, sorted])

  return (
    <>
      <p className="muted small picks-note">
        내 평점도 재생 기록(앱·PotPlayer)도 없이 오래된 작품입니다. 보고 나서 카드의 휴지통이나 "고르기"로 보내세요. 남길 작품은 카드의 확인(✓)이나 즐겨찾기(★)를 누르면 이 목록에서
        빠집니다. 빈 공간은 윈도우 휴지통을 비운 뒤에 늘어납니다.
      </p>
      <div className="filterbar">
        <select aria-label="받은 지 지난 기간" value={opts.months} onChange={(e) => setOpts((o) => ({ ...o, months: Number(e.target.value) }))}>
          {CLEANUP_MONTHS.map((m) => (
            <option key={m} value={m}>
              받은 지 {m < 12 ? `${m}개월` : `${m / 12}년`} 넘음
            </option>
          ))}
        </select>
        <div className="seg-group sub" aria-label="정리 후보 순서">
          {CLEANUP_SORTS.map(([s, label]) => (
            <button key={s} className={opts.sort === s ? 'on' : ''} onClick={() => setOpts((o) => ({ ...o, sort: s as CleanupSort }))}>
              {label}
            </button>
          ))}
        </div>
        <button
          className={`chip-toggle${opts.online ? ' on' : ''}`}
          title="지금 연결된 드라이브에 파일이 있는 작품만 (빠진 드라이브의 파일은 보낼 수 없습니다)"
          onClick={() => setOpts((o) => ({ ...o, online: !o.online }))}
        >
          연결된 것만
        </button>
        <div className="spacer" />
        <button
          className={`btn small${pickMode ? ' on' : ''}`}
          title="켜면 카드를 눌러 여러 작품을 고릅니다 (꺼져 있어도 Ctrl+클릭으로 고릅니다)"
          onClick={() => setPickMode((v) => !v)}
        >
          <Icon name="check" size={14} /> 고르기
        </button>
        <span className="muted small">
          {sorted.length.toLocaleString()}편 · {formatBytes(bytes)}
          {loading && <span className="spinner" />}
        </span>
        <PageStep page={currentPage} pages={pages} onPage={setPage} />
      </div>
      {error && <p className="err small">취향 점수를 읽지 못해 용량으로만 줄 세웁니다: {error}</p>}
      {(pickMode || pickedCodes.length > 0) && (
        <WorksPickBar codes={pickedCodes} pageCount={pageCodes.length} onPickPage={() => setPicked((p) => new Set([...p, ...pageCodes]))} onClear={() => setPicked(new Set())} />
      )}
      {waiting ? (
        <div className="empty">
          <span className="spinner" /> 가진 작품의 취향 점수를 계산하는 중…
        </div>
      ) : sorted.length === 0 ? (
        <div className="empty small-empty">이 조건에 맞는 정리 후보가 없습니다.</div>
      ) : (
        <CoverGrid items={items} notes={notes} active={active} pick={pick} paging={paging} />
      )}
      {!waiting && <Pagination page={currentPage} pages={pages} onPage={setPage} />}
    </>
  )
}
