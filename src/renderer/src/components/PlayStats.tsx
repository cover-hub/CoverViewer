// 내 영상 → 통계의 "재생": 이 앱에서 재생한 기록과 PotPlayer에서 바로 연 기록(main이 합쳐 보낸다)으로 얼마나 봤는지 보여 준다.
// 횟수는 played.json, 날짜는 재생 로그(plays.jsonl)에서 main이 모아 보낸다 (playStats). 제목·배우는 작품 요약에서 붙인다.
// 로그를 남기기 전의 재생은 횟수만 있어 "기록 이전"으로 따로 적고, 이어서 재생(재생목록)은 작품 재생으로 세지 않는다.
import { useEffect, useMemo, useState } from 'react'
import { playKey, type PlayStats as Stats, type VideoFile } from '@shared/videoTypes'
import { useMinuteNow } from '../clock'
import { actressBars, actressPlays, coverageSub, coverageTitle, describePlayItems, playCharts, playCoverage, topBars, type PlayItem } from '../playStatsView'
import { useRouter } from '../router'
import { useApp, useKoTitles, useViewerActions } from '../store'
import { personLabel, relativeTime, titleOf } from '../util'
import { useOwnedSummaries, useVideos } from '../videos'
import { InterestShift } from './InterestShift'
import { playTime } from './PlayHistory'
import { BarList, Columns, compact, Tile, type Bar } from './statCharts'

const api = window.api.videos

const day = (ms: number) => new Date(ms).toLocaleDateString('ko-KR')

