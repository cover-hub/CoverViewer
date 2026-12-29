// 추천: 새 작품(최근 발매·발매 예정 작품을 모두 취향 점수로, 마지막으로 본 뒤 들어온 것 표시),
// 내 취향(내 영상의 평점·재생과 즐겨찾기로 만든 취향에 맞는 작품, 보유 여부로 거르기),
// 다시 볼 것(가진 작품 중 평점이 높고 오래 안 본 것). 모두 PC 안의 데이터만 쓴다.
import { useEffect, useMemo, useState } from 'react'
import { dayNumber, TASTE_BOOST_MAX, TASTE_BOOST_STEPS } from '@shared/taste'
import type { TasteCondition, TasteEntry, TasteKind, TasteOptions, TasteResult } from '@shared/types'
import { codePaging } from '../viewerPaging'
import { useMinuteNow } from '../clock'
import { CopyCodesButton } from '../components/CopyCodesButton'
import { CoverGrid } from '../components/CoverCard'
import { Icon } from '../components/Icon'
import { Pagination } from '../components/Pagination'
import { TasteConditions } from '../components/TasteConditions'
import { FRESH_DEFAULT, setFreshCount } from '../picks'
import {
  addTasteCondition,
  boostText,
  KIND_LABEL,
  neverPlayedCount,
  rewatchNotes,
  rewatchRows,
  setTasteBoost,
  tasteBoostOf,
  tasteKey,
  tasteLabel,
  tasteNotes,
  tasteOwnedNote,
  tasteViewedHelp,
  toggleTasteBoost,
  type RewatchSort,
} from '../picksView'
import { useRouter, type PicksTab } from '../router'
import { useApp } from '../store'
import { errMsg } from '../util'
import { emptySummary, playlistIds, useOwnedSummaries, useVideos, workRating } from '../videos'
import { TorrentsTab } from './TorrentsTab'
import { useTabPage, useTabScope, useTabValue } from '../tabState'
import { restoredChoice, restoredTaste } from '../tabStateView'

const TABS: { tab: PicksTab; label: string; title: string }[] = [
  { tab: 'fresh', label: '새 작품', title: '최근 발매·발매 예정 작품을 모두 내 취향 점수로 (처음 보는 배우의 작품도). 마지막으로 본 뒤 새로 들어온 것은 표시' },
  { tab: 'taste', label: '내 취향', title: '내 영상(평점·재생)과 즐겨찾기로 만든 취향에 맞는 작품. 보유 여부로 고를 수 있습니다' },
  { tab: 'rewatch', label: '다시 볼 것', title: '가진 작품 중 평점이 높고 오래 안 본 것' },
  { tab: 'torrents', label: '받은 토렌트', title: '받은 .torrent 파일의 작품 중 내 영상에 없는 것' },
]

export function PicksPage({ tab, active }: { tab: PicksTab; active: boolean }) {
  const { replace } = useRouter()
  return (
    <div className="page">
      <header className="toolbar">
        <h2>추천</h2>
        <div className="seg-group sub">
          {TABS.map((t) => (
            <button key={t.tab} className={tab === t.tab ? 'on' : ''} title={t.title} onClick={() => replace({ name: 'picks', tab: t.tab })}>
              {t.label}
            </button>
          ))}
        </div>
      </header>
      {tab === 'torrents' ? (
        <TorrentsTab active={active} />
      ) : tab === 'rewatch' ? (
        <RewatchTab active={active} />
      ) : (
        <TasteTab key={tab} mode={tab === 'fresh' ? 'fresh' : 'all'} active={active} />
      )}
    </div>
  )
}

// ---------- 내 취향 ----------

const KINDS: TasteKind[] = ['actress', 'series', 'director', 'label', 'maker', 'genre', 'title']
const PERIODS: [TasteOptions['period'], string][] = [
  ['all', '전체'],
  ['1y', '최근 1년'],
  ['3m', '최근 3개월'],
]
const FRESH_PERIODS: [TasteOptions['period'], string][] = [
  ['2w', '최근 2주'],
  ['1m', '최근 1개월'],
  ['3m', '최근 3개월'],
]
const ALL_DEFAULT: TasteOptions = { mode: 'all', period: 'all', upcoming: false, showViewed: false }

