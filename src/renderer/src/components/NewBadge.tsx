// "새로 들어옴" 배지 (표지 카드·영상 타일). 하루(NEW_BADGE_MS)가 지나면 다시 그리지 않아도 사라진다.
// 거친 시계(clock.ts)를 읽는 것은 이 컴포넌트뿐이고, 카드·타일은 읽지 않는다: 시계가 칸을 넘길 때 판단이 뒤집힌 배지만 다시 그려진다.
import type { VideoFile } from '@shared/videoTypes'
import { useAnyFresh } from '../clock'
import { NEW_BADGE_MS } from '../videoFormat'

export function NewBadge({ files, className }: { files: readonly VideoFile[]; className: string }) {
  const fresh = useAnyFresh(files, NEW_BADGE_MS)
  if (!fresh) return null
  return (
    <span className={className} title="하루 안에 새로 들어온 영상">
      새로 들어옴
    </span>
  )
}
