import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { imageSrc, KIND_LABELS, SORT_HINTS, SORT_LABELS } from '@shared/constants'
import { isFollowKind } from '@shared/followKey'
import { genreKo } from '@shared/genreKo'
import { seriesKey } from '@shared/titleKo'
import { SORT_KEYS, type SearchHistoryEntry, type SearchResult, type SortKey, type Suggestion, type Term, type TermKind } from '@shared/types'
import { useConfirm } from '../confirm'
import { releaseYears, yearOfMonthStart } from '../clock'
import { CatalogSetup, UpdateBanner } from '../components/CatalogPanel'
import { CoStars } from '../components/CoStars'
import { CoverGrid } from '../components/CoverCard'
import { Icon } from '../components/Icon'
import { NameEditor } from '../components/NameEditor'
import { PageStep, Pagination } from '../components/Pagination'
import { SUGGEST_COUNT_TITLE } from '../searchBarView'
import { SearchBar, type SearchBarHandle } from '../components/SearchBar'
import { SavedSearches } from '../components/SavedSearches'
import { SeriesMap } from '../components/SeriesMap'
import { hasQuery, useRouter, type SearchRoute } from '../router'
import { useApp, useTranslate, useKoTitles, useViewer } from '../store'
import { useTabScope, useTabValue } from '../tabState'
import { useMonthStart } from '../useMonthStart'
import { koreanSearchHint, relaxSearch, searchRestrictions } from '../searchView'
import { SEARCH_SHORTCUTS, shortcutAction } from '../shortcuts'
import { errMsg, isPersonKind, isTyping, personLabel } from '../util'
import { playlistIds, useOwnedSummaries, useVideos } from '../videos'

function searchLabel(terms: Term[], text: string): string {
  return [...terms.map((t) => `${t.exclude ? '-' : ''}${t.name}`), text].filter(Boolean).join(' ')
}

/**
 * 보이는 동안은 지금 값, 가려진 동안은 마지막으로 보였을 때의 값. 검색을 다시 할 열쇠를 가려진 화면에서 미룬다
 * (보이게 된 그 그리기에서 바로 새 값이 되어 한 번만 다시 찾는다. 보이는 화면은 조건과 함께 바뀌어도 두 번 찾지 않는다).
 */
function useShownKey(now: string, active: boolean): string {
  const [seen, setSeen] = useState(now)
  useEffect(() => {
    if (active) setSeen(now)
  }, [active, now])
  return active ? now : seen
}

