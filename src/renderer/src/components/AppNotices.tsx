// 켤 때 main이 모아 둔 알림(읽지 못해 기본값으로 시작한 기록 파일 등)을 한 번 가져와 화면 알림(toast)으로 보인다.
// 글은 main이 만든다 (main/startupNotices.ts, 테스트가 있다). 여기서는 받은 글을 그대로 보이고, 로그 폴더를 여는 단추만 붙인다
// (설정 › 정보의 "로그 폴더 열기"와 같은 app.openFolder('logs')). 내 영상의 켤 때 알림은 MoveDialog.tsx의 MoveNotices가 따로 보인다.
// PIN을 켜 두면 잠금 화면이 덮은 채 시작하므로 잠금이 풀린 뒤에 가져온다 (noticeGate.ts).
import { useEffect, useRef } from 'react'
import { shouldTakeNotices } from '../noticeGate'
import { useApp } from '../store'

const api = window.api.app

/** 읽지 못한 기록처럼 놓치면 안 되는 알림이라 보통 알림(3~6초)보다 오래 둔다 */
const NOTICE_MS = 15_000

export function AppNotices() {
  const { toast, locked } = useApp()
  const taken = useRef(false)
  useEffect(() => {
    if (!shouldTakeNotices(locked, taken.current)) return
    // 가져가기는 main에서 한 번뿐이다. 개발 모드(StrictMode)는 효과를 두 번 돌리는데, ref가 남아 둘째 실행은 건너뛰고
    // 처음에 가져간 알림은 되돌림(cleanup)에서 막지 않아 버리지 않는다
    taken.current = true
    api.takeNotices().then(
      (notes) => {
        for (const n of notes) toast(n, { label: '로그 폴더 열기', run: () => void api.openFolder('logs') }, NOTICE_MS)
      },
      () => {},
    )
  }, [locked, toast])
  return null
}
