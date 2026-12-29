// 뷰어 정보 칸의 "내 파일": 이 품번의 영상 파일 (재생·폴더 열기·옮기기)
import { FEATURES } from '@shared/edition'
import { fileRating } from '@shared/rating'
import type { VideoFile } from '@shared/videoTypes'
import { useRouter } from '../router'
import { useViewerActions } from '../store'
import { formatBytes } from '../util'
import { playbackInfo, workPlayback, dirOf, folderKey, formatDuration, needsSubtitle, placeOf, resLabel, useVideos } from '../videos'
import { Icon } from './Icon'
import { openMove } from './MoveDialog'
import { PendingTrashTag } from './PendingTrash'
import { Rating } from './Rating'
import { PlayHistory } from './PlayHistory'

const HFR_TITLE = '고프레임 재생: mpv 창에서 프레임을 2배(30→60fps)로 만들어 봅니다\n이미 60fps인 영상은 그대로, 4K는 1080p로 줄여 보간합니다'

export function MyFiles({ code }: { code: string }) {
  const { owned, roots, play, playWork, reveal, isOnline, played, rate, ratingBusy, makeSubtitles, subtitleBusy, hfr } = useVideos()
  const { push } = useRouter()
  const { closeViewer } = useViewerActions()
  const mine = owned.get(code)
  if (!mine) return null
  const lastPlay = played.get(code)
  const work = workPlayback(mine, isOnline)
  const playback = playbackInfo(work)
  // 고프레임은 파일 하나씩만 연다 (분할 이어 재생·DVD는 기본 플레이어로)
  const hfrFile = hfr && work.length === 1 && !work[0].dvd ? work[0] : null
  return (
    <section className="my-files">
      <h4>
        <span>내 파일</span>
        {mine.online && (
          <button className="btn small primary my-files-play" title={`${playback.title}\n기본 플레이어로 열기 (P)`} onClick={() => void playWork(code)}>
            <Icon name="play" size={14} fill /> <span className="own-play-label">{playback.text}</span>
          </button>
        )}
        {hfrFile && (
          <button className="btn small" title={HFR_TITLE} onClick={() => void play(hfrFile, undefined, true)}>
            <Icon name="sparkle" size={14} /> 고프레임
          </button>
        )}
        {mine.online && (
          <button className="btn small" title="이 작품의 내 파일을 다른 폴더로 옮깁니다 (잘라내기, 등록한 영상 폴더 안으로)" onClick={() => openMove(mine.files, code)}>
            <Icon name="move" size={14} /> 옮기기
          </button>
        )}
      </h4>
      {lastPlay && <PlayHistory key={code} code={code} entry={lastPlay} />}
      <ul>
        {mine.files.map((f: VideoFile) => {
          const online = isOnline(f)
          return (
            <li key={f.id} className={online ? '' : 'offline'}>
              <div className="mf-name" title={f.name}>
                {f.part ? <em className="mf-part">{f.part}부</em> : null}
                {resLabel(f.width, f.height) && (
                  <em className="mf-res" title={`${f.width}×${f.height}${f.codec ? ` · ${f.codec}` : ''}`}>
                    {resLabel(f.width, f.height)}
                  </em>
                )}
                {f.name}
              </div>
              <div className="mf-meta muted small">
                <button
                  className="link mf-place"
                  title="내 영상의 폴더별 보기로 이 폴더 열기"
                  onClick={() => {
                    closeViewer()
                    push({ name: 'videos', tab: 'browse', folder: folderKey(f.root, dirOf(f)) })
                  }}
                >
                  {placeOf(f, roots)}
                </button>
                {[formatBytes(f.size), formatDuration(f.duration), f.subs ? `자막 ${f.subs}` : null]
                  .filter(Boolean)
                  .map((s) => ` · ${s}`)
                  .join('')}
                <PendingTrashTag id={f.id} />
              </div>
              <div className="mf-btns">
                {f.dvd ? <Rating value={fileRating(f)} /> : <Rating value={fileRating(f)} busy={ratingBusy.has(f.id)} onSet={online ? (n) => void rate([f], n) : undefined} />}
                <button
                  className="icon-btn tiny"
                  title={online ? playbackInfo([f], true).title : '드라이브가 연결돼 있지 않습니다'}
                  disabled={!online}
                  onClick={() => void play(f)}
                >
                  <Icon name="play" size={14} />
                </button>
                {hfr && !f.dvd && (
                  <button className="icon-btn tiny" title={online ? HFR_TITLE : '드라이브가 연결돼 있지 않습니다'} disabled={!online} onClick={() => void play(f, undefined, true)}>
                    <Icon name="sparkle" size={14} />
                  </button>
                )}
                <button className="icon-btn tiny" title="폴더 열기" disabled={!online} onClick={() => void reveal(f)}>
                  <Icon name="folder" size={14} />
                </button>
                {!f.dvd && (
                  <button className="icon-btn tiny" title={online ? '이 파일 옮기기' : '드라이브가 연결돼 있지 않습니다'} disabled={!online} onClick={() => openMove([f], f.name)}>
                    <Icon name="move" size={14} />
                  </button>
                )}
                {FEATURES.subtitles && needsSubtitle(f) && (
                  <button
                    className="icon-btn tiny"
                    title={online ? '자막 만들기: AutoSubtitle 창의 대기열로 보냅니다' : '드라이브가 연결돼 있지 않습니다'}
                    disabled={!online || subtitleBusy}
                    onClick={() => void makeSubtitles([f.id])}
                  >
                    <Icon name="note" size={14} />
                  </button>
                )}
              </div>
            </li>
          )
        })}
      </ul>
      {!mine.online && <p className="muted small">{[...new Set(mine.files.map((f) => roots.get(f.root)?.label))].join(', ')}을(를) 연결하면 재생할 수 있습니다.</p>}
    </section>
  )
}
