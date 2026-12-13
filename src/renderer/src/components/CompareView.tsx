// 보관함 › 비교함: 담은 2~4편을 나란한 열로 보이고 서로 다른 칸을 강조한다. 읽기만 한다:
// 열마다 상세 열기(뷰어)·재생(기존 재생 길)·비교함에서 빼기만 있고, 옮기기·이름 바꾸기·휴지통 같은 파일 작업은 두지 않는다.
import { useEffect, useMemo, useState } from 'react'
import { coverSrc } from '@shared/constants'
import { genreKo } from '@shared/genreKo'
import { seriesKey } from '@shared/titleKo'
import type { WorkDetail, WorkSummary } from '@shared/types'
import { useCompareActions, useCompareCodes, useInCompare } from '../compare'
import { compareRows, MAX_COMPARE, MIN_COMPARE, type CompareNames, type CompareWork } from '../compareView'
import { loadDetail, useApp, useKoTitles, useViewerActions } from '../store'
import { errMsg, personLabel, titleOf } from '../util'
import { emptySummary, playbackInfo, useVideos, workPlayback } from '../videos'
import { Icon } from './Icon'

export function CompareView({ active }: { active: boolean }) {
  const codes = useCompareCodes()
  const { remove, clear } = useCompareActions()
  const { settings, names, catalog, toast } = useApp()
  const koTitles = useKoTitles()
  const { openViewer } = useViewerActions()
  const { owned, played, isOnline, playWork } = useVideos()
  const [summaries, setSummaries] = useState<Map<string, WorkSummary>>(new Map())
  const [details, setDetails] = useState<Map<number, WorkDetail | null>>(new Map())
  const key = codes.join(',')

  // 작품 요약 → 상세 (상세는 뷰어와 같은 캐시를 쓴다)
  useEffect(() => {
    if (!active || !codes.length) return
    let alive = true
    window.api
      .byCodes(codes)
      .then(async (list) => {
        if (!alive) return
        setSummaries(new Map(list.map((s) => [s.code, s])))
        const loaded = await Promise.all(list.filter((s) => s.id !== null).map(async (s) => [s.id!, await loadDetail(s.id!).catch(() => null)] as const))
        if (alive) setDetails(new Map(loaded))
      })
      .catch((e) => toast(errMsg(e)))
    return () => {
      alive = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, active, catalog?.importedAt])

  const items = useMemo(() => codes.map((c) => summaries.get(c) ?? emptySummary(c)), [codes, summaries])

  // 제목을 한국어로 볼 때: 보이는 몇 편만 번역을 요청한다 (화면에 보이는 것만 번역)
  const wantKo = settings.titleLang === 'ko' && settings.translateEnabled && active
  useEffect(() => {
    if (!wantKo) return
    const ask = items.filter((i) => i.id !== null && i.titleJa && !i.titleKo && !koTitles.has(i.code)).map((i) => i.code)
    if (ask.length) window.api.titles.request(ask, 'visible').catch(() => {})
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wantKo, items])

  const nameOf = useMemo<CompareNames>(
    () => ({
      actress: (n) => personLabel('actress', n, settings, names, true),
      director: (n) => personLabel('director', n, settings, names, true),
      genre: (n) => (settings.genreKorean ? (genreKo(n.name) ?? n.name) : n.name),
      series: (n) => (settings.titleLang === 'ko' ? (koTitles.get(seriesKey(n.id)) ?? n.ko ?? n.name) : n.name),
    }),
    [settings, names, koTitles],
  )

  const works = useMemo<CompareWork[]>(
    () =>
      items.map((s) => ({
        code: s.code,
        summary: summaries.get(s.code) ?? null,
        detail: s.id !== null ? (details.get(s.id) ?? null) : null,
        owned: owned.get(s.code),
        played: played.get(s.code),
      })),
    [items, summaries, details, owned, played],
  )
  const rows = useMemo(() => compareRows(works, nameOf), [works, nameOf])

  if (!codes.length)
    return (
      <div className="empty">
        <p>비교함이 비어 있습니다.</p>
        <p className="muted small">
          표지 카드에 마우스를 올리면 보이는 <Icon name="compare" size={13} /> 단추나 뷰어 아래의 "비교"로 {MAX_COMPARE}편까지 담고, 여기서 나란히 견줍니다.
        </p>
      </div>
    )

  const diffCount = rows.filter((r) => r.differs).length
  return (
    <div className="compare">
      <div className="filterbar">
        <span className="muted small">
          {codes.length}편 / {MAX_COMPARE}편{codes.length < MIN_COMPARE ? ' · 한 편 더 담으면 견줄 수 있습니다' : ` · 서로 다른 줄 ${diffCount}개를 강조했습니다`}
        </span>
        <div className="spacer" />
        <button className="btn small" onClick={clear} title="비교함만 비웁니다 (작품·파일은 그대로)">
          <Icon name="close" size={14} /> 비교함 비우기
        </button>
      </div>
      <div className="compare-scroll">
        <table className="compare-table" style={{ ['--cols' as string]: codes.length }}>
          <thead>
            <tr>
              <th className="compare-label" />
              {items.map((s, i) => {
                const mine = owned.get(s.code)
                const playback = playbackInfo(workPlayback(mine, isOnline))
                const title = titleOf(s, settings, koTitles)
                return (
                  <th key={s.code} className="compare-head">
                    <button className="compare-cover" title="상세 정보 열기" onClick={() => openViewer(items, i)}>
                      <img src={coverSrc(s, 0, catalog?.importedAt ?? 0)} alt="" loading="lazy" draggable={false} className={`mode-${settings.coverMode}`} />
                    </button>
                    <strong className="compare-code">{s.code}</strong>
                    <span className="compare-title" title={title ?? ''}>
                      {title ?? (s.id === null ? '작품 데이터에 없는 품번' : '')}
                    </span>
                    <div className="compare-actions">
                      <button className="btn small" onClick={() => openViewer(items, i)}>
                        <Icon name="info" size={14} /> 상세
                      </button>
                      {mine?.online && (
                        <button className="btn small" title={playback.title} onClick={() => void playWork(s.code)}>
                          <Icon name="play" size={14} fill /> 재생
                        </button>
                      )}
                      <button className="icon-btn tiny" title="비교함에서 빼기 (작품·파일은 그대로)" aria-label={`${s.code} 비교함에서 빼기`} onClick={() => remove(s.code)}>
                        <Icon name="close" size={14} />
                      </button>
                    </div>
                  </th>
                )
              })}
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.key} className={r.differs ? 'differs' : undefined}>
                <th className="compare-label" title={r.differs ? '칸마다 값이 다릅니다' : '모두 같습니다'}>
                  {r.label}
                  {r.differs && <em className="compare-diff-mark">다름</em>}
                </th>
                {r.cells.map((c, i) => (
                  <td key={codes[i]} className={r.differs ? 'diff' : undefined}>
                    {c.items?.length ? (
                      <span className="compare-items">
                        {c.items.map((x) => (
                          <span key={x.key} className={`compare-item${x.common ? ' common' : ''}`} title={x.common ? '모든 작품에 있음' : '이 작품에만(또는 일부에만) 있음'}>
                            {x.text}
                          </span>
                        ))}
                      </span>
                    ) : (
                      c.text
                    )}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  )
}

/** 비교함에 담긴 것이 있으면 어디서나 보이는 작은 표시 (비교함 화면·뷰어에서는 숨긴다) */
export function CompareTray({ hidden, onOpen }: { hidden: boolean; onOpen(): void }) {
  const codes = useCompareCodes()
  const { clear } = useCompareActions()
  if (hidden || !codes.length) return null
  return (
    <div className="compare-tray">
      <Icon name="compare" size={16} />
      <span title={codes.join(', ')}>
        비교함 {codes.length}/{MAX_COMPARE}
      </span>
      <button
        className="btn small primary"
        onClick={onOpen}
        disabled={codes.length < MIN_COMPARE}
        title={codes.length < MIN_COMPARE ? '두 편 이상 담으면 견줄 수 있습니다' : '나란히 견주기'}
      >
        비교하기
      </button>
      <button className="icon-btn tiny" title="비교함 비우기" aria-label="비교함 비우기" onClick={clear}>
        <Icon name="close" size={14} />
      </button>
    </div>
  )
}

/** 카드·뷰어의 "비교에 담기" 단추 */
export function CompareToggle({ code, label, className }: { code: string; label?: boolean; className?: string }) {
  const { toggle } = useCompareActions()
  const on = useInCompare(code)
  return (
    <button
      className={`${className ?? (label ? 'btn small' : 'icon-btn')}${on ? ' on' : ''}`}
      title={on ? '비교함에서 빼기' : `비교에 담기 (${MAX_COMPARE}편까지)`}
      aria-pressed={on}
      onClick={(e) => {
        e.stopPropagation()
        toggle(code)
      }}
    >
      <Icon name="compare" size={label ? 15 : 17} />
      {label && ' 비교'}
    </button>
  )
}