export function PlayStats({ active }: { active: boolean }) {
  const { settings, names } = useApp()
  const { openViewer } = useViewerActions()
  const koTitles = useKoTitles()
  const { push, searchFor } = useRouter()
  const { listing, owned, played } = useVideos()
  const [stats, setStats] = useState<Stats | null>(null)

  // 통계 탭을 열 때와 재생 기록이 바뀔 때(새로 재생) 다시 받는다
  useEffect(() => {
    if (!active) return
    let alive = true
    api.playStats().then(
      (s) => alive && setStats(s),
      () => {},
    )
    return () => {
      alive = false
    }
  }, [active, played])

  // 재생한 품번 모두 (많이 본 배우는 재생 횟수를 그 작품 배우에게 더한다)
  const codes = useMemo(() => {
    const s = new Set<string>()
    for (const k of played.keys()) if (!k.startsWith('file:')) s.add(k)
    for (const i of [...(stats?.top ?? []), ...(stats?.recent ?? [])]) if (i.code) s.add(i.code)
    return [...s].sort()
  }, [played, stats])
  const { map: summaries } = useOwnedSummaries(codes, active)

  /** 품번 없는 파일 (열쇠 → 파일): 누르면 그 폴더를 연다 */
  const fileByKey = useMemo(() => {
    const m = new Map<string, VideoFile>()
    for (const f of listing?.files ?? []) {
      const k = playKey(f)
      if (k.startsWith('file:')) m.set(k, f)
    }
    return m
  }, [listing])

  const coverage = useMemo(() => playCoverage(owned, played), [owned, played])

  /** 목록의 항목 이름·누르면 할 일. 품번이 있으면 같은 목록 순서로 뷰어를 연다 (←/→로 다음 작품) */
  const describe = useMemo(
    () => (list: PlayItem[]) =>
      describePlayItems(list, summaries, fileByKey, {
        titleOf: (s) => titleOf(s, settings, koTitles),
        openViewer,
        openFolder: (folder) => push({ name: 'videos', tab: 'browse', folder }),
      }),
    [summaries, settings, koTitles, fileByKey, openViewer, push],
  )

  // "n분 전"은 1분마다 바뀌는 시각 기준이다 (이 탭이 보이는 동안만 깨어난다). 항목 이름·누르면 할 일은 시각과 무관해 따로 둔다
  const now = useMinuteNow(active)
  const topItems = useMemo(() => (stats ? describe(stats.top) : []), [stats, describe])
  const top = useMemo((): Bar[] => (stats ? topBars(stats.top, topItems, now) : []), [stats, topItems, now])

  const actresses = useMemo(
    (): Bar[] =>
      actressBars(
        actressPlays(played, summaries),
        (a) => personLabel('actress', a, settings, names, true),
        (id, label) => searchFor({ terms: [{ kind: 'actress', id, name: label }] }),
      ),
    [played, summaries, settings, names, searchFor],
  )

  const charts = useMemo(() => (stats ? playCharts(stats) : null), [stats])

  const recent = useMemo(() => (stats ? describe(stats.recent) : []), [stats, describe])

  if (!stats) return null

  const nothing = !stats.total && !stats.playlists.count

  return (
    <section className="play-stats">
      <h2 className="ps-head">
        재생
        <span className="muted small">이 앱에서 연 것과 PotPlayer에서 바로 연 것(앱이 알아챈 때)을 셉니다{stats.since ? ` · 날짜 기록 ${day(stats.since)}부터` : ''}</span>
      </h2>

      {nothing ? (
        <p className="stat-card muted small">아직 재생한 영상이 없습니다. 카드의 ▶나 뷰어의 재생으로 열거나 PotPlayer에서 열면 여기에 남습니다.</p>
      ) : (
        <>
          <div className="stat-tiles">
            <Tile
              label="재생"
              value={`${compact(stats.total)}번`}
              sub={stats.beforeLog ? `기록 이전 ${stats.beforeLog.toLocaleString()}번 포함` : undefined}
              title={stats.beforeLog ? `재생 날짜를 남기기 전의 재생 ${stats.beforeLog.toLocaleString()}번은 횟수만 있습니다` : undefined}
            />
            <Tile label="최근 7일" value={`${stats.last7.toLocaleString()}번`} sub={`최근 30일 ${stats.last30.toLocaleString()}번`} />
            <Tile label="본 작품 / 가진 작품" value={`${compact(coverage.seen)} / ${compact(coverage.works)}`} sub={coverageSub(coverage)} title={coverageTitle(coverage)} />
            <Tile
              label="이어서 재생"
              value={`${stats.playlists.count.toLocaleString()}번`}
              sub={`재생목록 영상 ${stats.playlists.items.toLocaleString()}개`}
              title="재생목록은 플레이어에서 어디까지 봤는지 알 수 없어 재생 횟수에 넣지 않습니다"
            />
          </div>

          <div className="stat-grid">
            <section className="stat-card wide">
              <h3>주별 재생 (최근 {stats.weeks.length}주)</h3>
              {stats.logged ? (
                <Columns items={charts!.weeks} />
              ) : (
                <p className="muted small">날짜가 남은 재생이 아직 없습니다. 이제부터 재생할 때마다 날짜가 남습니다 (그 전 재생은 횟수만 있습니다).</p>
              )}
            </section>

            <InterestShift active={active} played={played} owned={owned} />

            <section className="stat-card">
              <h3>많이 본 작품</h3>
              <BarList items={top} reserve={56} className="ps-titles" />
            </section>

            <section className="stat-card">
              <h3>많이 본 배우</h3>
              <BarList items={actresses} reserve={96} empty={codes.length ? '작품 정보를 불러오는 중…' : '품번 있는 작품을 재생하면 보입니다'} />
            </section>

            {stats.logged > 0 && (
              <>
                <section className="stat-card">
                  <h3>요일</h3>
                  <Columns items={charts!.weekdays} />
                </section>
                <section className="stat-card">
                  <h3>시간대</h3>
                  <Columns items={charts!.hours} />
                </section>
              </>
            )}

            <section className="stat-card">
              <h3>최근 재생</h3>
              {stats.recent.length ? (
                <ul className="ps-list">
                  {stats.recent.map((r, i) => (
                    <li
                      key={`${r.at}:${i}`}
                      className={recent[i].open ? 'click' : ''}
                      onClick={recent[i].open}
                      title={[recent[i].label, playTime(r.at), recent[i].hint].filter(Boolean).join('\n')}
                    >
                      <span className="ps-when">{relativeTime(r.at, now)}</span>
                      <span className={r.code ? 'ps-code' : 'ps-code ps-file'}>{r.code ?? '파일'}</span>
                      <span className="ps-name">{r.code ? (recent[i].title ?? '') : r.name}</span>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="muted small">날짜가 남은 재생이 아직 없습니다.</p>
              )}
            </section>

            <section className="stat-card">
              <h3>이어서 재생</h3>
              <p className="muted small ps-note">재생목록은 플레이어에서 어디까지 봤는지 알 수 없어 작품 재생 횟수에 넣지 않고 여기에만 셉니다.</p>
              {stats.playlists.recent.length ? (
                <ul className="ps-list">
                  {stats.playlists.recent.map((p, i) => (
                    <li key={`${p.at}:${i}`} title={`${p.name}\n${playTime(p.at)} · 영상 ${p.count.toLocaleString()}개`}>
                      <span className="ps-when">{relativeTime(p.at, now)}</span>
                      <span className="ps-name">{p.name}</span>
                      <span className="ps-count">{p.count.toLocaleString()}개</span>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="muted small">아직 연 재생목록이 없습니다.</p>
              )}
              {stats.playlists.count > 0 && <p className="muted small">최근 30일 {stats.playlists.last30.toLocaleString()}번</p>}
            </section>
          </div>
        </>
      )}
    </section>
  )
}
