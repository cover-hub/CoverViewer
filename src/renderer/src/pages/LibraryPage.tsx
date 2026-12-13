import { useEffect, useMemo, useState } from 'react'
import type { WatchReport, WorkSummary } from '@shared/types'
import { useConfirm } from '../confirm'
import { CompareView } from '../components/CompareView'
import { WorkListsView } from '../components/WorkLists'
import { CoverGrid } from '../components/CoverCard'
import { FollowList } from '../components/FollowList'
import { WatchChanges } from '../components/WatchChanges'
import { Icon } from '../components/Icon'
import { Pagination } from '../components/Pagination'
import { useRouter, type LibraryTab } from '../router'
import { useCompareCodes } from '../compare'
import { useWorkLists } from '../workLists'
import { useMinuteNow } from '../clock'
import { filterByOwned, interestState, interestText, INTEREST_STATES, matchesLibraryText, type InterestState, type OwnedFilter } from '../libraryView'
import { useApp, useKoTitles } from '../store'
import { errMsg, koTitleOf, relativeTime } from '../util'
import { useOwnedSummaries, useVideos } from '../videos'
import { useTabPage, useTabScope, useTabValue } from '../tabState'
import { restoredChoice } from '../tabStateView'

const TABS: { tab: LibraryTab; label: string }[] = [
  { tab: 'favorite', label: '즐겨찾기' },
  { tab: 'interest', label: '관심 작품 상태' },
  { tab: 'checked', label: '확인 완료' },
  { tab: 'note', label: '메모' },
  { tab: 'history', label: '최근 연 표지' },
  { tab: 'all', label: '보관함 전체' },
  { tab: 'follow', label: '팔로우' },
  { tab: 'compare', label: '비교함' },
  { tab: 'lists', label: '내 목록' },
  { tab: 'changes', label: '정보 변경' },
]

type Sort = 'added' | 'code' | 'updated'

