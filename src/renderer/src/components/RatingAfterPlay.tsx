// 평점 변경 또는 대기 저장이 끝나면 닫는다. 실패·확인 취소는 같은 알림에서 다시 할 수 있다.
import { useRef, useState } from 'react'
import { fileRating } from '@shared/rating'
import { afterPlayFile } from '../ratingAfterPlay'
import { useApp } from '../store'
import { useVideos } from '../videos'
import { Icon } from './Icon'
import { Rating } from './Rating'

export function RatingAfterPlay() {
  const { locked } = useApp()
  const { ratingPrompt: prompt, listing, ratePrompt, dismissRatingPrompt, ratingBusy } = useVideos()
  const [busy, setBusy] = useState(false)
  const saving = useRef(false)
  if (!prompt || locked) return null
  const current = afterPlayFile(prompt.file, listing?.files ?? [])
  const blocked = busy || (!!current && ratingBusy.has(current.id))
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
  return (
    <aside className="rating-after-play" aria-label="방금 본 작품 평점" role="status">
      <div className="rating-after-play-head">
        <strong>방금 본 작품</strong>
        <button className="icon-btn" title="평점 알림 닫기" aria-label="평점 알림 닫기" disabled={busy} onClick={() => dismissRatingPrompt(prompt.token)}>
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
      {prompt.error && <p className="err small">{prompt.error}</p>}
      <p className="muted small">재생·공유 중이면 기다렸다 자동으로 바꿉니다. 결과는 로그 탭에 남고, 앱을 다시 켜도 이어 기다립니다.</p>
    </aside>
  )
}
