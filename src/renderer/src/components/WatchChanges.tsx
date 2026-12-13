// 보관함 › 정보 변경: 작품 데이터를 새로 받을 때 관심 작품(보관함·내 영상·팔로우 대상의 최근 작품)의 정보가 바뀐 것.
// 팔로우의 새 작품 소식과 따로다 (그 업데이트 전부터 있던 작품만 견준다). 요약 칸을 누르면 그 종류만, 작품을 펼치면 이전 → 새 값.
// 품번을 누르면 뷰어로 연다. 결과는 main이 견준 것(catalog/watch.ts)이고 화면은 글만 만든다(watchView.ts).
import { useMemo, useState } from 'react'
import type { WatchReport } from '@shared/types'
import { useApp, useKoTitles, useViewerActions } from '../store'
import { relativeTime, titleOf } from '../util'
import { useOwnedSummaries } from '../videos'
import { emptySummary } from '../videoFormat'
import { changeLabel, watchSummary } from '@shared/watchText'
import { changeValue, filterWatch, watchHeadText, WHY_LABEL } from '../watchView'

export function WatchChanges({ report, active, now, onSeen }: { report: WatchReport | null; active: boolean; now: number; onSeen: () => void }) {
  const { settings } = useApp()
  const koTitles = useKoTitles()
  const { openViewer } = useViewerActions()
  const [pick, setPick] = useState<string | null>(null)
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set())
  const works = useMemo(() => filterWatch(report?.works ?? [], pick), [report, pick])
  const summary = useMemo(() => watchSummary(report?.works ?? []), [report])
  const codes = useMemo(() => works.map((w) => w.code), [works])
  const { map: summaries } = useOwnedSummaries(codes, active)

  if (!report)
    return (
      <p className="muted small watch-empty">
        아직 견준 적이 없습니다. 작품 데이터를 새로 받을 때 보관함·내 영상·팔로우 대상(최근 1년·발매 예정) 작품의 발매일·제목·배우·시리즈·수록 시간 등이 바뀌었는지 견주어 여기에
        보입니다. 팔로우의 새 작품은 보관함 › 팔로우에 따로 모입니다.
      </p>
    )

  const list = works.map((w) => summaries.get(w.code) ?? { ...emptySummary(w.code), titleJa: w.title })
  const toggle = (code: string) =>
    setOpen((s) => {
      const next = new Set(s)
      if (next.has(code)) next.delete(code)
      else next.add(code)
      return next
    })

  return (
    <section className="watch">
      <div className="watch-head">
        <span className="muted small">
          {relativeTime(report.at, now)} 업데이트 · {watchHeadText(report)}
        </span>
        <div className="spacer" />
        {report.works.length > 0 && (
          <button className="btn small" disabled={report.seen} onClick={onSeen} title="새 표시를 끕니다 (목록은 다음 업데이트까지 남습니다)">
            {report.seen ? '확인함' : '확인'}
          </button>
        )}
      </div>
      {report.works.length ? (
        <>
          <div className="seg-group sub watch-kinds" aria-label="바뀐 종류">
            <button className={pick === null ? 'on' : ''} onClick={() => setPick(null)}>
              전체 <em className="seg-count">{report.works.length.toLocaleString()}</em>
            </button>
            {summary.map((s) => (
              <button key={s.label} className={pick === s.label ? 'on' : ''} onClick={() => setPick(pick === s.label ? null : s.label)}>
                {s.label} <em className="seg-count">{s.count.toLocaleString()}</em>
              </button>
            ))}
          </div>
          <ul className="watch-list">
            {works.map((w, i) => {
              const s = summaries.get(w.code)
              const title = (s && titleOf(s, settings, koTitles)) ?? w.title ?? ''
              const expanded = open.has(w.code)
              return (
                <li key={w.code} className={expanded ? 'open' : ''}>
                  <div className="watch-row">
                    <button className="watch-code" title="뷰어로 열기" onClick={() => openViewer(list, i)}>
                      {w.code}
                    </button>
                    <span className="watch-title" title={title}>
                      {title}
                    </span>
                    <span className="watch-why">{w.why.map((y) => WHY_LABEL[y]).join(' · ')}</span>
                    <span className="watch-tags">
                      {[...new Set(w.changes.map(changeLabel))].map((l) => (
                        <em key={l}>{l}</em>
                      ))}
                    </span>
                    <button className="btn small ghost watch-toggle" aria-expanded={expanded} onClick={() => toggle(w.code)}>
                      {expanded ? '접기' : '이전/새 값'}
                    </button>
                  </div>
                  {expanded && (
                    <table className="watch-diff">
                      <tbody>
                        {w.changes.map((c) => (
                          <tr key={c.field}>
                            <th>{changeLabel(c)}</th>
                            <td className="watch-before">{changeValue(c.before)}</td>
                            <td className="watch-arrow">→</td>
                            <td className="watch-after">{changeValue(c.after)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  )}
                </li>
              )
            })}
          </ul>
        </>
      ) : (
        <p className="muted small watch-empty">지난 업데이트에서 바뀐 관심 작품 정보가 없습니다.</p>
      )}
    </section>
  )
}
