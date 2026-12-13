// 뷰어의 "제작 규모 점수" 내역 (대작순의 근거, 판매·인기 아님). 펼칠 때만 작품 하나를 계산한다. 작품이 바뀌면 늦게 온 응답은 버린다.
import { useEffect, useState } from 'react'
import type { RankDetail } from '@shared/types'
import { RANK_NOTE, rankEditionText, rankRows, rankScoreText } from '../rankView'
import { useApp } from '../store'
import { errMsg } from '../util'

export function RankScorePanel({ workId }: { workId: number }) {
  const { catalog } = useApp()
  const [open, setOpen] = useState(false)
  const [retry, setRetry] = useState(0)
  const [result, setResult] = useState<{ id: number; value: RankDetail | null; error: string | null } | null>(null)
  const catalogKey = `${catalog?.ready}:${catalog?.importedAt}`
  useEffect(() => {
    if (!open) return
    let alive = true
    window.api.rankDetail(workId).then(
      (value) => alive && setResult({ id: workId, value, error: null }),
      (e) => alive && setResult({ id: workId, value: null, error: errMsg(e) }),
    )
    return () => {
      alive = false
    }
  }, [open, workId, retry, catalogKey])
  const shown = result?.id === workId ? result : null
  const value = shown?.value
  return (
    <section className="taste-score rank-score">
      <details onToggle={(e) => setOpen(e.currentTarget.open)}>
        <summary>제작 규모 점수 (대작순){value ? ` · ${rankScoreText(value.score)}` : ''}</summary>
        {open &&
          (!shown ? (
            <p className="muted small">계산 중…</p>
          ) : shown.error ? (
            <p className="small">
              {shown.error}{' '}
              <button className="btn small" onClick={() => setRetry((n) => n + 1)}>
                다시 시도
              </button>
            </p>
          ) : !value ? (
            <p className="muted small">작품 데이터가 없어 계산할 수 없습니다.</p>
          ) : (
            <>
              <p>
                <strong>{rankScoreText(value.score)}</strong> <span className="muted small">판매·인기 자료 아님</span>
              </p>
              <table>
                <tbody>
                  {rankRows(value).map((row, i) => (
                    <tr key={i}>
                      <td>{row.label}</td>
                      <td>{row.value}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {value.editions.length > 0 && (
                <>
                  <p className="muted small">
                    같은 작품의 판 (대표 {value.base.code} · {value.base.date ?? '날짜 모름'} 기준)
                  </p>
                  <ul className="rank-editions small">
                    {value.editions.map((e) => (
                      <li key={e.code}>{rankEditionText(e)}</li>
                    ))}
                  </ul>
                </>
              )}
              <p className="muted small">{RANK_NOTE}</p>
            </>
          ))}
      </details>
    </section>
  )
}
