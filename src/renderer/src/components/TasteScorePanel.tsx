// 펼칠 때만 작품 하나를 채점한다. 작품·기록이 바뀌면 늦게 온 응답은 버린다.
import { useEffect, useState } from 'react'
import type { TasteScore } from '@shared/types'
import { tasteBoostOf, tasteLabel, tasteScoreRows } from '../picksView'
import { useApp } from '../store'
import { errMsg } from '../util'
import { useVideos } from '../videos'

export function TasteScorePanel({ workId }: { workId: number }) {
  const { settings, names, library, torrents } = useApp()
  const { listing, played } = useVideos()
  const [open, setOpen] = useState(false)
  const [retry, setRetry] = useState(0)
  const [result, setResult] = useState<{ value: TasteScore | null; error: string | null } | null>(null)
  useEffect(() => {
    if (!open) return
    let alive = true
    setResult(null)
    window.api.tasteScore(workId).then(
      (value) => alive && setResult({ value, error: null }),
      (e) => alive && setResult({ value: null, error: errMsg(e) }),
    )
    return () => {
      alive = false
    }
  }, [
    open,
    workId,
    retry,
    listing,
    played,
    library,
    settings.tasteMuted,
    settings.tasteBoosted,
    settings.tasteBoostFactors,
    settings.torrentTaste,
    settings.trashedTaste,
    torrents.folder,
    torrents.scannedAt,
  ])
  const value = result?.value
  // 올린 항목은 배율을 함께 적는다 (기여 점수는 그 배율로 계산된 값)
  const rows = value
    ? tasteScoreRows(
        value,
        (e) => tasteLabel(e, false, settings, names),
        (e) => tasteBoostOf(e, settings),
      )
    : []
  return (
    <section className="taste-score">
      <details onToggle={(e) => setOpen(e.currentTarget.open)}>
        <summary>취향 점수 내역</summary>
        {open &&
          (!result ? (
            <p className="muted small">계산 중…</p>
          ) : result.error ? (
            <p className="small">
              {result.error}{' '}
              <button className="btn small" onClick={() => setRetry((n) => n + 1)}>
                다시 시도
              </button>
            </p>
          ) : !value ? (
            <p className="muted small">작품 데이터가 없어 계산할 수 없습니다.</p>
          ) : (
            <>
              <p>
                <strong>취향 점수 {value.score.toFixed(1)}</strong>
              </p>
              {value.selfExcluded && <p className="muted small">자신과 같은 작품의 다른 판을 뺀 취향입니다.</p>}
              {value.parts.length === 0 ? (
                <p className="muted small">겹치는 취향 항목이 없습니다.</p>
              ) : (
                <table>
                  <tbody>
                    {rows.map((row, i) => (
                      <tr key={i}>
                        <td>{row.label}</td>
                        <td>{row.value}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
              <p className="muted small">
                현재 평점·재생·즐겨찾기{settings.torrentTaste ? '·받은 토렌트' : ''}와 취향 조정으로 계산합니다
                {settings.trashedTaste ? ' (보고 평점 없이 버린 작품의 배우·시리즈는 조금 깎음)' : ''}. 추천 목록은 같은 이유가 반복되면 순서를 조정합니다.
              </p>
            </>
          ))}
      </details>
    </section>
  )
}
