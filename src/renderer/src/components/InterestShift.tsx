// 내 영상 › 통계 › 재생의 "최근 관심 변화": 최근 30일 재생에서 자주 나온 배우·장르와 가진 작품 전체의 구성을 나란히 보이고,
// 차이가 큰 것에 표시를 붙인다. 누르면 그 배우·장르로 검색한다. 계산은 main(interestShift)과 순수 모듈(playStatsView.shiftColumns)이 한다.
// 날짜 모르는 재생·잘린 오래된 기록은 최근에 넣지 않고 아래에 따로 적는다. 평점은 쓰지 않는다.
import { useEffect, useMemo, useState } from 'react'
import { genreKo } from '@shared/genreKo'
import type { InterestRow, InterestShift as Shift } from '@shared/videoTypes'
import { shiftColumns, shiftNotes, type ShiftLine } from '../playStatsView'
import { useRouter } from '../router'
import { useApp } from '../store'
import { personLabel } from '../util'

const MARK_TEXT = { up: '최근 많이', down: '최근 적게' } as const

function ShiftList({ head, lines, empty }: { head: string; lines: ShiftLine[]; empty: string }) {
  // 막대는 그 칸의 가장 큰 비율에 맞춘다 (배우 한 명은 몇 %라 100% 기준이면 보이지 않는다). 글자에는 실제 비율을 적는다
  const max = Math.max(0.0001, ...lines.map((l) => l.share))
  return (
    <div className="is-col">
      <h5>{head}</h5>
      {lines.length ? (
        <ul className="is-list">
          {lines.map((l) => (
            <li key={l.key} className={l.mark ? `is-${l.mark}` : ''} title={l.title} onClick={l.onClick}>
              <span className="is-label">{l.label}</span>
              <span className="is-track">
                <span className="is-fill" style={{ width: `${Math.max(1, (l.share / max) * 100)}%` }} />
              </span>
              <span className="is-text">{l.text}</span>
              <span className="is-other">{l.other}</span>
              {l.mark && <em className="is-mark">{MARK_TEXT[l.mark]}</em>}
            </li>
          ))}
        </ul>
      ) : (
        <p className="muted small">{empty}</p>
      )}
    </div>
  )
}

/** played·owned: 재생 기록·가진 작품이 바뀌면 다시 받는다 (값은 쓰지 않고 바뀜만 본다) */
export function InterestShift({ active, played, owned }: { active: boolean; played: unknown; owned: unknown }) {
  const { settings, names, catalog } = useApp()
  const { searchFor } = useRouter()
  const [shift, setShift] = useState<Shift | null>(null)

  useEffect(() => {
    if (!active) return
    let alive = true
    window.api.interestShift().then(
      (s) => alive && setShift(s),
      () => {},
    )
    return () => {
      alive = false
    }
  }, [active, played, owned, catalog?.importedAt])

  const actressLabel = useMemo(() => (r: InterestRow) => personLabel('actress', r, settings, names, true), [settings, names])
  const genreLabel = useMemo(() => (r: InterestRow) => (settings.genreKorean ? (genreKo(r.name) ?? r.name) : r.name), [settings.genreKorean])
  const actresses = useMemo(
    () => (shift ? shiftColumns(shift, shift.actresses, actressLabel, (r, label) => searchFor({ terms: [{ kind: 'actress', id: r.id, name: label }] })) : null),
    [shift, actressLabel, searchFor],
  )
  const genres = useMemo(
    () => (shift ? shiftColumns(shift, shift.genres, genreLabel, (r) => searchFor({ terms: [{ kind: 'genre', id: r.id, name: r.name }] })) : null),
    [shift, genreLabel, searchFor],
  )

  if (!shift || !actresses || !genres || (!shift.ownedWorks && !shift.recentPlays)) return null
  const notes = shiftNotes(shift)
  const noRecent = `최근 ${shift.days}일에 날짜가 남은 재생이 없습니다`
  const recentHead = `최근 ${shift.days}일 재생 (${shift.recentPlays.toLocaleString()}번)`
  const ownedHead = `가진 작품 전체 (${shift.ownedWorks.toLocaleString()}편)`

  return (
    <section className="stat-card wide interest-shift">
      <h3>
        최근 관심 변화
        <span className="muted small">최근에 본 것과 가진 작품 구성을 견줍니다. 비율이 두 배 넘게(2.5%p 이상) 또는 15%p 넘게 차이 나면 표시합니다 · 누르면 검색</span>
      </h3>
      <div className="is-kind">
        <h4>배우</h4>
        <div className="is-cols">
          <ShiftList head={recentHead} lines={actresses.recent} empty={shift.recentPlays ? '배우 정보가 있는 재생이 없습니다' : noRecent} />
          <ShiftList head={ownedHead} lines={actresses.owned} empty="배우 정보가 있는 작품이 없습니다" />
        </div>
      </div>
      <div className="is-kind">
        <h4>장르</h4>
        <div className="is-cols">
          <ShiftList head={recentHead} lines={genres.recent} empty={shift.recentPlays ? '장르 정보가 있는 재생이 없습니다' : noRecent} />
          <ShiftList head={ownedHead} lines={genres.owned} empty="장르 정보가 있는 작품이 없습니다" />
        </div>
      </div>
      {notes.map((n) => (
        <p key={n} className="muted small is-note">
          {n}
        </p>
      ))}
    </section>
  )
}
