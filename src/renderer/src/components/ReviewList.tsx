// 검수: 이름을 바꿔 쓴 영상(I.P.X-997, ssis001)의 품번 후보를 확인한다.
// 맞으면 연결하고 (고르면) 이름 속 품번 부분만 고친다 (miae092 → miae-092). 바꾼 이름은 아래 기록에서 되돌릴 수 있다.
import { useEffect, useMemo, useState } from 'react'
import { IMG_SCHEME } from '@shared/constants'
import type { RenameEntry, VideoFile } from '@shared/videoTypes'
import { codeNameBatches, discardPendingText, undoBatchSummary, undoBatchText, type CodeNameBatch } from '../codeNameView'
import { useFileConfirm } from '../confirm'
import { useMinuteNow } from '../clock'
import { useApp } from '../store'
import { useTabScope, useTabValue } from '../tabState'
import { errMsg, formatBytes, relativeTime } from '../util'
import { placeOf, renameSummary, TORRENT_WARNING, useVideos } from '../videos'
import { AssignForm } from './AssignForm'
import { Icon } from './Icon'

const HOW_LABEL = { dotted: '점을 넣은 이름', plain: '하이픈 없는 이름' }

export function ReviewList({ active, record }: { active: boolean; record?: 'rating' | 'rename' }) {
  const scope = useTabScope()
  const [ratingOpen, setRatingOpen] = useTabValue(scope, 'ratingOpen', false)
  const now = useMinuteNow(active)
  const { toast, settings } = useApp()
  const { listing, roots, play, thumbSrc, isOnline } = useVideos()
  const confirm = useFileConfirm(listing)
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [rename, setRename] = useState(true)
  const [busy, setBusy] = useState(false)
  const [editing, setEditing] = useState<string | null>(null)
  const [log, setLog] = useState<RenameEntry[]>([])

  const items = useMemo(() => {
    const list = (listing?.files ?? []).filter((f) => f.review)
    // 배우 이름까지 맞는 것 먼저
    return list.sort((a, b) => Number(b.review!.actressMatch) - Number(a.review!.actressMatch) || a.review!.code.localeCompare(b.review!.code, 'en', { numeric: true }))
  }, [listing])

  const loadLog = () => window.api.videos.renames().then(setLog, () => {})
  useEffect(() => {
    if (active) void loadLog()
  }, [active, listing])

  useEffect(() => {
    if (!active || record) return
    const ids = items
      .filter((f) => !f.thumb)
      .map((f) => f.id)
      .slice(0, 100)
    if (ids.length) window.api.videos.requestThumbs(ids).catch(() => {})
  }, [active, items, record])

  const chosen = items.filter((f) => selected.has(f.id))

  const accept = async (files: VideoFile[]) => {
    if (!files.length) return
    setBusy(true)
    try {
      if (settings.qbitConfirm && rename && files.some((f) => f.torrent) && !(await confirm(TORRENT_WARNING, files))) return
      const result = await window.api.videos.accept(
        files.map((f) => f.id),
        rename,
      )
      toast(renameSummary(result))
      setSelected(new Set())
    } catch (e) {
      toast(errMsg(e))
    } finally {
      setBusy(false)
    }
  }

  const reject = async (files: VideoFile[]) => {
    if (!files.length) return
    try {
      await window.api.videos.reject(files.map((f) => f.id))
      toast(`${files.length}개를 품번 없음으로 옮겼습니다`)
      setSelected(new Set())
    } catch (e) {
      toast(errMsg(e))
    }
  }

  const undoBatch = async (b: CodeNameBatch) => {
    if (!(await confirm(undoBatchText(b)))) return
    try {
      toast(undoBatchSummary(await window.api.videos.undoCodeNames(b.batch)))
    } catch (e) {
      toast(`되돌리지 못했습니다: ${errMsg(e)}`)
    }
    void loadLog()
  }

  const undo = async (entry: RenameEntry) => {
    try {
      await window.api.videos.undoRename(entry.id)
      toast('원래 이름으로 되돌렸습니다')
      void loadLog()
    } catch (e) {
      toast(`되돌리지 못했습니다: ${errMsg(e)}`)
    }
  }

  const discard = async (entry: RenameEntry) => {
    if (!(await confirm(discardPendingText(entry)))) return
    try {
      await window.api.videos.discardCodeNamePending(entry.id)
      toast('진행 기록만 버렸습니다 (파일은 그대로)')
    } catch (e) {
      toast(`버리지 못했습니다: ${errMsg(e)}`)
    }
    void loadLog()
  }

  if (record) {
    const entries = log.filter((e) => (record === 'rating' ? e.kind === 'rating' : e.kind !== 'rating'))
    return (
      <section className="rename-log">
        <h3>{record === 'rating' ? '평점(ㅁ)을 바꾼 기록' : '이름을 바꾼 기록'}</h3>
        {record === 'rename' && <BatchList entries={log} now={now} onUndo={undoBatch} />}
        {entries.length ? <LogList entries={entries} now={now} onUndo={undo} onDiscard={discard} /> : <p className="muted small">기록이 없습니다.</p>}
      </section>
    )
  }

  return (
    <div className="review">
      {items.length === 0 ? (
        <div className="empty small-empty">
          <p>검수할 영상이 없습니다.</p>
          <p className="muted small">"I.P.X-997"처럼 점을 넣거나 "ssis001"처럼 하이픈을 뺀 이름에서 작품 데이터에 있는 품번을 찾으면 여기에 모입니다.</p>
        </div>
      ) : (
        <>
          <div className="filterbar">
            <label className="check">
              <input type="checkbox" checked={chosen.length === items.length} onChange={(e) => setSelected(e.target.checked ? new Set(items.map((f) => f.id)) : new Set())} />
              모두 고르기
            </label>
            <button className="btn small primary" disabled={busy || !chosen.length} onClick={() => accept(chosen)}>
              <Icon name="check" size={15} /> 고른 {chosen.length}개 맞음
            </button>
            <button className="btn small" disabled={busy || !chosen.length} onClick={() => reject(chosen)}>
              <Icon name="close" size={15} /> 아님
            </button>
            <label className="check" title="품번 부분에 하이픈만 넣거나 점을 뺍니다. 다른 글자는 그대로이고, 같은 이름 자막도 함께 바꿉니다. 아래 기록에서 되돌릴 수 있습니다.">
              <input type="checkbox" checked={rename} onChange={(e) => setRename(e.target.checked)} /> 맞으면 이름 속 품번만 고치기 (miae092 → miae-092, 앞뒤는 그대로)
            </label>
            <div className="spacer" />
            <span className="muted small">
              {items.length}개 · 배우 이름까지 맞는 것 {items.filter((f) => f.review!.actressMatch).length}개
            </span>
          </div>

          <ul className="review-list">
            {items.map((f) => {
              const r = f.review!
              const thumb = thumbSrc(f)
              return (
                <li key={f.id} className={selected.has(f.id) ? 'on' : ''}>
                  <input
                    type="checkbox"
                    checked={selected.has(f.id)}
                    onChange={(e) => {
                      const next = new Set(selected)
                      if (e.target.checked) next.add(f.id)
                      else next.delete(f.id)
                      setSelected(next)
                    }}
                  />
                  <button className="rv-thumb" title={isOnline(f) ? '재생' : '드라이브가 연결돼 있지 않습니다'} onClick={() => void play(f)}>
                    {thumb ? <img src={thumb} alt="" loading="lazy" /> : <Icon name="film" size={22} />}
                  </button>
                  <div className="rv-file">
                    <div className="rv-name" title={f.name}>
                      {f.name}
                    </div>
                    <div className="muted small">
                      {placeOf(f, roots)} · {formatBytes(f.size)}
                      {f.torrent && (
                        <span className="warn-tag" title="qBittorrent 저장 폴더 (공유 중일 수 있음)">
                          토렌트 폴더
                        </span>
                      )}
                    </div>
                  </div>
                  <Icon name="forward" size={18} className="rv-arrow" />
                  <div className="rv-cover">{r.workId !== null && <img src={`${IMG_SCHEME}://work/${r.workId}`} alt="" loading="lazy" />}</div>
                  <div className="rv-work">
                    <div>
                      <strong>{r.code}</strong>
                      <span className="tag-mini">{HOW_LABEL[r.how]}</span>
                      {r.actressMatch && <span className="ok-tag">배우 이름 일치</span>}
                    </div>
                    {r.title && (
                      <div className="rv-title" title={r.title}>
                        {r.title}
                      </div>
                    )}
                    {r.actresses.length > 0 && <div className="muted small">{r.actresses.slice(0, 4).join(', ')}</div>}
                  </div>
                  <div className="rv-btns">
                    {editing === f.id ? (
                      <AssignForm files={[f]} initial={r.code} onDone={() => setEditing(null)} />
                    ) : (
                      <>
                        <button className="btn small primary" disabled={busy} onClick={() => accept([f])}>
                          맞음
                        </button>
                        <button className="btn small" onClick={() => reject([f])}>
                          아님
                        </button>
                        <button className="btn small ghost" onClick={() => setEditing(f.id)}>
                          다른 품번
                        </button>
                      </>
                    )}
                  </div>
                </li>
              )
            })}
          </ul>
        </>
      )}

      {log.length > 0 && (
        <section className="rename-log">
          <h3>이름을 바꾼 기록</h3>
          <BatchList entries={log} now={now} onUndo={undoBatch} />
          {/* 품번 고친 기록과 평점 바꾼 기록을 따로 (평점은 자주 바꿔 품번 기록을 밀어내지 않게) */}
          <LogList entries={log.filter((e) => e.kind !== 'rating')} now={now} onUndo={undo} onDiscard={discard} />
          {log.some((e) => e.kind === 'rating') && (
            <details className="rl-rating" open={ratingOpen} onToggle={(e) => setRatingOpen(e.currentTarget.open)}>
              <summary>평점(ㅁ)을 바꾼 기록 {log.filter((e) => e.kind === 'rating').length.toLocaleString()}개</summary>
              <LogList entries={log.filter((e) => e.kind === 'rating')} now={now} onUndo={undo} onDiscard={discard} />
            </details>
          )}
        </section>
      )}
    </div>
  )
}

