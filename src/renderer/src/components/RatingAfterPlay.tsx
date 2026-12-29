// 평점 변경·대기 저장 또는 파일·자막 휴지통 보내기가 끝나면 닫는다. 실패·확인 취소는 같은 알림에서 다시 할 수 있다.
// "배우 폴더로 옮기기"는 옮기기 창을 열기만 한다 (계획과 확인은 그 창이 한다). 옮긴 뒤에도 알림은 남아 새 자리의 파일에 평점을 매긴다.
import { useMemo, useRef, useState } from 'react'
import { fileRating } from '@shared/rating'
import type { MoveEntry, VideoFile } from '@shared/videoTypes'
import { actressDestFor } from '../actressFolders'
import { destLabel } from '../moveHelpers'
import { afterPlayFile } from '../ratingAfterPlay'
import { useApp } from '../store'
import { useActressFolders, useVideos } from '../videos'
import { Icon } from './Icon'
import { openMove } from './MoveDialog'
import { Rating } from './Rating'

/** 그 작품 배우의 배우 폴더가 있고 아직 그 안에 없을 때만 보인다. 알림이 떠 있을 때만 배우 폴더를 찾도록 따로 둔다 */
function MoveToActress({ file, disabled, onMoved }: { file: VideoFile; disabled: boolean; onMoved(entry: MoveEntry): void }) {
  const { roots } = useVideos()
  const { folders, summaries } = useActressFolders(true)
  const to = useMemo(() => actressDestFor(file, folders, summaries, (root) => !!roots.get(root)?.online), [file, folders, summaries, roots])
  if (!to) return null
  return (
    <button
      className="btn small"
      disabled={disabled}
      title={`${destLabel(to.dest, roots)}\n옮기기 창을 엽니다 (옮길 곳을 바꿀 수 있고, 옮기기 전에 한 번 더 묻습니다)`}
      onClick={() => openMove([file], file.name, to.dest, onMoved)}
    >
      <Icon name="move" size={14} /> 배우 폴더로 옮기기
    </button>
  )
}

export function RatingAfterPlay() {
  const { locked } = useApp()
  const { ratingPrompt: prompt, listing, ratePrompt, trashPrompt, movedPrompt, dismissRatingPrompt, ratingBusy, trashBusy } = useVideos()
  const [busy, setBusy] = useState(false)
  const saving = useRef(false)
  if (!prompt || locked) return null
  const current = afterPlayFile(prompt.file, listing?.files ?? [])
  const blocked = busy || trashBusy || (!!current && ratingBusy.has(current.id))
  const set = async (n: number) => {
    if (saving.current || blocked) return
    saving.current = true
    setBusy(true)
    try {
      await ratePrompt(prompt, n)
    } finally {
      saving.current = false
      setBusy(false)
    }
  }
  const trash = async () => {
    if (saving.current || blocked) return
    saving.current = true
    setBusy(true)
    try {
      await trashPrompt(prompt)
    } finally {
      saving.current = false
      setBusy(false)
    }
  }
  return (
    <aside className="rating-after-play" aria-label="방금 본 작품 평점·삭제" role="status">
      <div className="rating-after-play-head">
        <strong>방금 본 작품</strong>
        <button className="icon-btn" title="알림 닫기" aria-label="평점 알림 닫기" disabled={busy || trashBusy} onClick={() => dismissRatingPrompt(prompt.token)}>
          <Icon name="close" size={16} />
        </button>
      </div>
      {prompt.file.code && <b>{prompt.file.code}</b>}
      <span className="rating-after-play-file" title={current?.name ?? prompt.file.name}>
        {current?.name ?? prompt.file.name}
      </span>
      <div className="rating-after-play-actions">
        <span>내 평점</span>
        <Rating value={fileRating(current ?? prompt.file)} busy={blocked} onSet={(n) => void set(n)} />
        <button className="btn small ghost" disabled={blocked} onClick={() => void set(0)}>
          지우기
        </button>
      </div>
      <div className="rating-after-play-actions">
        <button
          className="btn small danger"
          disabled={blocked}
          onClick={() => void trash()}
          title="방금 본 영상 파일과 같은 이름 자막을 윈도우 휴지통으로 보냅니다 (영구 삭제 없음, 보내기 전에 한 번 더 묻습니다)"
        >
          <Icon name="trash" size={14} /> {trashBusy ? '보내는 중…' : '파일·자막 휴지통으로'}
        </button>
        {current?.code && <MoveToActress file={current} disabled={blocked} onMoved={(entry) => movedPrompt(prompt.token, entry)} />}
      </div>
      {prompt.error && <p className="err small">{prompt.error}</p>}
      <p className="muted small">
        재생·공유 중이면 기다렸다 자동으로 처리합니다(평점·휴지통). 앱을 다시 켜도 이어 기다리고, 결과는 로그 탭에 남습니다. 휴지통 예약은 내 영상에서 취소합니다.
      </p>
    </aside>
  )
}
