// 내 영상 › 길이 검사: 작품 데이터의 수록 시간보다 파일이 많이 짧은(70% 미만) 영상을 모은다. 잘린 파일이거나 다른 작품일 수 있다.
// 읽기만 한다: 파일을 옮기거나 지우는 버튼은 없고, 작품 정보를 보거나 재생해 보거나 폴더를 열어 확인하는 것까지만 한다.
import { useEffect, useMemo, useState } from 'react'
import { IMG_SCHEME } from '@shared/constants'
import type { WorkRuntime, WorkSummary } from '@shared/types'
import { CONFIRM_WHY, lengthCheck, lengthCodes, lengthSignature, lengthSummary, lengthText, reviewedLengths, SHORT_RATIO, type LengthRow } from '../lengthCheck'
import { useApp, useKoTitles, useViewerActions } from '../store'
import { errMsg, formatBytes, titleOf } from '../util'
import { formatDuration, placeOf, useOwnedSummaries, useVideos } from '../videos'
import { Icon } from './Icon'

/** 한 번 받은 수록 시간은 작품 데이터를 새로 가져오기 전까지 다시 묻지 않는다 */
const runtimeCache = new Map<string, WorkRuntime>()
let runtimeVersion = 0

function useRuntimes(codes: string[], active: boolean): { map: Map<string, WorkRuntime>; loading: boolean } {
  const { catalog, toast } = useApp()
  const [map, setMap] = useState<Map<string, WorkRuntime>>(() => new Map(runtimeCache))
  const [loading, setLoading] = useState(false)
  const key = codes.join(',')
  const ready = !!catalog?.ready
  useEffect(() => {
    // 데이터를 열기 전에는 묻지 않는다 (main도 null을 준다. 그때 "없음"으로 기억하면 다시 묻지 않게 된다)
    if (!active || !ready || !codes.length) return
    const version = catalog?.importedAt ?? 0
    if (version !== runtimeVersion) {
      runtimeCache.clear()
      runtimeVersion = version
    }
    const missing = codes.filter((c) => !runtimeCache.has(c))
    if (!missing.length) {
      setMap(new Map(runtimeCache))
      return
    }
    let alive = true
    setLoading(true)
    ;(async () => {
      for (let i = 0; i < missing.length; i += 2000) {
        const chunk = missing.slice(i, i + 2000)
        const rows = await window.api.runtimes(chunk)
        if (!rows) return
        const found = new Map(rows.map((r) => [r.code, r]))
        // 데이터에 없는 품번도 다시 묻지 않게 수록 시간 없음으로 적어 둔다
        for (const c of chunk) runtimeCache.set(c, found.get(c) ?? { code: c, runtime: null, compilation: false })
      }
      if (alive) setMap(new Map(runtimeCache))
    })()
      .catch((e) => toast(errMsg(e)))
      .finally(() => alive && setLoading(false))
    return () => {
      alive = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, active, ready, catalog?.importedAt])
  return { map, loading }
}

function Row({ row, summary, normal = false }: { row: LengthRow; summary: WorkSummary | undefined; normal?: boolean }) {
  const { settings, toast } = useApp()
  const [saving, setSaving] = useState(false)
  const { openViewer } = useViewerActions()
  const koTitles = useKoTitles()
  const { roots, play, reveal, isOnline } = useVideos()
  const first = row.files[0]
  const online = row.files.every(isOnline)
  const title = summary ? titleOf(summary, settings, koTitles) : null
  const open = () => summary?.id != null && openViewer([summary], 0)
  return (
    <li>
      <button className="rv-cover len-cover" title="작품 정보 보기" disabled={summary?.id == null} onClick={open}>
        {summary?.id != null && <img src={`${IMG_SCHEME}://work/${summary.id}`} alt="" loading="lazy" />}
      </button>
      <div className="len-file">
        <div>
          <strong>{row.code}</strong>
          {row.files.length > 1 && <span className="tag-mini">{row.files.length}개로 나뉨</span>}
        </div>
        {title && (
          <div className="len-title" title={title}>
            {title}
          </div>
        )}
        {row.files.map((f) => (
          <div key={f.id} className="len-name" title={f.name}>
            {f.name}
          </div>
        ))}
        <div className="muted small">
          {placeOf(first, roots)} · {formatBytes(row.files.reduce((a, f) => a + f.size, 0))}
        </div>
      </div>
      <div className="len-ratio">
        <div className="len-bar" title={`파일 길이 ${formatDuration(row.seconds)}`}>
          <span style={{ width: `${Math.min(100, Math.round(row.ratio * 100))}%` }} />
        </div>
        <div className="small">{lengthText(row)}</div>
        {row.why && <div className="muted small">{CONFIRM_WHY[row.why]}</div>}
      </div>
      <div className="len-btns">
        <button
          className="btn small"
          disabled={saving}
          title={normal ? '정상 표시를 취소하고 검사 목록으로 돌립니다' : '재생해 확인한 정상 파일로 기억합니다. 크기나 수정 시각이 바뀌면 다시 검사합니다'}
          onClick={async () => {
            setSaving(true)
            try {
              await window.api.videos.setLengthOk(lengthSignature(row), !normal)
            } catch (e) {
              toast(errMsg(e))
            } finally {
              setSaving(false)
            }
          }}
        >
          {normal ? '정상 표시 취소' : '확인했고 정상'}
        </button>
        <button className="icon-btn tiny" title={online ? '재생해서 확인' : '드라이브가 연결돼 있지 않습니다'} disabled={!online} onClick={() => void play(first)}>
          <Icon name="play" size={14} />
        </button>
        <button className="icon-btn tiny" title={online ? '폴더 열기' : '드라이브가 연결돼 있지 않습니다'} disabled={!online} onClick={() => void reveal(first)}>
          <Icon name="folder" size={14} />
        </button>
      </div>
    </li>
  )
}

export function LengthCheck({ active }: { active: boolean }) {
  const { catalog } = useApp()
  const { listing } = useVideos()
  const files = listing?.files
  const codes = useMemo(() => lengthCodes(files ?? []), [files])
  const { map, loading } = useRuntimes(codes, active)
  const check = useMemo(() => reviewedLengths(lengthCheck(files ?? [], map), listing?.lengthOk ?? []), [files, map, listing?.lengthOk])
  // 보일 줄의 작품 요약 (표지·제목, 누르면 작품 정보)
  const shownCodes = useMemo(() => [...new Set([...check.short, ...check.confirm, ...check.normal].map((r) => r.code))], [check])
  const { map: summaries } = useOwnedSummaries(shownCodes, active)

  if (!codes.length)
    return (
      <div className="empty">
        <p>검사할 영상이 없습니다.</p>
        <p className="muted small">작품 데이터에 있는 품번으로 이어진 영상이 있으면 여기서 수록 시간과 파일 길이를 견줍니다.</p>
      </div>
    )

  if (!catalog?.ready)
    return (
      <div className="empty">
        <p>작품 데이터를 열면 수록 시간과 파일 길이를 견줍니다.</p>
      </div>
    )

  return (
    <div className="length-check">
      <p className="muted small len-intro">
        작품 데이터의 수록 시간보다 파일이 {Math.round(SHORT_RATIO * 100)}% 미만으로 짧은 영상입니다. 잘린 파일이거나 다른 작품일 수 있으니 재생해 확인하세요. 분할 파일(cd1·cd2
        …)은 같은 폴더끼리 길이를 합쳐 견줍니다. 여기서는 아무것도 옮기거나 지우지 않습니다.
      </p>
      <div className="filterbar">
        <strong>잘린 파일·다른 작품 의심 {check.short.length.toLocaleString()}개</strong>
        <div className="spacer" />
        <span className="muted small">
          {lengthSummary(check)}
          {loading && <span className="spinner" />}
        </span>
      </div>
      {check.short.length === 0 ? (
        <div className="empty small-empty">{loading ? '수록 시간을 읽는 중입니다.' : '의심되는 영상이 없습니다.'}</div>
      ) : (
        <ul className="len-list">
          {check.short.map((r) => (
            <Row key={r.files[0].id} row={r} summary={summaries.get(r.code)} />
          ))}
        </ul>
      )}
      {check.confirm.length > 0 && (
        <section className="len-confirm">
          <h3>확인 필요 {check.confirm.length.toLocaleString()}개</h3>
          <p className="muted small">총집편·베스트와 DVD 폴더는 수록 시간이 파일과 맞지 않는 일이 흔해 의심으로 세지 않고 따로 모았습니다.</p>
          <ul className="len-list">
            {check.confirm.map((r) => (
              <Row key={r.files[0].id} row={r} summary={summaries.get(r.code)} />
            ))}
          </ul>
        </section>
      )}
      {check.normal.length > 0 && (
        <section className="len-confirm">
          <h3>정상으로 확인 {check.normal.length.toLocaleString()}개</h3>
          <p className="muted small">확인한 파일은 의심 목록에서 뺍니다. 파일 크기·수정 시각이나 분할 묶음이 바뀌면 다시 검사합니다.</p>
          <ul className="len-list">
            {check.normal.map((r) => (
              <Row key={r.files[0].id} row={r} summary={summaries.get(r.code)} normal />
            ))}
          </ul>
        </section>
      )}
    </div>
  )
}
