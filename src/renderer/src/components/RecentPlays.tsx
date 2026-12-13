// 내 영상의 최근 재생: 앱·PotPlayer 기록을 최신순으로, 날짜 모르는 기록은 끝에 보여 준다.
import { useEffect, useMemo, useState } from 'react'
import type { RecentPlay } from '@shared/videoTypes'
import { recentPlayCount, recentPlayNote, recentPlayWorks, recentPlaysView, type PlaySource } from '../recentPlaysView'
import { useApp, useKoTitles, useViewerActions } from '../store'
import { useTabPage, useTabScope, useTabValue } from '../tabState'
import { restoredChoice } from '../tabStateView'
import { errMsg } from '../util'
import { toViewerPaging } from '../viewerPaging'
import { isPortrait, tileTitle } from '../nocodeView'
import { playbackInfo, emptySummary, useNameHints, useOwnedSummaries, useVideos } from '../videos'
import { CoverCard } from './CoverCard'
import { Icon } from './Icon'
import { Pagination } from './Pagination'

const EMPTY_ROWS: RecentPlay[] = []

export function RecentPlays({ active }: { active: boolean }) {
  const scope = useTabScope()
  const { settings } = useApp()
  const { openViewer } = useViewerActions()
  const koTitles = useKoTitles()
  const { played, roots, listing, isOnline, play, reveal, thumbSrc } = useVideos()
  const nameHints = useNameHints()
  const [reload, setReload] = useState(0)
  const request = useMemo(() => ({ active, played, reload }), [active, played, reload])
  const [result, setResult] = useState<{ rows: RecentPlay[]; request: typeof request; error: string } | null>(null)
  const [filter, setFilter] = useTabValue(scope, 'filter', '')
  const [source, setSource] = useTabValue<PlaySource>(scope, 'source', 'all', (v, f) => restoredChoice(v, ['all', 'app', 'potplayer'], f))
  const [page, setPage] = useTabPage(scope, JSON.stringify([filter, source]))
  const rows = result?.rows ?? EMPTY_ROWS
  const loading = !result || result.request !== request
  const error = loading ? '' : result.error

  useEffect(() => {
    if (!request.active) return
    let alive = true
    window.api.videos.recentPlays().then(
      (r) => {
        if (alive) setResult({ rows: r, request, error: '' })
      },
      (e) => {
        if (alive) setResult((prev) => ({ rows: prev?.rows ?? EMPTY_ROWS, request, error: errMsg(e) }))
      },
    )
    return () => {
      alive = false
    }
  }, [request])

  const files = useMemo(() => new Map(listing?.files.map((f) => [f.id, f]) ?? []), [listing])
  const codes = useMemo(() => [...new Set(rows.flatMap((r) => (r.code ? [r.code] : [])))], [rows])
  const { map: summaries } = useOwnedSummaries(codes, active)
  const filtered = useMemo(() => recentPlaysView(rows, filter, source, summaries, koTitles), [rows, filter, source, summaries, koTitles])
  const pages = Math.max(1, Math.ceil(filtered.length / settings.perPage))
  const currentPage = Math.min(page, pages)
  const pageRows = filtered.slice((currentPage - 1) * settings.perPage, currentPage * settings.perPage)
  const works = recentPlayWorks(pageRows, summaries)

  return (
    <section className="recent-plays">
      <div className="filterbar">
        <div className="searchbox small">
          <Icon name="search" size={16} />
          <input
            value={filter}
            onChange={(e) => {
              setFilter(e.target.value)
              setPage(1)
            }}
            placeholder="품번·제목·파일 이름"
            aria-label="최근 재생 찾기"
          />
        </div>
        <div className="seg-group sub">
          {(
            [
              ['all', '전체'],
              ['app', '앱'],
              ['potplayer', 'PotPlayer'],
            ] as const
          ).map(([s, label]) => (
            <button
              key={s}
              className={source === s ? 'on' : ''}
              onClick={() => {
                setSource(s)
                setPage(1)
              }}
            >
              {label}
            </button>
          ))}
        </div>
        <span className="muted small">
          재생 {recentPlayCount(filtered).toLocaleString()}번 · 기록 {filtered.length.toLocaleString()}개 {loading && <span className="spinner" />}
        </span>
        <div className="spacer" />
        <button className="btn small" disabled={loading} onClick={() => setReload((n) => n + 1)}>
          <Icon name="refresh" size={14} /> 새로 고침
        </button>
      </div>
      <p className="muted small recent-plays-note">
        PotPlayer 날짜·시각은 앱이 알아챈 때입니다. 날짜 모르는 기록은 작품·출처별로 끝에 모았습니다. 재생목록은 실제 본 파일을 몰라 제외합니다.
      </p>
      {error && <p role="alert">재생 기록을 읽지 못했습니다: {error}</p>}
      {!error && !loading && !filtered.length && <div className="empty small-empty">{rows.length ? '찾는 재생 기록이 없습니다.' : '아직 재생 기록이 없습니다.'}</div>}
      {filtered.length > 0 && (
        <div className={`grid size-${settings.cardSize} mode-${settings.coverMode} recent-plays-grid`}>
          {pageRows.map((r, i) => {
            const file = r.fileId ? files.get(r.fileId) : undefined
            const available = !!file && isOnline(file)
            return (
              <div className="recent-play-entry" key={`${currentPage}:${i}`}>
                {r.code ? (
                  <CoverCard
                    item={summaries.get(r.code) ?? emptySummary(r.code)}
                    note={recentPlayNote(r)}
                    playRecord={r}
                    onOpen={() =>
                      openViewer(
                        works,
                        works.findIndex((w) => w.code === r.code),
                        false,
                        toViewerPaging(
                          {
                            key: JSON.stringify(['recent', settings.perPage, filtered]),
                            page: currentPage,
                            pages,
                            load: async (p) => recentPlayWorks(filtered.slice((p - 1) * settings.perPage, p * settings.perPage), summaries),
                            onClose: setPage,
                          },
                          works,
                        ),
                      )
                    }
                  />
                ) : (
                  <article className="card recent-play-nocode">
                    <div className={`card-cover mode-${settings.coverMode}`}>
                      {/* 기록의 파일이 지금 목록에 있으면 그 장면 썸네일 (같은 파일 번호로 찾은 것만) */}
                      {file && thumbSrc(file) ? (
                        <img className={`recent-play-thumb${isPortrait(file) ? ' portrait' : ''}`} src={thumbSrc(file)!} alt="" loading="lazy" />
                      ) : (
                        <div className="noimg">
                          <Icon name="film" size={32} />
                          <span>품번 없음</span>
                        </div>
                      )}
                    </div>
                    <div className="card-info">
                      <div className="card-code">
                        <strong>{file ? tileTitle(file, nameHints).title : '품번 없음'}</strong>
                      </div>
                      <div className="card-note">{recentPlayNote(r)}</div>
                    </div>
                  </article>
                )}
                <div className="recent-play-file small">
                  <div className="recent-plays-name" title={r.name ?? undefined}>
                    {r.name ?? <span className="muted">파일 기록 없음</span>}
                  </div>
                  {r.root && <div className="muted recent-plays-name">{roots.get(r.root)?.label ?? '등록에서 빠진 영상 폴더'}</div>}
                  <div className="recent-play-actions">
                    <button className="btn small" disabled={!available} title={file ? playbackInfo([file], true).title : undefined} onClick={() => file && void play(file, r)}>
                      그 파일 재생
                    </button>
                    <button className="btn small" disabled={!available} onClick={() => file && void reveal(file, r)}>
                      폴더에서 보기
                    </button>
                  </div>
                  {!available && <div className="muted small">기록 당시 파일 연결을 확인할 수 없습니다</div>}
                </div>
              </div>
            )
          })}
        </div>
      )}
      <Pagination page={currentPage} pages={pages} onPage={setPage} />
    </section>
  )
}
