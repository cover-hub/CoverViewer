// 내 영상 통계: 숫자 요약, 폴더별 용량, 해상도, 발매 연도, 많이 가진 배우, 월별로 받은 영상.
// 모두 한 가지 값이라 막대 하나 색으로 그리고, 값은 막대 끝에 글자로 적는다 (마우스를 올리면 자세히).
import { useMemo } from 'react'
import { fileRating, ratingText } from '@shared/rating'
import { isNonDmmCode } from '@shared/videoNames'
import { useRouter } from '../router'
import { spaceLine } from '../spaceView'
import { useApp } from '../store'
import { useDriveSpace } from '../useDriveSpace'
import { formatBytes, personLabel } from '../util'
import { bestFile, dirOf, folderKey, isCardWork, RES_ORDER, resLabel, useOwnedSummaries, useVideos, workRating } from '../videos'
import { useMonthStart } from '../useMonthStart'
import { monthBars } from '../videoStatsView'
import { EMPTY_VIDEO_FILES } from '../videoListing'
import { PlayStats } from './PlayStats'
import { BarList, Columns, compact, Tile, type Bar } from './statCharts'

export function VideoStats({ active }: { active: boolean }) {
  const { settings, names } = useApp()
  const { push, searchFor } = useRouter()
  const { listing, owned, roots, reviewCount, dups } = useVideos()
  const files = listing?.files ?? EMPTY_VIDEO_FILES
  const space = useDriveSpace()

  const workCodes = useMemo(() => [...owned.entries()].filter(([c, o]) => isCardWork(c, o)).map(([c]) => c), [owned])
  const { map: summaries } = useOwnedSummaries(workCodes, active)

  const totals = useMemo(() => {
    const bytes = files.reduce((a, f) => a + f.size, 0)
    // "품번 없음" 탭과 같은 기준 (FC2·무수정처럼 표지가 없는 데이터 밖 품번 포함)
    const noCode = files.filter((f) => (f.kind === 'none' && !f.review) || (f.kind === 'outside' && isNonDmmCode(f.code))).length
    let spare = 0
    let spareFiles = 0
    for (const g of dups) {
      const keep = bestFile(g.files)
      for (const f of g.files) {
        if (f === keep) continue
        spare += f.size
        spareFiles++
      }
    }
    const hours = files.reduce((a, f) => a + (f.duration ?? 0), 0) / 3600
    const probed = files.filter((f) => f.duration).length
    return { bytes, noCode, spare, spareFiles, hours, probed }
  }, [files, dups])

  /** 영상 폴더 › 맨 위 폴더별 용량 */
  const folders = useMemo(() => {
    const m = new Map<string, { root: string; rel: string; bytes: number; count: number }>()
    for (const f of files) {
      const top = dirOf(f).split('\\')[0] ?? ''
      const key = folderKey(f.root, top)
      const e = m.get(key) ?? { root: f.root, rel: top, bytes: 0, count: 0 }
      e.bytes += f.size
      e.count++
      m.set(key, e)
    }
    return [...m.entries()]
      .sort((a, b) => b[1].bytes - a[1].bytes)
      .slice(0, 14)
      .map(([key, e]): Bar => {
        const label = `${roots.get(e.root)?.label ?? '?'} › ${e.rel || '(맨 위)'}`
        return {
          key,
          label,
          value: e.bytes,
          text: `${formatBytes(e.bytes)} · ${e.count.toLocaleString()}개`,
          onClick: () => push({ name: 'videos', tab: 'browse', folder: key }),
          title: `${label}\n${formatBytes(e.bytes)} · 영상 ${e.count.toLocaleString()}개\n눌러서 폴더별 보기`,
        }
      })
  }, [files, roots, push])

  /** 연결된 영상 폴더의 드라이브 남은 공간 */
  const drives = useMemo(
    () =>
      [...space.values()]
        .filter((s) => s.free !== null)
        .map((s): Bar => {
          const l = spaceLine(s)
          return {
            key: s.root,
            label: s.label,
            value: s.free ?? 0,
            text: l.text.replace('남은 공간 ', ''),
            title: `${s.label}
${l.text}
${l.note}`,
          }
        }),
    [space],
  )

  const resolutions = useMemo(() => {
    const m = new Map<string, number>()
    let unknown = 0
    for (const f of files) {
      const r = resLabel(f.width, f.height)
      if (r) m.set(r, (m.get(r) ?? 0) + 1)
      else unknown++
    }
    const bars: Bar[] = RES_ORDER.filter((r) => m.has(r)).map((r) => ({ key: r, label: r, value: m.get(r)! }))
    if (unknown) bars.push({ key: 'unknown', label: '확인 전', value: unknown, title: `영상 정보를 아직 읽지 않았거나 읽지 못한 파일 ${unknown.toLocaleString()}개` })
    return bars
  }, [files])

  const years = useMemo(() => {
    const m = new Map<number, number>()
    for (const c of workCodes) {
      const y = Number(summaries.get(c)?.date?.slice(0, 4))
      if (y) m.set(y, (m.get(y) ?? 0) + 1)
    }
    if (!m.size) return []
    const ys = [...m.keys()]
    const out: Bar[] = []
    for (let y = Math.min(...ys); y <= Math.max(...ys); y++)
      out.push({ key: String(y), label: `'${String(y).slice(2)}`, value: m.get(y) ?? 0, title: `${y}년 발매: ${(m.get(y) ?? 0).toLocaleString()}편` })
    return out
  }, [workCodes, summaries])

  const actresses = useMemo(() => {
    const m = new Map<number, { n: number; a: { id: number; name: string; ko?: string | null } }>()
    for (const c of workCodes)
      for (const a of summaries.get(c)?.actresses ?? []) {
        const e = m.get(a.id) ?? { n: 0, a }
        e.n++
        m.set(a.id, e)
      }
    return [...m.values()]
      .sort((x, y) => y.n - x.n)
      .slice(0, 20)
      .map(({ n, a }): Bar => {
        const label = personLabel('actress', a, settings, names, true)
        return {
          key: String(a.id),
          label,
          value: n,
          text: `${n}편`,
          title: `${label} (${a.name}) · 가진 작품 ${n}편\n눌러서 이 배우 검색`,
          onClick: () => searchFor({ terms: [{ kind: 'actress', id: a.id, name: label }] }),
        }
      })
  }, [workCodes, summaries, settings, names, searchFor])

  /** 내 평점 (파일 이름의 ㅁ): 점수별 작품 수, 평점 준 작품이 많은 배우 */
  const ratings = useMemo(() => {
    const byScore = new Map<number, number>()
    const people = new Map<number, { sum: number; n: number; a: { id: number; name: string; ko?: string | null } }>()
    for (const c of workCodes) {
      const r = workRating(owned.get(c))
      byScore.set(r, (byScore.get(r) ?? 0) + 1)
      if (!r) continue
      for (const a of summaries.get(c)?.actresses ?? []) {
        const e = people.get(a.id) ?? { sum: 0, n: 0, a }
        e.sum += r
        e.n++
        people.set(a.id, e)
      }
    }
    const scores: Bar[] = [4, 3, 2, 1, 0].map((r) => ({
      key: String(r),
      label: r ? ratingText(r) : '평점 없음',
      value: byScore.get(r) ?? 0,
      text: `${(byScore.get(r) ?? 0).toLocaleString()}편`,
      title: r ? `${r}점 (파일 이름의 ㅁ ${r}개): ${(byScore.get(r) ?? 0).toLocaleString()}편` : `평점 없는 작품 ${(byScore.get(0) ?? 0).toLocaleString()}편`,
    }))
    const top = [...people.values()]
      .sort((x, y) => y.sum - x.sum || y.n - x.n)
      .slice(0, 15)
      .map(({ sum, n, a }): Bar => {
        const label = personLabel('actress', a, settings, names, true)
        return {
          key: String(a.id),
          label,
          value: sum,
          text: `${n}편 · 평균 ${(sum / n).toFixed(1)}`,
          title: `${label} (${a.name}) · 평점 준 작품 ${n}편, 점수 합 ${sum} · 평균 ${(sum / n).toFixed(1)}\n눌러서 이 배우 검색`,
          onClick: () => searchFor({ terms: [{ kind: 'actress', id: a.id, name: label }] }),
        }
      })
    const rated = workCodes.length - (byScore.get(0) ?? 0)
    const ratedFiles = (listing?.files ?? []).filter((f) => fileRating(f) > 0).length
    return { scores, top, rated, ratedFiles }
  }, [workCodes, owned, summaries, listing, settings, names, searchFor])

  // 달이 바뀌면 monthStart가 바뀌어 그래프의 마지막 달이 넘어간다
  const monthStart = useMonthStart()
  const months = useMemo(() => monthBars(files, new Date(monthStart)), [files, monthStart])

  if (!files.length) return <div className="empty">아직 훑은 영상이 없습니다.</div>

  const probing = totals.probed < files.length

  return (
    <div className="stats">
      <div className="stat-tiles">
        <Tile label="영상 파일" value={compact(files.length)} sub={`${(listing?.roots ?? []).filter((r) => r.online).length}/${listing?.roots.length ?? 0} 드라이브 연결됨`} />
        <Tile label="총 용량" value={formatBytes(totals.bytes)} />
        <Tile label="작품 (표지 연결)" value={compact(workCodes.length)} />
        <Tile label="품번 없는 영상" value={compact(totals.noCode)} sub={reviewCount ? `검수 대기 ${reviewCount}개` : undefined} />
        <Tile label="중복 정리 시 확보" value={formatBytes(totals.spare)} sub={`정리 후보 ${totals.spareFiles.toLocaleString()}개`} />
        <Tile label="총 재생 시간" value={`${Math.round(totals.hours).toLocaleString()}시간`} sub={probing ? `정보를 읽은 ${totals.probed.toLocaleString()}개 기준` : undefined} />
      </div>

      <div className="stat-grid">
        <section className="stat-card wide">
          <h3>폴더별 용량</h3>
          <BarList items={folders} />
        </section>

        <section className="stat-card">
          <h3>드라이브 남은 공간</h3>
          <BarList items={drives} empty="연결된 영상 폴더가 없습니다" reserve={200} />
          <p className="muted small">옮기기는 옮길 곳 드라이브에 10GB를 남깁니다. 폴더 관리 탭에서 폴더마다 옮길 수 있는 공간을 봅니다.</p>
        </section>

        <section className="stat-card">
          <h3>해상도</h3>
          <BarList items={resolutions} />
          {probing && (
            <p className="muted small">
              영상 정보를 읽는 중입니다 ({totals.probed.toLocaleString()} / {files.length.toLocaleString()}).
            </p>
          )}
        </section>

        <section className="stat-card">
          <h3>많이 가진 배우</h3>
          <BarList items={actresses} empty="작품 정보를 불러오는 중…" />
        </section>

        <section className="stat-card">
          <h3>내 평점 (작품)</h3>
          <BarList items={ratings.scores} />
          <p className="muted small">
            평점 준 작품 {ratings.rated.toLocaleString()}편 · 파일 {ratings.ratedFiles.toLocaleString()}개. 파일 이름 앞이나 끝의 ㅁ 개수이고, 뷰어의 내 파일·영상 타일에서
            바꿉니다.
          </p>
        </section>

        <section className="stat-card">
          <h3>평점 준 작품이 많은 배우</h3>
          <BarList items={ratings.top} empty={ratings.rated ? '작품 정보를 불러오는 중…' : '평점 준 작품이 없습니다'} />
        </section>

        <section className="stat-card wide">
          <h3>발매 연도 (가진 작품)</h3>
          {years.length ? <Columns items={years} /> : <p className="muted small">작품 정보를 불러오는 중…</p>}
        </section>

        <section className="stat-card wide">
          <h3>월별로 받은 영상 (최근 24개월, 파일 날짜 기준)</h3>
          <Columns items={months} />
        </section>
      </div>

      <PlayStats active={active} />
    </div>
  )
}
