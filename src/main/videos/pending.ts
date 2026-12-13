// 진행 기록(pendingMove·pendingDedupe)을 곧바로 디스크에 쓰는 도구: 옮기기(move/common.ts)와 중복 정리(dedupe.ts)가 함께 쓴다.
// 진행 기록이 디스크에 남지 않은 채 파일에 손대면, 앱이 도중에 꺼졌을 때 켤 때 되찾지 못한다. 그래서 끝내 못 쓰면 예외로 멈춘다.
import type { VideoCtx } from './context'
import type { VideoState } from './store'

/** 잠깐 기다린다 (진행 기록 저장을 다시 해 볼 때만, 짧게) */
const sleepSync = (ms: number) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms)

/**
 * 진행 기록 key를 p로 바꾸고 곧바로 디스크에 쓴다 (못 쓰면 짧게 몇 번 다시). 끝내 못 쓰면 앞 기록으로 되돌리고 failure 글로 예외:
 * 부르는 쪽은 다음 단계(파일에 손대기)로 가지 않는다. 기록을 지울 때(null)는 실패해도 예외 없이 두었다가 다음 저장에 쓴다
 * (남은 기록은 켤 때 되찾기가 확인한 뒤에만 손댄다).
 */
export function savePending<K extends 'pendingMove' | 'pendingDedupe' | 'dedupeArchives' | 'moveStranded' | 'renames'>(
  ctx: VideoCtx,
  key: K,
  p: VideoState[K],
  failure: string,
): void {
  const prev = ctx.store.state.get()[key]
  ctx.store.state.update((s) => ({ ...s, [key]: p }))
  for (let i = 0; i < 5; i++) {
    if (ctx.store.state.flush()) return
    sleepSync(60 * (i + 1))
  }
  if (p) {
    ctx.store.state.update((s) => ({ ...s, [key]: prev }))
    throw new Error(failure)
  }
}