export function LibraryPage({ tab, active }: { tab: LibraryTab; active: boolean }) {
  const confirm = useConfirm()
  const { replace } = useRouter()
  const now = useMinuteNow(active)
  const { library, history, settings, toast, catalog, follows, received, torrents } = useApp()
  const koTitles = useKoTitles()
  const { owned, played } = useVideos()
  const compareCount = useCompareCodes().length
  const listCount = useWorkLists().lists.length
  const scope = useTabScope()
  const [filter, setFilter] = useTabValue(scope, 'filter', '')
  // 내 영상에 있는지로 거르기: "없는 것"이 구할 목록이다 (TXT·CSV 내보내기도 이 목록 그대로)
  const [ownedMode, setOwnedMode] = useTabValue<OwnedFilter>(scope, 'ownedMode', 'all', (v, fallback) => restoredChoice(v, ['all', 'lack', 'have'], fallback))
  const [sort, setSort] = useTabValue<Sort>(scope, 'sort', 'added', (v, fallback) => restoredChoice(v, ['added', 'code', 'updated'], fallback))
  const [stage, setStage] = useTabValue<InterestState | 'all'>(scope, 'stage', 'all', (v, fallback) => restoredChoice(v, ['all', ...INTEREST_STATES.map(([key]) => key)], fallback))
  const [selectedPage, setPage] = useTabPage(scope, JSON.stringify(tab === 'interest' ? [filter, sort, ownedMode, stage] : [filter, sort, ownedMode]))
  const [items, setItems] = useState<WorkSummary[]>([])
  const [loading, setLoading] = useState(false)
  // 관심 작품 정보 변경: 데이터를 바꾸거나 업데이트가 끝나면(끝난 글은 견준 뒤에 온다) 다시 받는다
  const [watch, setWatch] = useState<WatchReport | null>(null)
  useEffect(() => {
    if (active) window.api.catalog.watchReport().then(setWatch, () => {})
  }, [active, catalog?.importedAt, catalog?.job?.phase])
  const watchSeen = () => window.api.catalog.watchSeen().then(setWatch, (e) => toast(errMsg(e)))

  const counts = useMemo(() => {
    const all = [...library.values()]
    return {
      favorite: all.filter((e) => e.favorite).length,
      interest: all.filter((e) => e.favorite).length,
      checked: all.filter((e) => e.checked).length,
      note: all.filter((e) => e.note.trim()).length,
      history: history.size,
      all: all.length,
      follow: follows?.list.length ?? 0,
      compare: compareCount,
      lists: listCount,
      changes: watch?.works.length ?? 0,
    }
  }, [library, history, follows, compareCount, listCount, watch])

  /** 이 탭의 품번 (정렬 순, 글자·내 영상 거르기 전) */
  const tabCodes = useMemo(() => {
    if (tab === 'follow' || tab === 'compare' || tab === 'lists' || tab === 'changes') return []
    if (tab === 'history') return [...history.values()].sort((a, b) => b.at - a.at).map((h) => h.code)
    const list = [...library.values()].filter((e) =>
      tab === 'favorite' || tab === 'interest' ? e.favorite : tab === 'checked' ? e.checked : tab === 'note' ? !!e.note.trim() : true,
    )
    list.sort((a, b) => (sort === 'code' ? a.code.localeCompare(b.code, 'en', { numeric: true }) : sort === 'updated' ? b.updatedAt - a.updatedAt : b.addedAt - a.addedAt))
    return list.map((e) => e.code)
  }, [tab, library, history, sort])

  const stages = useMemo(
    () => new Map(tab === 'interest' ? tabCodes.map((code) => [code, interestState(code, owned, received, played)]) : []),
    [tab, tabCodes, owned, received, played],
  )

  // 글자로 찾을 때는 원제·영어·한글 제목까지 보려고 이 탭 작품의 요약을 읽어 둔다 (한 번 읽은 것은 다시 읽지 않는다)
  const f = filter.trim()
  const { map: summaries } = useOwnedSummaries(f ? tabCodes : [], active)

  /** 이 탭의 품번 (글자·내 영상 거르기까지) */
  const codes = useMemo(() => {
    const textMatched = f
      ? tabCodes.filter((c) => {
          const e = library.get(c)
          const s = summaries.get(c)
          return matchesLibraryText(f, {
            code: c,
            title: e?.title ?? history.get(c)?.title,
            note: e?.note,
            summary: s,
            koTitle: s ? koTitleOf(s, koTitles) : (koTitles.get(c) ?? null),
          })
        })
      : tabCodes
    const ownedMatched = filterByOwned(
      textMatched,
      (c) => c,
      (c) => owned.has(c),
      ownedMode,
    )
    return tab === 'interest' && stage !== 'all' ? ownedMatched.filter((c) => stages.get(c) === stage) : ownedMatched
  }, [tabCodes, f, library, history, summaries, koTitles, owned, ownedMode, tab, stage, stages])

  const perPage = settings.perPage
  const pages = Math.max(1, Math.ceil(codes.length / perPage))
  const page = Math.min(selectedPage, pages)
  const pageCodes = useMemo(() => codes.slice((page - 1) * perPage, page * perPage), [codes, page, perPage])
  const pageKey = pageCodes.join(',')

  /** 품번 목록의 요약. 데이터에 없는 품번은 보관함에 기억해 둔 제목을 쓴다 */
  const loadItems = (list: string[]) =>
    window.api.byCodes(list).then((found) => found.map((s) => (s.titleJa || s.titleEn ? s : { ...s, titleJa: library.get(s.code)?.title ?? history.get(s.code)?.title ?? null })))

  useEffect(() => {
    if (!active) return
    let alive = true
    setLoading(true)
    loadItems(pageCodes)
      .then((list) => {
        if (!alive) return
        setItems(list)
      })
      .catch((e) => toast(errMsg(e)))
      .finally(() => alive && setLoading(false))
    return () => {
      alive = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pageKey, active, catalog?.importedAt])

  const notes = useMemo(() => new Map([...library.values()].filter((e) => e.note.trim()).map((e) => [e.code, e.note])), [library])
  const interestNotes = useMemo(
    () => new Map([...stages].map(([c, state]) => [c, `상태: ${interestText(state, owned.has(c), received.has(c))}${notes.has(c) ? `\n${notes.get(c)}` : ''}`])),
    [stages, owned, received, notes],
  )

  const importCsv = async () => {
    try {
      const r = await window.api.library.importCsv()
      if (r) toast(`가져왔습니다: 새로 ${r.added}개, 합침 ${r.updated}개${r.skipped ? `, 그대로 ${r.skipped}개` : ''}`)
    } catch (e) {
      toast(`가져오지 못했습니다: ${errMsg(e)}`)
    }
  }

  return (
    <div className="page">
      <header className="toolbar">
        <h2>보관함</h2>
        <div className="seg-group sub">
          {TABS.map((t) => (
            <button key={t.tab} className={tab === t.tab ? 'on' : ''} onClick={() => replace({ name: 'library', tab: t.tab })}>
              {t.label} <em className="seg-count">{counts[t.tab].toLocaleString()}</em>
              {t.tab === 'follow' && !!follows?.fresh && <em className="seg-new">새 {follows.fresh}</em>}
              {t.tab === 'changes' && !!watch?.works.length && !watch.seen && <em className="seg-new">새</em>}
            </button>
          ))}
        </div>
        <div className="spacer" />
        {tab !== 'follow' && tab !== 'compare' && tab !== 'lists' && tab !== 'changes' && (
          <>
            <button className="btn small" onClick={importCsv} title="ShowCover 보관함에서 내보낸 CSV(품번·즐겨찾기·확인 완료·메모)를 합칩니다">
              <Icon name="upload" size={15} /> ShowCover CSV 가져오기
            </button>
            <button
              className="btn small"
              disabled={!codes.length}
              title={`지금 보이는 목록 ${codes.length.toLocaleString()}개를 CSV(품번·즐겨찾기·확인 완료·메모·제목)로 저장 (찾기·내 영상 거르기 포함)`}
              onClick={async () => {
                // 탭에 보이는 목록 그대로 (최근 연 표지 탭도 그 목록. 보관함에 없는 품번은 제목만)
                const file = await window.api.library.exportCsv(codes)
                if (file) toast(`이 목록 ${codes.length.toLocaleString()}개를 CSV로 저장했습니다`)
              }}
            >
              <Icon name="download" size={15} /> 이 목록 CSV
            </button>
            <button
              className="btn small"
              disabled={!codes.length}
              title="지금 보이는 목록의 품번을 한 줄씩 TXT로 저장 (없는 것만 거르면 구할 목록)"
              onClick={async () => {
                const file = await window.api.library.exportTxt(codes)
                if (file) toast(`품번 ${codes.length}개를 저장했습니다`)
              }}
            >
              TXT
            </button>
          </>
        )}
      </header>

      {tab === 'follow' ? (
        <FollowList active={active} />
      ) : tab === 'compare' ? (
        <CompareView active={active} />
      ) : tab === 'lists' ? (
        <WorkListsView active={active} />
      ) : tab === 'changes' ? (
        <WatchChanges report={watch} active={active} now={now} onSeen={watchSeen} />
      ) : (
        <>
          {tab === 'interest' && (
            <>
              <p className="muted small">
                즐겨찾기한 품번의 상태를 한곳에서 봅니다. 구할 것 → 토렌트 기록 있음 → 보유 → 재생함 순서이며, 보유는 연결 안 된 폴더도 포함한 내 영상 목록 기준입니다. 토렌트
                기록은 다운로드 완료를 뜻하지 않고, 표지를 열어 본 기록은 재생으로 세지 않습니다.
              </p>
              {torrents.error && <p className="err small">토렌트 기록: {torrents.error} 마지막 정상 결과를 표시합니다.</p>}
              <div className="filterbar">
                <div className="seg-group sub" aria-label="관심 작품 상태">
                  <button className={stage === 'all' ? 'on' : ''} onClick={() => setStage('all')}>
                    전체 {tabCodes.length}
                  </button>
                  {INTEREST_STATES.map(([key, label]) => (
                    <button key={key} className={stage === key ? 'on' : ''} onClick={() => setStage(key)}>
                      {label} {tabCodes.filter((c) => stages.get(c) === key).length}
                    </button>
                  ))}
                </div>
              </div>
            </>
          )}
          {tab === 'history' && <p className="muted small">상세 뷰어에서 표지를 열어 본 기록입니다. 영상 재생 기록은 내 영상 → 최근 재생에서 볼 수 있습니다.</p>}
          <div className="filterbar">
            <div className="searchbox small">
              <Icon name="search" size={16} />
              <input value={filter} onChange={(e) => setFilter(e.target.value)} placeholder="품번·제목(원제·영어·한글)·메모에서 찾기" />
            </div>
            {owned.size > 0 && (
              <div className="seg-group sub" title="내 영상에 파일이 있는지로 거릅니다. 없는 것만 보고 TXT로 저장하면 구할 목록이 됩니다">
                {(
                  [
                    ['all', '전체'],
                    ['lack', '없는 것(구할 것)'],
                    ['have', '가진 것'],
                  ] as [OwnedFilter, string][]
                ).map(([m, label]) => (
                  <button key={m} className={ownedMode === m ? 'on' : ''} onClick={() => setOwnedMode(m)}>
                    {label}
                  </button>
                ))}
              </div>
            )}
            {tab !== 'history' && (
              <div className="seg-group sub">
                {(
                  [
                    ['added', '추가한 순'],
                    ['updated', '고친 순'],
                    ['code', '품번순'],
                  ] as [Sort, string][]
                ).map(([s, label]) => (
                  <button key={s} className={sort === s ? 'on' : ''} onClick={() => setSort(s)}>
                    {label}
                  </button>
                ))}
              </div>
            )}
            {tab === 'history' && history.size > 0 && (
              <>
                <span className="muted small">마지막으로 표지를 연 때: {relativeTime(Math.max(...[...history.values()].map((h) => h.at)), now)}</span>
                <button
                  className="btn small danger"
                  onClick={async () => {
                    if (!(await confirm('표지를 열어 본 기록을 모두 지울까요?'))) return
                    await window.api.history.clear()
                    toast('기록을 지웠습니다')
                  }}
                >
                  <Icon name="trash" size={15} /> 기록 지우기
                </button>
              </>
            )}
            <div className="spacer" />
            <span className="muted small">
              {codes.length.toLocaleString()}개{loading && <span className="spinner" />}
            </span>
          </div>

          {codes.length === 0 ? (
            <div className="empty">
              {filter || ownedMode !== 'all' || (tab === 'interest' && stage !== 'all') ? (
                '찾는 품번이 없습니다.'
              ) : tab === 'history' ? (
                '아직 표지를 열어 본 기록이 없습니다.'
              ) : (
                <>
                  <p>아직 비어 있습니다. 표지 카드의 ☆·✓ 버튼이나 뷰어의 메모로 추가합니다.</p>
                  <p className="muted small">ShowCover에서 쓰던 즐겨찾기·메모는 ShowCover 보관함의 "CSV 저장"으로 내보낸 뒤 위의 "ShowCover CSV 가져오기"로 옮길 수 있습니다.</p>
                </>
              )}
            </div>
          ) : (
            <>
              <CoverGrid
                items={items}
                active={active}
                notes={tab === 'interest' ? interestNotes : tab === 'note' || tab === 'all' ? notes : undefined}
                paging={
                  pages > 1
                    ? {
                        key: JSON.stringify([tab, filter, sort, ownedMode, stage, perPage, codes.length, codes[0]]),
                        page,
                        pages,
                        load: (p) => loadItems(codes.slice((p - 1) * perPage, p * perPage)),
                        onClose: setPage,
                      }
                    : undefined
                }
              />
              <Pagination page={page} pages={pages} onPage={setPage} />
            </>
          )}
        </>
      )}
    </div>
  )
}