/** 쪽 번호. 조건(reset)이 바뀌면 1쪽부터 (효과로 되돌리지 않고 그릴 때 정한다) */
function usePage(reset: string): [number, (p: number) => void] {
  return useTabPage(useTabScope(), reset)
}

/** mode: fresh(새 작품) · all(내 취향) */
function TasteTab({ active, mode }: { active: boolean; mode: 'fresh' | 'all' }) {
  const { settings, updateSettings, names, toast, catalog, torrents, library } = useApp()
  const { owned, played } = useVideos()
  const { searchFor, replace } = useRouter()
  const fresh = mode === 'fresh'
  const scope = useTabScope()
  const [opts, setOpts] = useTabValue<TasteOptions>(scope, 'opts', fresh ? FRESH_DEFAULT : ALL_DEFAULT, restoredTaste)
  const [result, setResult] = useState<{ key: string; value: TasteResult | null } | null>(null)
  const [pending, setPending] = useState<string | null>(null)
  const [refresh, setRefresh] = useState(0)
  /** 새 작품: 새로 들어온 것만 */
  const [onlyNew, setOnlyNew] = useTabValue(scope, 'onlyNew', false)
  const [selectedPage, setPage] = usePage(
    JSON.stringify([
      opts,
      settings.tasteMuted,
      settings.tasteHidden,
      settings.tasteBoosted,
      settings.tasteBoostFactors,
      settings.hide,
      settings.torrentTaste,
      settings.trashedTaste,
      onlyNew,
    ]),
  )
  // 취향 요약 접기 (이 PC에서 기억)
  const [profileOpen, setProfileOpen] = useTabValue(scope, 'profileOpen', () => {
    try {
      return localStorage.getItem('picks.profile') !== '0'
    } catch {
      return true
    }
  })
  const toggleProfile = () =>
    setProfileOpen((v) => {
      try {
        localStorage.setItem('picks.profile', v ? '0' : '1')
      } catch {
        // 저장 못 해도 지금 화면에는 반영
      }
      return !v
    })

  // 평점·재생 횟수가 바뀌면 다시 고른다. 뷰어로 본 작품(본 작품 빼기)은 목록이 흔들리지 않게 "다시 고르기"를 누를 때 반영한다.
  const sig = useMemo(() => [...owned.entries()].map(([c, o]) => `${c}:${workRating(o)}:${played.get(c)?.count ?? 0}`).join(','), [owned, played])
  const key = JSON.stringify([
    opts,
    sig,
    settings.tasteMuted,
    settings.tasteHidden,
    settings.tasteBoosted,
    settings.tasteBoostFactors,
    settings.hide,
    settings.torrentTaste,
    settings.trashedTaste,
    torrents.scannedAt,
    torrents.folder,
    catalog?.importedAt ?? 0,
    refresh,
  ])
  const ready = !!catalog?.ready
  const loading = pending === key && result?.key !== key

  useEffect(() => {
    if (!active || !ready || result?.key === key) return
    let alive = true
    setPending(key)
    window.api
      .taste(opts)
      .then((value) => alive && setResult({ key, value }))
      .catch((e) => alive && toast(`추천을 만들지 못했습니다: ${errMsg(e)}`))
      .finally(() => alive && setPending(null))
    return () => {
      alive = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, ready, key])

  const value = result?.value ?? null
  const hasValue = !!value
  // 새 작품을 보는 동안 배지는 0. 이 탭을 떠날 때 "봤음"을 남긴다 (보는 동안 기간을 바꿔도 새로 들어옴 표시가 그대로 남게)
  useEffect(() => {
    if (!fresh || !active || !hasValue) return
    setFreshCount(0)
    return () => void window.api.tasteSeen().catch(() => {})
  }, [fresh, active, hasValue])
  const newCount = useMemo(() => (value?.picks ?? []).filter((p) => p.fresh).length, [value])
  const picks = useMemo(() => (result?.key === key ? (value?.picks ?? []) : []).filter((p) => !onlyNew || p.fresh), [result?.key, key, value, onlyNew])
  const perPage = settings.perPage
  const pages = Math.max(1, Math.ceil(picks.length / perPage))
  const page = Math.min(selectedPage, pages)
  const pagePicks = useMemo(() => picks.slice((page - 1) * perPage, page * perPage), [picks, page, perPage])
  const items = useMemo(() => pagePicks.map((p) => p.work), [pagePicks])

  const label = (e: TasteCondition, short = false): string => tasteLabel(e, short, settings, names)
  // 카드 아래 "왜 추천"
  const notes = useMemo(
    () => tasteNotes(pagePicks, label, (e) => tasteBoostOf(e, settings)),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [pagePicks, settings.nameKorean, settings.genreKorean, names, settings.tasteBoosted, settings.tasteBoostFactors],
  )

  const open = (e: TasteEntry) => {
    if (e.kind === 'title') searchFor({ text: `"${e.name}"` })
    else searchFor({ terms: [{ kind: e.kind, id: e.id!, name: e.name }] })
  }
  const mute = (e: TasteEntry) => {
    const k = tasteKey(e)
    const before = { tasteMuted: settings.tasteMuted, tasteBoosted: settings.tasteBoosted, tasteBoostFactors: settings.tasteBoostFactors }
    // 빼기가 올리기보다 먼저다: 올린 것과 그 배율도 지운다 (되돌리기는 배율까지 되살린다)
    void updateSettings({ ...setTasteBoost(e, null, before), tasteMuted: [...before.tasteMuted.filter((x) => x !== k), k] })
    toast(`${label(e)}을(를) 취향에서 뺐습니다`, { label: '되돌리기', run: () => void updateSettings(before) })
  }
  const hide = (e: TasteEntry) => {
    const before = settings.tasteHidden
    const next = addTasteCondition(before, { kind: e.kind, id: e.id, name: e.name, ko: e.ko }, 100)
    void updateSettings({ tasteHidden: next })
    toast(`${label(e)} 조건의 작품을 숨겼습니다`, { label: '되돌리기', run: () => void updateSettings({ tasteHidden: before }) })
  }

  if (!ready) return <div className="empty">작품 데이터가 있어야 추천할 수 있습니다. 설정에서 작품 데이터를 받아 주세요.</div>
  if (!owned.size && ![...library.values()].some((e) => e.favorite) && !settings.torrentDir)
    return (
      <div className="empty">
        <p>내 영상에 작품이 없어 취향을 만들 수 없습니다.</p>
        <p className="muted small">"내 영상 › 폴더"에서 영상 폴더를 추가하면 가진 작품과 파일 이름의 평점(ㅁ)으로 취향을 만듭니다.</p>
      </div>
    )

  return (
    <>
      {value && fresh && (
        <p className="muted small picks-note">
          최근 발매·발매 예정 작품 {value.picks.length.toLocaleString()}편을 모두 내 취향(기록 {value.seeds.works.toLocaleString()}편, 평점 {value.seeds.rated.toLocaleString()}
          편)으로 채점했습니다. 처음 보는 배우의 작품도 장르·주제어·레이블·감독으로 점수를 받습니다.{' '}
          <button className="link" onClick={() => replace({ name: 'picks', tab: 'taste' })}>
            내 취향 보기
          </button>
        </p>
      )}
      {value && (
        <section className="taste-profile">
          <div className="taste-head">
            <b>내 취향</b>
            <span className="muted small">
              취향을 만든 작품 {value.seeds.works.toLocaleString()}편(평점 {value.seeds.rated.toLocaleString()}편 · 재생 {value.seeds.played.toLocaleString()}편
              {value.seeds.favorites ? ` · 즐겨찾기 ${value.seeds.favorites.toLocaleString()}편` : ''}
              {value.seeds.torrents ? ` · 토렌트 ${value.seeds.torrents.toLocaleString()}편은 약하게` : ''})으로 만들었습니다. 평점이 높을수록 크게 칩니다.
            </span>
            <div className="spacer" />
            {settings.tasteBoosted.length > 0 && (
              <button className="btn small ghost" onClick={() => void updateSettings({ tasteBoosted: [], tasteBoostFactors: {} })}>
                올린 것 {settings.tasteBoosted.length}개 초기화
              </button>
            )}
            {settings.tasteMuted.length > 0 && (
              <button className="btn small ghost" title={settings.tasteMuted.join(', ')} onClick={() => void updateSettings({ tasteMuted: [] })}>
                뺀 것 {settings.tasteMuted.length}개 되돌리기
              </button>
            )}
            <button className="btn small ghost" onClick={toggleProfile}>
              {profileOpen ? '접기' : '펼치기'}
            </button>
          </div>
          {profileOpen &&
            KINDS.map((kind) => {
              const list = value.profile.filter((e) => e.kind === kind)
              if (!list.length) return null
              return (
                <div className="taste-row" key={kind}>
                  <span className="taste-kind">{KIND_LABEL[kind]}</span>
                  <div className="taste-chips">
                    {list.map((e) => (
                      <span
                        key={tasteKey(e)}
                        className="taste-chip"
                        title={`내 작품 ${e.works.toLocaleString()}편${kind === 'genre' ? ' (전체 작품보다 이 장르가 많은 정도로 칩니다)' : ''}`}
                      >
                        <button className="taste-name" onClick={() => open(e)} title="이 조건으로 검색">
                          {label(e, true)}
                          <i className="taste-bar" style={{ width: `${Math.max(6, Math.round(e.weight * 100))}%` }} />
                        </button>
                        <button className="taste-mute" title="이것만 보기" onClick={() => setOpts((o) => ({ ...o, only: addTasteCondition(o.only ?? [], e) }))}>
                          만
                        </button>
                        {tasteBoostOf(e, settings) === null ? (
                          <button
                            className="taste-mute taste-boost"
                            title="올리기 (이 항목의 무게를 2배로. 켠 뒤 1.5~10배에서 고를 수 있습니다)"
                            aria-pressed={false}
                            onClick={() => void updateSettings(toggleTasteBoost(e, settings))}
                          >
                            ↑
                          </button>
                        ) : (
                          <BoostPick factor={tasteBoostOf(e, settings)!} onPick={(f) => void updateSettings(setTasteBoost(e, f, settings))} />
                        )}
                        <button className="taste-mute" title="취향에서 빼기 (점수에 쓰지 않으며, 작품은 계속 나올 수 있습니다)" onClick={() => mute(e)}>
                          <Icon name="close" size={12} />
                        </button>
                        <button className="taste-mute" title="이 조건 작품 숨기기 (취향 점수는 유지합니다)" onClick={() => hide(e)}>
                          숨김
                        </button>
                      </span>
                    ))}
                  </div>
                </div>
              )
            })}
        </section>
      )}

      <TasteConditions active={active} only={opts.only ?? []} onChange={(only) => setOpts((o) => ({ ...o, only }))} label={label} />
      {settings.tasteHidden.length > 0 && (
        <div className="taste-hidden taste-chips">
          <b className="small">이 조건 작품 숨김</b>
          {settings.tasteHidden.map((e) => (
            <span className="taste-chip" key={tasteKey(e)}>
              <span className="taste-name">
                {KIND_LABEL[e.kind]} {label(e, true)}
              </span>
              <button
                className="taste-mute"
                title={`${label(e)} 숨기기 해제`}
                onClick={() => void updateSettings({ tasteHidden: settings.tasteHidden.filter((x) => tasteKey(x) !== tasteKey(e)) })}
              >
                <Icon name="close" size={12} />
              </button>
            </span>
          ))}
        </div>
      )}

      <div className="filterbar">
        {settings.torrentDir && (
          <select
            aria-label="받은 토렌트 거르기"
            value={opts.downloaded ?? 'hide'}
            onChange={(e) => setOpts((o) => ({ ...o, downloaded: e.target.value as 'hide' | 'only' | 'all' }))}
          >
            <option value="hide">받은 것 숨김</option>
            <option value="only">받은 것만</option>
            <option value="all">받은 것 포함</option>
          </select>
        )}
        <div className="seg-group sub" aria-label="추천 보유 여부">
          {(
            [
              ['have', '가진 것만'],
              ['lack', '없는 것만'],
              ['all', '전체'],
            ] as const
          ).map(([owned, text]) => (
            <button key={owned} className={(opts.owned ?? 'lack') === owned ? 'on' : ''} onClick={() => setOpts((o) => ({ ...o, owned }))}>
              {text}
            </button>
          ))}
        </div>
        <div className="seg-group sub">
          {(fresh ? FRESH_PERIODS : PERIODS).map(([p, text]) => (
            <button key={p} className={opts.period === p ? 'on' : ''} onClick={() => setOpts((o) => ({ ...o, period: p }))}>
              {text}
            </button>
          ))}
        </div>
        <button className={`chip-toggle${opts.upcoming ? ' on' : ''}`} onClick={() => setOpts((o) => ({ ...o, upcoming: !o.upcoming }))}>
          발매 예정 포함
        </button>
        <select
          aria-label="신인·데뷔작"
          title="작품에 붙은 신인·데뷔 장르 표시로 거릅니다"
          value={opts.rookie ?? 'all'}
          onChange={(e) => {
            const rookie = e.target.value
            setOpts((o) => ({ ...o, rookie: rookie === 'only' || rookie === 'hide' ? rookie : undefined }))
          }}
        >
          <option value="all">신인·데뷔 전체</option>
          <option value="only">신인·데뷔만</option>
          <option value="hide">신인·데뷔 제외</option>
        </select>
        <button className={`chip-toggle${opts.vr !== false ? ' on' : ''}`} aria-pressed={opts.vr !== false} onClick={() => setOpts((o) => ({ ...o, vr: o.vr === false }))}>
          VR 포함
        </button>
        <button
          className={`chip-toggle${(opts.omnibus ?? !settings.hide.group) ? ' on' : ''}`}
          aria-pressed={opts.omnibus ?? !settings.hide.group}
          title="설정의 단체작·총집편 규칙(출연 수 포함)을 씁니다. 패키지·이미지 비디오는 설정대로 가립니다"
          onClick={() => setOpts((o) => ({ ...o, omnibus: !(o.omnibus ?? !settings.hide.group) }))}
        >
          단체작·총집편 포함
        </button>
        {(opts.rookie || opts.vr !== undefined || opts.omnibus !== undefined) && (
          <button className="btn small ghost" onClick={() => setOpts((o) => ({ ...o, rookie: undefined, vr: undefined, omnibus: undefined }))}>
            세부 필터 초기화
          </button>
        )}
        <button
          className={`chip-toggle${opts.showViewed ? ' on' : ''}`}
          title={tasteViewedHelp(opts.owned ?? 'lack')}
          onClick={() => setOpts((o) => ({ ...o, showViewed: !o.showViewed }))}
        >
          본 작품도
        </button>
        {fresh && (
          <button
            className={`chip-toggle${onlyNew ? ' on' : ''}`}
            disabled={!newCount && !onlyNew}
            title="마지막으로 새 작품을 본 뒤에 작품 데이터에 들어온 것만 (매주 화요일 데이터 갱신)"
            onClick={() => setOnlyNew((v) => !v)}
          >
            새로 들어온 것만 <em className="seg-count">{newCount.toLocaleString()}</em>
          </button>
        )}
        <div className="spacer" />
        <CopyCodesButton codes={items.map((i) => i.code)} />
        <button
          className="btn small"
          title="뷰어로 본 작품을 빼고 원래 취향 점수 순서로 다시 고릅니다"
          disabled={loading}
          onClick={() => {
            setOpts((o) => ({ ...o, shuffleSeed: undefined }))
            setRefresh((n) => n + 1)
          }}
        >
          <Icon name="refresh" size={14} /> 다시 고르기
        </button>
        <button
          className={`btn small${opts.shuffleSeed !== undefined ? ' on' : ''}`}
          title="취향 점수에 ±10% 흔들림을 주어 비슷한 점수의 작품을 섞습니다. 쪽을 넘겨도 순서는 유지됩니다"
          disabled={loading}
          aria-pressed={opts.shuffleSeed !== undefined}
          onClick={() => {
            const seed = crypto.getRandomValues(new Uint32Array(1))[0]
            setOpts((o) => ({ ...o, shuffleSeed: seed === o.shuffleSeed ? (seed + 1) >>> 0 : seed }))
          }}
        >
          랜덤으로 다시 고르기
        </button>
        <span className="muted small">
          {picks.length.toLocaleString()}편{loading && <span className="spinner" />}
        </span>
      </div>
      {opts.owned && opts.owned !== 'lack' && <p className="muted small picks-note">{tasteOwnedNote(opts.owned)}</p>}

      {loading && result?.key !== key ? (
        <div className="empty">
          <span className="spinner" /> 취향을 만드는 중…
        </div>
      ) : !picks.length ? (
        <div className="empty">{value ? (fresh ? '이 기간에 새 작품이 없습니다. 기간을 넓혀 보세요.' : '조건에 맞는 추천이 없습니다. 기간을 넓혀 보세요.') : ''}</div>
      ) : (
        <>
          <CoverGrid
            items={items}
            notes={notes}
            active={active}
            className="picks-grid"
            paging={
              pages > 1
                ? { key: `${key}:${onlyNew}`, page, pages, load: (p) => Promise.resolve(picks.slice((p - 1) * perPage, p * perPage).map((x) => x.work)), onClose: setPage }
                : undefined
            }
          />
          <Pagination page={page} pages={pages} onPage={setPage} />
        </>
      )}
    </>
  )
}

// ---------- 다시 볼 것 ----------

function RewatchTab({ active }: { active: boolean }) {
  const { settings } = useApp()
  const { owned, played, playAll, isOnline } = useVideos()
  const scope = useTabScope()
  const [sort, setSort] = useTabValue<RewatchSort>(scope, 'sort', 'today', (v, fallback) => restoredChoice(v, ['today', 'rating', 'stale'], fallback))
  const [minRate, setMinRate] = useTabValue(scope, 'minRate', 1, (v, fallback) => (typeof v === 'number' && [1, 2, 3, 4].includes(v) ? v : fallback))
  // "다른 것 보기"를 누를 때마다 오늘의 순서를 바꾼다
  const [shuffle, setShuffle] = useTabValue(scope, 'shuffle', 0)
  const [selectedPage, setPage] = usePage(`${minRate}:${sort}:${shuffle}`)
  // 지금 시각과 오늘 (처음 그릴 때 정하고 "다른 것 보기"를 누르면 새로 잰다)
  const [clock, setClock] = useTabValue(
    scope,
    'clock',
    () => ({ now: Date.now(), day: dayNumber() }),
    (v, fallback) => {
      if (!v || typeof v !== 'object') return fallback
      const r = v as Record<string, unknown>
      return typeof r.now === 'number' && typeof r.day === 'number' ? { now: r.now, day: r.day } : fallback
    },
  )
  const { now, day } = clock

  const rows = useMemo(() => rewatchRows(owned, played, { minRate, sort, shuffle, now, day }), [owned, played, minRate, sort, now, day, shuffle])

  const perPage = settings.perPage
  const pages = Math.max(1, Math.ceil(rows.length / perPage))
  const page = Math.min(selectedPage, pages)
  const pageRows = useMemo(() => rows.slice((page - 1) * perPage, page * perPage), [rows, page, perPage])
  const pageCodes = useMemo(() => pageRows.map((r) => r.code), [pageRows])
  const { map: summaries, loading } = useOwnedSummaries(pageCodes, active)
  const items = useMemo(() => pageCodes.map((c) => summaries.get(c) ?? emptySummary(c)), [pageCodes, summaries])
  const paging = useMemo(
    () =>
      codePaging(
        rows.map((r) => r.code),
        perPage,
        page,
        (codes) => window.api.byCodes(codes),
        setPage,
      ),
    [rows, perPage, page, setPage],
  )
  // 평점은 카드 위 ■로 보이므로, 재생 기록이 있을 때만 적는다. "n분 전"은 1분마다 바뀌는 시각 기준 (clock은 순서·거르기용이라 쓰지 않는다)
  const textNow = useMinuteNow(active)
  const notes = useMemo(() => rewatchNotes(pageRows, textNow), [pageRows, textNow])
  const neverPlayed = useMemo(() => neverPlayedCount(rows), [rows])

  return (
    <>
      <p className="muted small picks-note">
        평점(파일 이름의 ㅁ)이 있거나 두 번 이상 재생한 작품 중 오래 안 본 것을 고릅니다. PotPlayer에서 바로 연 것은 PotPlayer의 재생 위치 기억 목록을 읽어 알아냅니다 (날짜는 앱이
        알아챈 때)
        {rows.length > 0 && ` (재생 기록 없는 작품 ${neverPlayed.toLocaleString()}편)`}.
      </p>
      <div className="filterbar">
        <div className="seg-group sub">
          {(
            [
              ['today', '오늘의 추천'],
              ['rating', '평점순'],
              ['stale', '오래 안 본 순'],
            ] as [RewatchSort, string][]
          ).map(([s, text]) => (
            <button key={s} className={sort === s ? 'on' : ''} onClick={() => setSort(s)}>
              {text}
            </button>
          ))}
        </div>
        <select value={minRate} onChange={(e) => setMinRate(Number(e.target.value))} title="내 평점: 파일 이름 앞이나 끝의 ㅁ 개수">
          <option value={1}>평점 전체</option>
          <option value={2}>■■ 이상</option>
          <option value={3}>■■■ 이상</option>
          <option value={4}>■■■■</option>
        </select>
        <button
          className="btn small"
          title="오늘의 추천 순서를 바꿉니다 (평점이 높은 것이 앞에 오는 것은 같습니다)"
          onClick={() => {
            setShuffle((n) => n + 1)
            setClock({ now: Date.now(), day: dayNumber() })
          }}
        >
          <Icon name="refresh" size={14} /> 다른 것 보기
        </button>
        <div className="spacer" />
        <CopyCodesButton codes={pageCodes} />
        <button
          className="btn small"
          disabled={!pageCodes.length}
          title="이 쪽의 작품을 이 순서대로 재생목록으로 만들어 기본 플레이어로 엽니다 (연결된 드라이브의 파일만)"
          onClick={() => void playAll(playlistIds(pageCodes, owned, isOnline), '다시 볼 것')}
        >
          <Icon name="play" size={14} /> 이 쪽 이어서 재생
        </button>
        <span className="muted small">
          {rows.length.toLocaleString()}편{loading && <span className="spinner" />}
        </span>
      </div>
      {!rows.length ? (
        <div className="empty">
          <p>다시 볼 작품이 없습니다.</p>
          <p className="muted small">내 영상의 카드나 뷰어에서 평점(■)을 매기면 여기에 나옵니다.</p>
        </div>
      ) : (
        <>
          <CoverGrid items={items} notes={notes} active={active} className="picks-grid" paging={paging} />
          <Pagination page={page} pages={pages} onPage={setPage} />
        </>
      )}
    </>
  )
}

/** 올린 항목의 배율 고르기 (1.5~10배, "끄기"는 원래 무게로). 고른 배율 하나만 저장하며 쌓지 않는다 */
function BoostPick({ factor, onPick }: { factor: number; onPick(factor: number | null): void }) {
  const steps: number[] = TASTE_BOOST_STEPS.includes(factor as (typeof TASTE_BOOST_STEPS)[number]) ? [...TASTE_BOOST_STEPS] : [...TASTE_BOOST_STEPS, factor].sort((a, b) => a - b)
  return (
    <select
      className="taste-mute taste-boost on"
      value={String(factor)}
      aria-label="올리기 배율"
      title={`올림 ${boostText(factor)}: 이 항목의 친밀도에 곱합니다 (최대 ${boostText(TASTE_BOOST_MAX)}, 장르·주제어는 합계 상한을 그대로 지킵니다). "끄기"는 원래 무게로`}
      onChange={(ev) => onPick(ev.target.value === 'off' ? null : Number(ev.target.value))}
    >
      {steps.map((f) => (
        <option key={f} value={String(f)}>
          {boostText(f)}
        </option>
      ))}
      <option value="off">끄기</option>
    </select>
  )
}