function LogList({ entries, now, onUndo, onDiscard }: { entries: RenameEntry[]; now: number; onUndo(e: RenameEntry): void; onDiscard(e: RenameEntry): void }) {
  if (!entries.length) return null
  return (
    <ul>
      {entries.slice(0, 50).map((e) => (
        <li key={e.id} className={e.undone || e.moved ? 'undone' : ''}>
          <span className="muted small">{relativeTime(e.at, now)}</span>
          <span className="rl-from" title={e.from}>
            {e.from.split('\\').pop()}
          </span>
          <Icon name="forward" size={14} />
          <span className="rl-to">{e.to.split('\\').pop()}</span>
          {e.subs.length > 0 && <span className="muted small">자막 {e.subs.length}개 함께</span>}
          {e.batch && <span className="tag-mini">품번 이름으로</span>}
          <div className="spacer" />
          {e.pending ? (
            <>
              <span
                className="muted small"
                title="앱이 이름을 바꾸는 도중에 꺼져, 켤 때 이 파일이 바뀌었는지 판단하지 못했습니다. 남아 있는 동안 품번 이름으로 바꾸기를 할 수 없습니다."
              >
                끝나지 않음 · 확인 필요
              </span>
              <button className="btn small" onClick={() => onDiscard(e)}>
                기록만 버리기
              </button>
            </>
          ) : e.undone ? (
            <span className="muted small">되돌림</span>
          ) : e.moved ? (
            <span className="muted small" title="이름을 바꾼 뒤 파일을 옮겼거나 이름을 또 바꿔서 되돌릴 수 없습니다. 이름을 그대로 두고 옮긴 파일은 정한 품번이 따라갑니다.">
              옮겨짐 · 되돌리기 불가
            </span>
          ) : (
            <button className="btn small" onClick={() => onUndo(e)}>
              되돌리기
            </button>
          )}
        </li>
      ))}
    </ul>
  )
}

/** 품번 이름으로 한 번에 바꾼 묶음 (최근 10개). 묶음째 되돌리기 (기록 하나씩은 아래 목록에서) */
function BatchList({ entries, now, onUndo }: { entries: RenameEntry[]; now: number; onUndo(b: CodeNameBatch): void }) {
  const batches = codeNameBatches(entries).slice(0, 10)
  if (!batches.length) return null
  return (
    <ul className="rl-batches">
      {batches.map((b) => (
        <li key={b.batch} className={b.undoable ? '' : 'undone'}>
          <span className="muted small">{relativeTime(b.at, now)}</span>
          <span>
            품번 이름으로 한 번에 바꿈 {b.count.toLocaleString()}개{b.undoable < b.count ? ` (되돌릴 수 있는 것 ${b.undoable.toLocaleString()}개)` : ''}
          </span>
          <div className="spacer" />
          {b.undoable ? (
            <button className="btn small" onClick={() => onUndo(b)}>
              묶음째 되돌리기
            </button>
          ) : (
            <span className="muted small">되돌릴 것 없음</span>
          )}
        </li>
      ))}
    </ul>
  )
}
