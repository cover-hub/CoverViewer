// 영상 타일 하나 (장면 썸네일, 눌러서 재생). 품번 없음 탭과 폴더별 보기에서 쓴다.
import { FEATURES } from '@shared/edition'
import { memo, useEffect, useState } from 'react'
import { fileRating } from '@shared/rating'
import { playKey, THUMB_PICKS, type VideoFile } from '@shared/videoTypes'
import { isPortrait, tileTitle } from '../nocodeView'
import { useApp } from '../store'
import { errMsg, formatBytes } from '../util'
import { formatDuration, needsSubtitle, placeOf, playedLabel, resLabel, useNameHints, useVideos } from '../videos'
import { AssignForm } from './AssignForm'
import { Icon } from './Icon'
import { openMove } from './MoveDialog'
import { NewBadge } from './NewBadge'
import { Rating } from './Rating'

/** picked·onPick·drag: 폴더별 보기의 고르기(Ctrl+클릭)와 끌어 옮기기 (folderDrag.ts). 끌기 처리는 감싼 쪽이 data-tile로 한다 */
export const VideoTile = memo(function VideoTile({
  f,
  editing,
  onEdit,
  picked,
  onPick,
  drag,
}: {
  f: VideoFile
  editing: boolean
  onEdit(id: string | null): void
  picked?: boolean
  onPick?: (id: string) => void
  drag?: boolean
}) {
  const { roots, play, reveal, thumb, isOnline, lastPlay, rate, busy, makeSubtitles, subtitleBusy } = useVideos((v) => ({
    roots: v.roots,
    play: v.play,
    reveal: v.reveal,
    thumb: v.thumbSrc(f),
    isOnline: v.isOnline,
    lastPlay: v.played.get(playKey(f)),
    rate: v.rate,
    busy: v.ratingBusy.has(f.id),
    makeSubtitles: v.makeSubtitles,
    subtitleBusy: v.subtitleBusy,
  }))
  const rating = fileRating(f)
  const place = placeOf(f, roots)
  const online = isOnline(f)
  const [focused, setFocused] = useState(false)
  const hints = useNameHints()
  // 품번이 있는 파일은 이름 그대로 (품번 부분을 떼지 않게)
  const shown = f.code ? null : tileTitle(f, hints)
  const [scenes, setScenes] = useState(false)
  const [scenesBusy, setScenesBusy] = useState(false)
  const { toast } = useApp()
  const pickScene = async (at: number) => {
    setScenesBusy(true)
    try {
      if (!(await window.api.videos.pickThumb(f.id, at))) toast('그 지점의 장면을 만들지 못했습니다')
      else setScenes(false)
    } catch (e) {
      toast(errMsg(e))
    } finally {
      setScenesBusy(false)
    }
  }
  return (
    <article
      className={`tile${online ? '' : ' offline'}${picked ? ' picked' : ''}`}
      data-tile={f.id}
      // 품번 지정 칸이 열려 있으면 끌지 않는다 (끌 수 있는 상자 안의 입력 칸은 마우스로 글자를 고를 수 없다)
      draggable={(drag && !editing) || undefined}
      aria-selected={onPick ? !!picked : undefined}
      title={`${f.name}\n${place}${f.info?.tags.length ? `\n태그: ${f.info.tags.join(', ')}` : ''}\n${online ? '눌러서 재생' : '드라이브가 연결돼 있지 않습니다'}${onPick ? '\nCtrl+클릭: 고르기' : ''}`}
      onClick={(e) => {
        if (onPick && (e.ctrlKey || e.metaKey)) onPick(f.id)
        else if (online) void play(f)
      }}
      onFocus={() => setFocused(true)}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget)) setFocused(false)
      }}
    >
      <div className="tile-thumb">
        {/* 세로 영상은 잘라 채우지 않고 전체를 보인다 */}
        {thumb ? <img src={thumb} alt="" loading="lazy" draggable={false} className={isPortrait(f) ? 'portrait' : undefined} /> : <Icon name="film" size={26} />}
        {f.duration ? <span className="tile-dur">{formatDuration(f.duration)}</span> : null}
        <NewBadge files={[f]} className="tile-new" />
        {f.code && <span className="tile-code">{f.code}</span>}
        {!f.code && f.review && (
          <span className="tile-code review" title="검수 탭에서 확인하세요">
            검수: {f.review.code}
          </span>
        )}
        <div className="tile-actions" style={focused ? { opacity: 1 } : undefined} onClick={(e) => e.stopPropagation()}>
          <button className="icon-btn" title="재생 (Enter)" aria-label={`${f.name} 재생`} disabled={!online} onClick={() => void play(f)}>
            <Icon name="play" size={16} />
          </button>
          <button className="icon-btn" title="폴더 열기" disabled={!online} onClick={() => void reveal(f)}>
            <Icon name="folder" size={16} />
          </button>
          <button className="icon-btn" title="품번 지정" onClick={() => onEdit(editing ? null : f.id)}>
            <Icon name="edit" size={16} />
          </button>
          {!f.dvd && (
            <button className="icon-btn" title="옮기기 (등록한 영상 폴더 안의 다른 폴더로)" disabled={!online} onClick={() => openMove([f], f.name)}>
              <Icon name="move" size={16} />
            </button>
          )}
          {FEATURES.subtitles && needsSubtitle(f) && (
            <button className="icon-btn" title="자막 만들기: AutoSubtitle 창의 대기열로 보냅니다" disabled={!online || subtitleBusy} onClick={() => void makeSubtitles([f.id])}>
              <Icon name="note" size={16} />
            </button>
          )}
          {f.thumb && !f.dvd && (
            <button
              className="icon-btn"
              title="대표 장면 바꾸기: 다른 지점의 장면으로 썸네일을 바꿉니다 (영상 파일은 그대로)"
              disabled={!online}
              onClick={() => setScenes((v) => !v)}
            >
              <Icon name="image" size={16} />
            </button>
          )}
        </div>
        {scenes && (
          <div className="tile-scenes" onClick={(e) => e.stopPropagation()}>
            {THUMB_PICKS.map((at) => (
              <button key={at} className="btn small" disabled={scenesBusy} onClick={() => void pickScene(at)} title={`영상 길이의 ${Math.round(at * 100)}% 지점`}>
                {Math.round(at * 100)}%
              </button>
            ))}
            {scenesBusy && <span className="spinner" />}
          </div>
        )}
      </div>
      <div className="tile-name" title={shown ? f.name : undefined}>
        {f.dvd ? `${f.name} (DVD)` : shown ? shown.title : f.name}
      </div>
      {shown && (shown.channel || shown.copy) && (
        <div className="tile-chips">
          {shown.channel && <span className="tile-channel">{shown.channel}</span>}
          {shown.copy && (
            <span className="tile-copy" title="브라우저가 같은 이름을 다시 받을 때 붙인 번호입니다 (중복일 수 있음)">
              사본 ({shown.copy})
            </span>
          )}
        </div>
      )}
      <div className="tile-meta muted small">
        {[resLabel(f.width, f.height), formatBytes(f.size), f.subs ? `자막 ${f.subs}` : null, new Date(f.mtime).toLocaleDateString('ko-KR')].filter(Boolean).join(' · ')}
        {lastPlay && (
          <span className="tile-played" title={playedLabel(lastPlay)}>
            {' · 본 적 있음'}
          </span>
        )}
      </div>
      {!f.dvd && (online || rating > 0) && (
        <div className="tile-rating" onClick={(e) => e.stopPropagation()}>
          <Rating value={rating} busy={busy} onSet={online ? (n) => void rate([f], n) : undefined} />
        </div>
      )}
      {editing && <AssignForm files={[f]} initial={f.review?.code ?? ''} onDone={() => onEdit(null)} />}
    </article>
  )
})

/** 화면에 보이는 타일의 썸네일을 먼저 만들게 한다 */
export function useRequestThumbs(files: VideoFile[], active: boolean): void {
  const { isOnline } = useVideos()
  const key = files.map((f) => f.id).join(',')
  useEffect(() => {
    if (!active) return
    const ids = files.filter((f) => !f.thumb && isOnline(f)).map((f) => f.id)
    if (ids.length) window.api.videos.requestThumbs(ids).catch(() => {})
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, key])
}
