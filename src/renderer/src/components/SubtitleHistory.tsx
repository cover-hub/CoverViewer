import { useEffect, useState } from 'react'
import type { SubtitleHistoryRow } from '@shared/subtitleHistory'
import { SUBTITLE_STATUS, subtitleHistoryRows } from '../subtitleHistoryView'
import { useTabPage, useTabScope, useTabValue } from '../tabState'
import { restoredChoice } from '../tabStateView'
import { useVideos } from '../videos'
import { errMsg } from '../util'
import { Pagination } from './Pagination'

export function SubtitleHistory({ active }: { active: boolean }) {
  const scope = useTabScope()
  const { listing, subtitleBusy } = useVideos()
  const [rows, setRows] = useState<SubtitleHistoryRow[]>([])
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)
  const [retry, setRetry] = useState(0)
  const [text, setText] = useTabValue(scope, 'text', '')
  const [filter, setFilter] = useTabValue(scope, 'filter', '', (v, f) => restoredChoice(v, ['', 'waiting', 'found', 'offline', 'unknown'], f))
  const [page, setPage] = useTabPage(scope, JSON.stringify([text, filter]))
  useEffect(() => {
    if (!active) return
    let alive = true
    window.api.videos
      .subtitleHistory()
      .then(
        (r) => {
          if (alive) {
            setRows(r)
            setError('')
          }
        },
        (e) => alive && setError(errMsg(e)),
      )
      .finally(() => alive && setLoading(false))
    return () => {
      alive = false
    }
  }, [active, retry, listing, subtitleBusy])
  const shown = subtitleHistoryRows(rows, filter, text)
  const pages = Math.max(1, Math.ceil(shown.length / 50))
  const current = Math.min(page, pages)
  return (
    <section className="subtitle-history">
      <div className="filterbar">
        <input aria-label="자막 전달 내역 찾기" placeholder="품번·파일·폴더 찾기" value={text} onChange={(e) => setText(e.target.value)} />
        <select aria-label="자막 전달 상태" value={filter} onChange={(e) => setFilter(e.target.value)}>
          <option value="">상태 전체</option>
          {Object.entries(SUBTITLE_STATUS).map(([key, label]) => (
            <option key={key} value={key}>
              {label}
            </option>
          ))}
        </select>
        <button
          className="btn small"
          disabled={loading}
          onClick={() => {
            setLoading(true)
            setRetry((n) => n + 1)
          }}
        >
          {loading ? '확인 중…' : '자막 다시 확인'}
        </button>
        <span className="muted small">{shown.length.toLocaleString()}개 · 최근 요청 파일 1,000개</span>
      </div>
      <p className="muted small">
        AutoSubtitle에 전달을 요청한 내역입니다. 일부 파일이 제외된 묶음은 개별 접수 여부를 알 수 없습니다. 자막 발견은 같은 이름 파일의 존재 확인이며 생성 진행률·성공 여부는
        AutoSubtitle에서 확인하세요.
      </p>
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
      {!shown.length && !loading && <p className="empty small-empty">자막 전달 내역이 없습니다.</p>}
      <ul className="restore-files">
        {shown.slice((current - 1) * 50, current * 50).map((r) => (
          <li key={r.id}>
            <div>
              <strong>
                {r.code ? `${r.code} · ` : ''}
                {r.name}
              </strong>
              <p>
                {SUBTITLE_STATUS[r.status]} · {r.detail}
              </p>
              <p className="muted small">{r.place}</p>
              <p className="muted small">
                {new Date(r.at).toLocaleString('ko-KR')} · 묶음 접수 {r.accepted}/{r.requested}개
                {r.foundAt ? ` · 처음 자막 발견 ${new Date(r.foundAt).toLocaleString('ko-KR')}` : ''}
              </p>
            </div>
          </li>
        ))}
      </ul>
      <Pagination page={current} pages={pages} onPage={setPage} />
    </section>
  )
}
