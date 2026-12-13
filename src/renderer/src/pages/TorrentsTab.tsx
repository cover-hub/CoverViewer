import { useMemo, useState } from 'react'
import { CopyCodesButton } from '../components/CopyCodesButton'
import { CoverGrid } from '../components/CoverCard'
import { Pagination } from '../components/Pagination'
import { useRouter } from '../router'
import { useApp } from '../store'
import { torrentRows } from '../torrentView'
import { errMsg } from '../util'
import { emptySummary, useOwnedSummaries, useVideos } from '../videos'
import { useTabPage, useTabScope, useTabValue } from '../tabState'
import { restoredChoice } from '../tabStateView'

export function TorrentsTab({ active }: { active: boolean }) {
  const { settings, torrents, toast, torrentGroups } = useApp()
  const { owned } = useVideos()
  const { push } = useRouter()
  const scope = useTabScope()
  const [filter, setFilter] = useTabValue<'lack' | 'have' | 'all'>(scope, 'filter', 'lack', (v, fallback) => restoredChoice(v, ['lack', 'have', 'all'], fallback))
  const [text, setText] = useTabValue(scope, 'text', '')
  const [pending, setPending] = useState(false)
  const rows = useMemo(() => torrentRows(torrents.entries, owned, filter, text, torrentGroups), [torrents.entries, owned, filter, text, torrentGroups])
  const [selectedPage, setPage] = useTabPage(scope, JSON.stringify([filter, text, settings.perPage]))
  const pages = Math.max(1, Math.ceil(rows.length / settings.perPage))
  const page = Math.min(selectedPage, pages)
  const codes = useMemo(() => rows.slice((page - 1) * settings.perPage, page * settings.perPage).map((r) => r.code), [rows, page, settings.perPage])
  const { map, loading } = useOwnedSummaries(codes, active)
  const items = codes.map((c) => map.get(c) ?? emptySummary(c))
  const refresh = async () => {
    setPending(true)
    try {
      const s = await window.api.torrents.refresh()
      if (s.error) toast(s.error)
    } catch (e) {
      toast(errMsg(e))
    } finally {
      setPending(false)
    }
  }
  if (!settings.torrentDir)
    return (
      <div className="empty">
        <p>받은 토렌트 폴더를 아직 고르지 않았습니다.</p>
        <button className="btn" onClick={() => push({ name: 'settings' })}>
          설정에서 폴더 선택
        </button>
      </div>
    )
  return (
    <>
      <p className="muted small picks-note">
        받은 .torrent 파일의 품번입니다. ‘없는 것’은 연결 안 된 영상 폴더도 포함한 내 영상 목록 기준입니다 (같은 작품의 다른 판도 보유로 셉니다). 영상 다운로드 완료 여부를 뜻하지
        않습니다. 날짜는 파일 수정 날짜, 순서는 최근 받은 것부터입니다.
      </p>
      {torrents.error && <p className="err small">{torrents.error} 마지막 정상 결과를 유지합니다.</p>}
      <div className="filterbar">
        <div className="seg-group sub" aria-label="받은 토렌트 보유 여부">
          {(
            [
              ['lack', '받았는데 없는 것'],
              ['have', '가진 것'],
              ['all', '받은 것 전체'],
            ] as const
          ).map(([value, label]) => (
            <button key={value} className={filter === value ? 'on' : ''} onClick={() => setFilter(value)}>
              {label}
            </button>
          ))}
        </div>
        <input aria-label="받은 토렌트 품번 찾기" placeholder="품번 찾기" value={text} onChange={(e) => setText(e.target.value)} />
        <button className="btn small" disabled={pending || torrents.busy} onClick={() => void refresh()}>
          {pending || torrents.busy ? '읽는 중…' : '다시 읽기'}
        </button>
        <div className="spacer" />
        <CopyCodesButton codes={codes} />
        <span className="muted small">
          {rows.length.toLocaleString()}편{loading && <span className="spinner" />}
        </span>
      </div>
      {!rows.length ? (
        <div className="empty">
          조건에 맞는 받은 토렌트가 없습니다.
          {torrents.unmatched > 0 && <p className="muted small">품번을 찾지 못한 파일 {torrents.unmatched.toLocaleString()}개는 목록에서 빠집니다.</p>}
        </div>
      ) : (
        <>
          <CoverGrid items={items} active={active} className="picks-grid" />
          <Pagination page={page} pages={pages} onPage={setPage} />
        </>
      )}
    </>
  )
}
