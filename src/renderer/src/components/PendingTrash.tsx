// 휴지통 예약: 재생·공유 중이라 기다렸다 휴지통으로 보낼 파일을 보이고 취소한다 (내 영상 위쪽의 목록, 뷰어 "내 파일"의 표시).
import { useState } from 'react'
import { useApp } from '../store'
import { errMsg, relativeTime } from '../util'
import { useVideos } from '../videos'
import { Icon } from './Icon'

function useCancelTrash() {
  const { toast } = useApp()
  const [busy, setBusy] = useState(false)
  const cancel = async (ids: string[]) => {
    if (busy) return
    setBusy(true)
    try {
      const n = await window.api.videos.cancelTrash(ids)
      toast(n ? `휴지통 예약 ${n}개를 취소했습니다. 파일은 그대로입니다` : '취소할 예약이 없습니다 (이미 끝났습니다)')
    } catch (e) {
      toast(errMsg(e))
    } finally {
      setBusy(false)
    }
  }
  return { busy, cancel }
}

export function PendingTrash() {
  const { listing } = useVideos()
  const { busy, cancel } = useCancelTrash()
  const list = listing?.pendingTrash ?? []
  if (!list.length) return null
  return (
    <section className="pending-trash" aria-label="휴지통 예약">
      <p>
        <Icon name="trash" size={14} /> 재생·공유가 끝나면 윈도우 휴지통으로 보낼 파일 {list.length.toLocaleString()}개
        {list.length > 1 && (
          <button className="btn small" disabled={busy} onClick={() => void cancel(list.map((x) => x.id))}>
            모두 취소
          </button>
        )}
      </p>
      <ul>
        {list.map((x) => (
          <li key={x.id}>
            <span className="pt-name" title={x.path}>
              {x.name}
            </span>
            <span className="muted small">{relativeTime(x.at)} 예약</span>
            <button className="btn small" disabled={busy} onClick={() => void cancel([x.id])}>
              예약 취소
            </button>
          </li>
        ))}
      </ul>
    </section>
  )
}

export function PendingTrashTag({ id }: { id: string }) {
  const { listing } = useVideos()
  const { busy, cancel } = useCancelTrash()
  if (!listing?.pendingTrash?.some((x) => x.id === id)) return null
  return (
    <>
      {' · '}
      <span className="pt-tag" title="재생·공유가 끝나면 윈도우 휴지통으로 보냅니다">
        휴지통 예약
      </span>{' '}
      <button className="link" disabled={busy} onClick={() => void cancel([id])}>
        예약 취소
      </button>
    </>
  )
}
