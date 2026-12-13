// "품번 이름으로" 단추: 고른 폴더(하위 폴더 포함) 또는 모든 영상 폴더의 영상 이름을 정식 품번으로 바꾼다 (소유자 결정 2026-10-17).
// 미리 보기 → 확인 → (qBittorrent 저장 폴더 추가 확인) → 실행의 흐름과 글은 순수 모듈 codeNameView.ts에 있다. 파일 작업은 main(videos/codeNames.ts)만 한다.
import { useEffect, useRef, useState } from 'react'
import type { CodeNameTarget } from '@shared/videoTypes'
import { codeNameProgressText, codeNameRowsText, runCodeNameFlow } from '../codeNameView'
import { useConfirm } from '../confirm'
import { useApp } from '../store'
import { Icon } from './Icon'

export function CodeNameButton({ target, disabled, title }: { target: CodeNameTarget; disabled?: boolean; title?: string }) {
  const { toast, settings } = useApp()
  const confirm = useConfirm()
  const [busy, setBusy] = useState(false)
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null)
  const running = useRef(false)

  // 진행 알림은 모든 단추에 오므로, 이 단추가 실행한 동안만 보인다
  useEffect(() => {
    if (!busy) return
    return window.api.videos.onCodeNameProgress((p) => {
      if (running.current) setProgress(p)
    })
  }, [busy])

  const start = async () => {
    if (running.current) return
    running.current = true
    setBusy(true)
    try {
      await runCodeNameFlow(target, {
        qbitConfirm: settings.qbitConfirm,
        plan: (t) => window.api.videos.codeNamePlan(t),
        confirm: (text, plan) => confirm(text, undefined, plan ? { label: `전체 목록 보기 (${plan.total.toLocaleString()}개)`, text: codeNameRowsText(plan) } : undefined),
        run: (req) => window.api.videos.codeNames(req),
        toast,
      })
    } finally {
      running.current = false
      setBusy(false)
      setProgress(null)
    }
  }

  return (
    <button
      className="btn small"
      disabled={disabled || busy}
      title={
        title ??
        '이 폴더(하위 폴더 포함)의 영상 이름을 정식 품번으로 바꿉니다 (판본 꼬리표·평점 ㅁ·분할 표시·확장자·자막 꼬리는 그대로). 먼저 바꿀 수와 전체 목록을 보여 주고 묻습니다. 되돌리기 기록에서 되돌릴 수 있습니다'
      }
      onClick={() => void start()}
    >
      <Icon name="edit" size={14} /> {progress ? codeNameProgressText(progress.done, progress.total) : busy ? '확인하는 중…' : '품번 이름으로'}
    </button>
  )
}