export function SearchPage({ route, active }: { route: SearchRoute; active: boolean }) {
  const { push, replace } = useRouter()
  const { settings, updateSettings, catalog, toast, names, follows, setFollow, library, torrents } = useApp()
  const { viewer } = useViewer()
  const translate = useTranslate()
  const koTitles = useKoTitles()
  const { listing: videoListing, ownedSig, owned, isOnline, playAll, played } = useVideos()
  const hasVideos = (videoListing?.roots.length ?? 0) > 0
  // 발매 연도 목록은 올해에서 시작한다: 앱을 켜 둔 채 새해가 되면 달 시작이 바뀌어 새해가 목록에 늘어난다
  const monthStart = useMonthStart()
  const years = useMemo(() => releaseYears(yearOfMonthStart(monthStart)), [monthStart])
  const [editingName, setEditingName] = useState(false)
  const [savedOpen, setSavedOpen] = useTabValue(useTabScope(), 'savedPanel', false)
  const [result, setResult] = useState<SearchResult | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)
  const [nonce, setNonce] = useState(0)
  const [recent, setRecent] = useState<SearchHistoryEntry[]>([])
  const [saving, setSaving] = useState<{ done: number; total: number } | null>(null)
  const topRef = useRef<HTMLDivElement>(null)
  const routeRef = useRef(route)
  useEffect(() => {
    routeRef.current = route
  }, [route])
  const barRef = useRef<SearchBarHandle>(null)
  // 가려진(쌓여 있는) 검색 화면은 설정이 바뀌어도 다시 검색하지 않고, 다시 보일 때 반영한다.
  const [perPage, setPerPage] = useState(settings.perPage)
  useEffect(() => {
    if (active) setPerPage(settings.perPage)
  }, [active, settings.perPage])
  // 가리기 설정도 같다 (바뀌면 보일 때 다시 검색한다. 새 검색이 아니므로 스크롤·최근 검색은 그대로)
  const hideNow = JSON.stringify(settings.hide)
  const [hideKey, setHideKey] = useState(hideNow)
  useEffect(() => {
    if (active) setHideKey(hideNow)
  }, [active, hideNow])
  const tasteNow = useMemo(
    () =>
      route.sort === 'taste'
        ? JSON.stringify([
            videoListing?.files.map((f) => [f.code, f.name]),
            [...played].map(([code, p]) => [code, p.count]),
            [...library.values()].filter((e) => e.favorite).map((e) => e.code),
            settings.tasteMuted,
            settings.tasteBoosted,
            settings.tasteBoostFactors,
            settings.torrentTaste,
            settings.trashedTaste,
            torrents.folder,
            torrents.scannedAt,
          ])
        : '',
    [
      route.sort,
      videoListing,
      played,
      library,
      settings.tasteMuted,
      settings.tasteBoosted,
      settings.tasteBoostFactors,
      settings.torrentTaste,
      settings.trashedTaste,
      torrents.folder,
      torrents.scannedAt,
    ],
  )
  const [tasteKey, setTasteKey] = useState(tasteNow)
  useEffect(() => {
    if (active) setTasteKey(tasteNow)
  }, [active, tasteNow])
  // 작품 데이터 교체도 같다: 쌓인 검색 화면이 한꺼번에 다시 찾으면 보이는 검색이 검색 워커 줄의 맨 뒤에서 기다린다
  // (쌓인 검색 10개를 다시 찾는 데 실제 데이터로 약 1.2초). 보이는 화면은 바로, 가려진 화면은 다시 보일 때 찾는다.
  const catalogKey = useShownKey(`${catalog?.ready}:${catalog?.importedAt}`, active)

  const loadRecent = useCallback(() => window.api.searches.list().then(setRecent), [])
  useEffect(() => {
    if (active) void loadRecent()
  }, [active, loadRecent])

  // 내 영상이 바뀌면(훑기가 끝남) 머리말의 보유 수와 "가진 작품만" 결과를 맞추려고 다시 검색한다.
  // 이때는 새 검색이 아니므로 스크롤·최근 검색은 그대로 둔다.
  // 가려진 화면은 다시 보일 때 맞춘다 (데이터 교체와 같은 까닭)
  const ownedDep = useShownKey(route.filters.owned || route.terms.some((t) => !t.exclude) ? ownedSig : '', active)
  const lastAsked = useRef<{ route: SearchRoute; perPage: number; nonce: number } | null>(null)
  useEffect(() => {
    if (catalog === null) return
    const prev = lastAsked.current
    const fresh = !prev || prev.route !== route || prev.perPage !== perPage || prev.nonce !== nonce
    lastAsked.current = { route, perPage, nonce }
    let alive = true
    setLoading(true)
    setError(null)
    window.api
      .search({ text: route.text, terms: route.terms, sort: route.sort, page: route.page, perPage, filters: route.filters })
      .then(
        (r) => {
          if (!alive) return
          setResult(r)
          const label = searchLabel(route.terms, route.text)
          // 늘 빼는 장르의 제외 칩만 있는 첫 화면은 최근 검색에 남기지 않는다
          if (label && fresh && hasQuery(route)) window.api.searches.add({ label, text: route.text, terms: route.terms }).then(loadRecent)
        },
        (e) => alive && setError(errMsg(e)),
      )
      .finally(() => alive && setLoading(false))
    // 첫 목록을 받을 때는 탭의 저장한 스크롤을 지킨다. 새 조건·쪽으로 바꿨을 때만 맨 위로.
    if (fresh && prev) topRef.current?.scrollIntoView({ block: 'start' })
    return () => {
      alive = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [route, perPage, nonce, catalogKey, ownedDep, hideKey, tasteKey])

  // "/" 또는 Ctrl+F: 검색창으로
  useEffect(() => {
    if (!active) return
    const onKey = (e: KeyboardEvent) => {
      if (viewer) return
      if (shortcutAction(SEARCH_SHORTCUTS, { key: e.key, code: e.code, altKey: e.altKey, ctrlKey: e.ctrlKey, metaKey: e.metaKey, shiftKey: e.shiftKey, typing: isTyping(e) })) {
        e.preventDefault()
        barRef.current?.focus()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [active, viewer])

  const submit = (terms: Term[], text: string) => {
    if (JSON.stringify(terms) === JSON.stringify(route.terms) && text === route.text) setNonce((n) => n + 1)
    else push({ ...route, terms, text, page: 1 })
  }

  const setSort = (sort: SortKey) => replace({ ...route, sort, page: 1 })
  const setFilters = (patch: Partial<SearchRoute['filters']>) => replace({ ...route, filters: { ...route.filters, ...patch }, page: 1 })

  const items = result?.items ?? []
  const pages = result ? Math.ceil(result.total / result.perPage) : 0
  const paging = useMemo(
    () =>
      pages > 1
        ? {
            key: JSON.stringify([route, perPage, nonce, catalogKey, tasteKey]),
            page: route.page,
            pages,
            // 뷰어가 쪽 끝에서 이어 붙일 작품 정보만 읽는다. 표지는 그 작품을 볼 때 받는다.
            load: (page: number) => window.api.search({ text: route.text, terms: route.terms, sort: route.sort, page, perPage, filters: route.filters }).then((r) => r.items),
            onClose: (page: number) => {
              const current = routeRef.current
              if (page === current.page) return false
              replace({ ...current, page })
              return true
            },
          }
        : undefined,
    [pages, route, perPage, nonce, catalogKey, tasteKey, replace],
  )
  const isHome = !hasQuery(route)
  const codeMode = result?.mode === 'codes' || result?.mode === 'range'
  const header = result?.header
  const koHint = !loading && translate ? koreanSearchHint(result, route.text, translate.count) : null
  const restrictions = result ? searchRestrictions(route, result.mode, settings.hide.set || settings.hide.group || settings.hide.image) : []
  useEffect(() => setEditingName(false), [header?.kind, header?.id])

  const saveAll = async () => {
    const off = window.api.covers.onSaveProgress((done, total) => setSaving({ done, total }))
    try {
      setSaving({ done: 0, total: items.length })
      const r = await window.api.covers.saveMany(items.map((i) => ({ id: i.id, code: i.code })))
      if (r) toast(`표지 ${r.saved}개를 저장했습니다${r.failed ? ` (${r.failed}개 실패)` : ''}`)
    } catch (e) {
      toast(`저장하지 못했습니다: ${errMsg(e)}`)
    } finally {
      off()
      setSaving(null)
    }
  }

  // 배우 머리말의 "이어서 재생": 가진 작품 중 이 배우 작품 (작품 요약에서 배우를 본다)
  const actressOwned = header?.kind === 'actress' && header.owned > 0
  const ownedCodes = useMemo(() => (actressOwned ? [...owned.keys()] : []), [actressOwned, owned])
  const { map: ownedSummaries } = useOwnedSummaries(ownedCodes, active && actressOwned)
  const playActress = () => {
    if (!header) return
    const codes = ownedCodes
      .filter((c) => ownedSummaries.get(c)?.actresses.some((a) => a.id === header.id))
      .sort((a, b) => (ownedSummaries.get(a)?.date ?? '').localeCompare(ownedSummaries.get(b)?.date ?? ''))
    void playAll(playlistIds(codes, owned, isOnline), headerName ?? header.name)
  }

  // 시리즈 머리말: 이름을 번역해 보여 준다 (화면에 보일 때만, 한 번 번역하면 남는다)
  const wantSeriesKo = header?.kind === 'series' && settings.titleLang === 'ko'
  const seriesKo = wantSeriesKo ? (koTitles.get(seriesKey(header.id)) ?? header.ko ?? null) : null
  useEffect(() => {
    if (!wantSeriesKo || !active || !settings.translateEnabled || !header || header.ko || koTitles.has(seriesKey(header.id))) return
    window.api.titles.request([seriesKey(header.id)], 'viewer').catch(() => {})
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [header?.kind, header?.id, wantSeriesKo, active, settings.translateEnabled])

  const headerName = (() => {
    if (!header) return null
    if (seriesKo) return seriesKo
    if (header.kind === 'genre' && settings.genreKorean) return genreKo(header.name) ?? header.name
    if (isPersonKind(header.kind)) return personLabel(header.kind, header, settings, names)
    return header.name
  })()
  const title = isHome ? '최신 작품' : header ? headerName : result?.label || searchLabel(route.terms, route.text)
  // 배우·시리즈·감독·레이블 머리말의 팔로우
  const followKind = header && isFollowKind(header.kind) ? header.kind : null
  const followed = followKind ? follows?.list.find((f) => f.kind === followKind && f.id === header!.id) : undefined

  return (
    <div className="page">
      <div ref={topRef} />
      <header className="toolbar sticky">
        <SearchBar
          key={JSON.stringify([route.text, route.terms])}
          ref={barRef}
          terms={route.terms}
          text={route.text}
          stateKey={JSON.stringify([route.text, route.terms])}
          onSubmit={submit}
          recent={recent}
          onRemoveRecent={(label) => window.api.searches.remove(label).then(loadRecent)}
          placeholder='품번(SSIS-001, 500, SSIS-001~050, SSIS)·배우(한글도 됨)·장르·제작사·제목(한국어도 됨, "따옴표")  ·  / 키로 바로 입력'
        />
        <button
          className={`btn small${savedOpen ? ' on' : ''}`}
          aria-expanded={savedOpen}
          title="지금 검색 조건을 이름 붙여 저장하거나 저장한 검색을 엽니다 (새 결과 알림도 여기서 켭니다)"
          onClick={() => setSavedOpen((v) => !v)}
        >
          <Icon name="star" size={14} /> 저장한 검색
        </button>
      </header>

      <SavedSearches route={route} active={active} expanded={savedOpen} onOpen={push} />
      {catalog && !catalog.ready && (isHome ? <CatalogSetup /> : <CatalogSetup compact />)}
      {catalog?.ready && catalog.updateAvailable && <UpdateBanner />}

      {!(isHome && catalog && !catalog.ready) && (
        <div className="filterbar">
          <div className="seg-group sub" title="정렬">
            {SORT_KEYS.map((s) => (
              <button key={s} className={route.sort === s ? 'on' : ''} title={SORT_HINTS[s]} onClick={() => setSort(s)}>
                {SORT_LABELS[s]}
              </button>
            ))}
          </div>
          {!codeMode && (
            <>
              <label className="inline-field">
                <span className="bar-label">발매</span>
                <select value={route.filters.yearFrom ?? ''} onChange={(e) => setFilters({ yearFrom: e.target.value ? Number(e.target.value) : null })}>
                  <option value="">처음부터</option>
                  {years.map((y) => (
                    <option key={y} value={y}>
                      {y}년
                    </option>
                  ))}
                </select>
                <span className="muted">~</span>
                <select value={route.filters.yearTo ?? ''} onChange={(e) => setFilters({ yearTo: e.target.value ? Number(e.target.value) : null })}>
                  <option value="">지금까지</option>
                  {years.map((y) => (
                    <option key={y} value={y}>
                      {y}년
                    </option>
                  ))}
                </select>
              </label>
              <button
                className={`chip-toggle${route.filters.upcoming ? ' on' : ''}`}
                onClick={() => setFilters({ upcoming: !route.filters.upcoming })}
                title="오늘 이후 발매되는 작품도 보기"
              >
                발매 예정 포함
              </button>
              <button
                className={`chip-toggle${route.filters.hideChecked ? ' on' : ''}`}
                onClick={() => setFilters({ hideChecked: !route.filters.hideChecked })}
                title="보관함에서 확인 표시한 작품 숨기기"
              >
                확인한 작품 숨기기
              </button>
              <button
                className={`chip-toggle${route.filters.hideViewed ? ' on' : ''}`}
                onClick={() => setFilters({ hideViewed: !route.filters.hideViewed })}
                title="상세 뷰어에서 표지를 열어 본 기록으로 숨깁니다"
              >
                표지를 열어 본 작품 숨기기
              </button>
              <button
                className={`chip-toggle${route.filters.allEditions ? '' : ' on'}`}
                onClick={() => setFilters({ allEditions: route.filters.allEditions ? undefined : true })}
                title="같은 작품의 다른 판(한정판 D1YMDD-509·MXGS-1450D, 특전판 TKSNOS-392, 렌탈판 등)을 원래 품번 한 장으로 묶기 · 다른 판은 뷰어의 작품 정보에서 본다"
              >
                다른 판 묶기
              </button>
              {(route.filters.showHidden || !!result?.hidden) && (
                <button
                  className={`chip-toggle${route.filters.showHidden ? ' on' : ''}`}
                  onClick={() => setFilters({ showHidden: route.filters.showHidden ? undefined : true })}
                  title="설정 › 가리기(패키지·세트, 단체작·총집편, 이미지 비디오)로 숨긴 작품도 이 검색에서 보기"
                >
                  가린 것 보기 {!route.filters.showHidden && result?.hidden ? <em className="seg-count">{result.hidden.toLocaleString()}</em> : null}
                </button>
              )}
            </>
          )}
          {hasVideos && (
            <>
              <button
                className={`chip-toggle${route.filters.owned === 'have' ? ' on' : ''}`}
                onClick={() => setFilters({ owned: route.filters.owned === 'have' ? undefined : 'have' })}
                title="내 영상에 파일이 있는 작품만"
              >
                가진 작품만
              </button>
              <button
                className={`chip-toggle${route.filters.owned === 'lack' ? ' on' : ''}`}
                onClick={() => setFilters({ owned: route.filters.owned === 'lack' ? undefined : 'lack' })}
                title="내 영상에 파일이 없는 작품만"
              >
                없는 작품만
              </button>
            </>
          )}
          <div className="spacer" />
          <div className="seg-group sub" title="표지 표시">
            <button className={settings.coverMode === 'front' ? 'on' : ''} onClick={() => updateSettings({ coverMode: 'front' })}>
              앞표지
            </button>
            <button className={settings.coverMode === 'full' ? 'on' : ''} onClick={() => updateSettings({ coverMode: 'full' })}>
              전체 표지
            </button>
          </div>
          <div className="seg-group icons" title="카드 크기">
            {(['small', 'medium', 'large'] as const).map((s, i) => (
              <button key={s} className={settings.cardSize === s ? 'on' : ''} title={['작게', '보통', '크게'][i]} onClick={() => updateSettings({ cardSize: s })}>
                <span className={`size-dot d${i}`} />
              </button>
            ))}
          </div>
        </div>
      )}

      {header ? (
        <div className="entity-head">
          {header.image ? (
            <img src={imageSrc(header.image)} alt="" />
          ) : (
            <div className="entity-icon">
              <Icon name={header.kind === 'actress' ? 'user' : 'grid'} size={28} />
            </div>
          )}
          <div>
            <div className="muted small">{KIND_LABELS[header.kind]}</div>
            <h2>
              {headerName}
              {isPersonKind(header.kind) && settings.nameKorean && (
                <button className="icon-btn tiny head-edit" title="한글 이름 고치기" onClick={() => setEditingName((v) => !v)}>
                  <Icon name="edit" size={14} />
                </button>
              )}
            </h2>
            {(header.sub || (header.kind === 'genre' && headerName !== header.name)) && (
              <div className="muted">{[headerName !== header.name ? header.name : null, header.sub].filter(Boolean).join(' · ')}</div>
            )}
            {header.owned > 0 && (
              <button
                className={`owned-line${route.filters.owned === 'have' ? ' on' : ''}`}
                title={route.filters.owned === 'have' ? '모든 작품 보기' : '가진 작품만 보기'}
                onClick={() => setFilters({ owned: route.filters.owned === 'have' ? undefined : 'have' })}
              >
                <Icon name="play" size={12} /> {header.works.toLocaleString()}편 중 {header.owned.toLocaleString()}편 보유
              </button>
            )}
            {actressOwned && (
              <button className="owned-line" title="이 배우의 가진 작품을 발매일 순으로 이어서 재생합니다 (기본 플레이어)" onClick={playActress}>
                <Icon name="play" size={12} fill /> 이어서 재생
              </button>
            )}
            {editingName && isPersonKind(header.kind) && (
              <NameEditor kind={header.kind} id={header.id} auto={header.ko} original={header.name} onClose={() => setEditingName(false)} />
            )}
          </div>
          <div className="spacer" />
          {followKind && <FollowButton following={!!followed} fresh={followed?.fresh ?? 0} onToggle={(on) => setFollow(followKind, header.id, headerName ?? header.name, on)} />}
          <div className="result-actions">
            {result && <PageStep page={route.page} pages={pages} onPage={(p) => replace({ ...route, page: p })} />}
            <ResultActions items={items} saving={saving} onSaveAll={saveAll} />
          </div>
        </div>
      ) : (
        !(isHome && catalog && !catalog.ready) && (
          <div className="result-head">
            <div className="result-title">
              <strong>{title}</strong>
              {result && !codeMode && (
                <span className="muted">
                  {' '}
                  · {result.total.toLocaleString()}편{route.sort !== 'date' ? ` · ${SORT_LABELS[route.sort]}` : ''}
                </span>
              )}
              {result?.mode === 'range' && <span className="muted"> · {result.total.toLocaleString()}개</span>}
              {loading && <span className="spinner" />}
            </div>
            <div className="result-actions">
              {result && <PageStep page={route.page} pages={pages} onPage={(p) => replace({ ...route, page: p })} />}
              <ResultActions items={items} saving={saving} onSaveAll={saveAll} />
            </div>
          </div>
        )
      )}
      {header && result && (
        <div className="result-sub muted">
          {header.years && (
            <span title="발매된 작품의 첫해와 마지막 해">{header.years[0] === header.years[1] ? `${header.years[0]}년` : `${header.years[0]}~${header.years[1]}`} · </span>
          )}
          {result.total.toLocaleString()}편{loading && <span className="spinner" />}
        </div>
      )}
      {header?.kind === 'series' && result && <SeriesMap key={header.id} seriesId={header.id} active={active} />}
      {header?.kind === 'actress' && result && <CoStars key={header.id} actress={{ id: header.id, name: headerName ?? header.name }} active={active} />}

      {result?.notice && <div className="notice">{result.notice}</div>}
      {koHint && (
        <div className="notice">
          <Icon name="translate" size={16} /> {koHint}
        </div>
      )}
      {result && codeMode && result.missing > 0 && result.catalogReady && (
        <div className="notice">
          <Icon name="info" size={16} /> 품번 {result.missing.toLocaleString()}개는 작품 데이터에 없어 ShowCover 규칙으로 표지만 찾습니다.
        </div>
      )}
      {error && (
        <div className="notice error">
          검색하지 못했습니다: {error}
          <button className="btn small" onClick={() => setNonce((n) => n + 1)}>
            다시 시도
          </button>
        </div>
      )}

      {result && !loading && !error && items.length === 0 && !(isHome && catalog && !catalog.ready) && (
        <div className="empty">
          {result.total > 0 ? (
            <>
              이 쪽에는 결과가 없습니다.{' '}
              <button className="btn small" onClick={() => replace({ ...route, page: 1 })}>
                첫 쪽으로
              </button>
            </>
          ) : !result.catalogReady && !codeMode ? (
            <>배우·제목·장르 검색은 작품 데이터를 받은 뒤에 됩니다. 품번(예: SSIS-001, SSIS-001~050)은 지금도 표지를 찾을 수 있습니다.</>
          ) : (
            <>
              검색 결과가 없습니다.
              {restrictions.length > 0 && (
                <div className="empty-filters">
                  <p className="muted">적용 중: {restrictions.join(' · ')}</p>
                  <button className="btn small" onClick={() => replace(relaxSearch(route))}>
                    이번 검색 필터 풀기
                  </button>
                </div>
              )}
              {result.hidden ? ` 가린 작품 ${result.hidden.toLocaleString()}편은 "가린 것 보기"로 볼 수 있습니다.` : ''}
              {route.text && !route.terms.length && result.catalogReady && <DidYouMean text={route.text} />}
            </>
          )}
        </div>
      )}

      {items.length > 0 && <CoverGrid items={items} active={active} paging={paging} />}
      {result && <Pagination page={route.page} pages={pages} onPage={(p) => replace({ ...route, page: p })} />}
    </div>
  )
}

/**
 * 제목에서 못 찾았을 때: 같은 글자로 찾은 배우·장르·제작사를 보여준다.
 * 한글 이름("아오이")을 고르지 않고 Enter를 누르면 일본어 제목만 찾아 0편이 되기 때문.
 */
function DidYouMean({ text }: { text: string }) {
  const { searchFor } = useRouter()
  const { settings, names } = useApp()
  const [items, setItems] = useState<Suggestion[]>([])
  useEffect(() => {
    let alive = true
    window.api.suggest(text).then(
      (r) => alive && setItems(r.items.filter((s) => s.id !== undefined).slice(0, 10)),
      () => {},
    )
    return () => {
      alive = false
    }
  }, [text])
  if (!items.length) return null
  return (
    <div className="did-you-mean">
      <p className="muted">이것을 찾으셨나요?</p>
      <div className="dym-list">
        {items.map((s) => {
          const label =
            s.kind === 'genre' && settings.genreKorean
              ? (genreKo(s.label) ?? s.label)
              : isPersonKind(s.kind)
                ? personLabel(s.kind, { id: s.id!, name: s.label, ko: s.ko }, settings, names, true)
                : s.label
          return (
            <button key={`${s.kind}:${s.id}`} className={`dym-item kind-${s.kind}`} onClick={() => searchFor({ terms: [{ kind: s.kind as TermKind, id: s.id!, name: label }] })}>
              {s.image ? <img src={imageSrc(s.image)} alt="" /> : null}
              <span className="kind-tag">{KIND_LABELS[s.kind as TermKind]}</span>
              <span>{label}</span>
              {s.count !== undefined && (
                <span className="muted small" title={SUGGEST_COUNT_TITLE}>
                  {s.count.toLocaleString()}편
                </span>
              )}
            </button>
          )
        })}
      </div>
    </div>
  )
}

/** 배우·시리즈·감독·레이블 팔로우 (새 작품이 들어오면 보관함 → 팔로우에 모인다) */
function FollowButton({ following, fresh, onToggle }: { following: boolean; fresh: number; onToggle(on: boolean): void }) {
  const confirm = useConfirm()
  const { go, replace } = useRouter()
  if (!following) {
    return (
      <button className="btn small follow-btn" onClick={() => onToggle(true)} title="새 작품이 작품 데이터에 들어오면 알려 줍니다 (보관함 → 팔로우)">
        <Icon name="plus" size={15} /> 팔로우
      </button>
    )
  }
  return (
    <div className="follow-on">
      {fresh > 0 && (
        <button
          className="btn small primary"
          onClick={() => {
            go('library')
            replace({ name: 'library', tab: 'follow' })
          }}
        >
          새 작품 {fresh}
        </button>
      )}
      <button
        className="btn small follow-btn on"
        onClick={async () => {
          if (await confirm('팔로우를 끊을까요?')) onToggle(false)
        }}
        title="누르면 팔로우를 끊습니다"
      >
        <Icon name="check" size={15} /> 팔로우 중
      </button>
    </div>
  )
}

function ResultActions({ items, saving, onSaveAll }: { items: SearchResult['items']; saving: { done: number; total: number } | null; onSaveAll(): void }) {
  const { toast } = useApp()
  if (!items.length) return null
  return (
    <>
      <button
        className="btn small"
        title="이 쪽의 품번을 한 줄씩 복사"
        onClick={async () => {
          await window.api.app.copy(items.map((i) => i.code).join('\n'))
          toast(`품번 ${items.length}개를 복사했습니다`)
        }}
      >
        <Icon name="copy" size={15} /> 품번 복사
      </button>
      <button className="btn small" onClick={onSaveAll} disabled={!!saving} title="이 쪽의 원본 표지를 폴더에 저장">
        <Icon name="download" size={15} /> {saving ? `저장 중 ${saving.done}/${saving.total}` : '이 쪽 표지 저장'}
      </button>
    </>
  )
}
