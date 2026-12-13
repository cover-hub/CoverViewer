// 길이 검사 예외는 videos.json에만 남긴다. 영상 파일에는 손대지 않는다.
import type { VideoCtx } from './context'

export function setLengthOk(ctx: VideoCtx, signature: string, on: boolean): void {
  if (!signature || signature.length > 20_000) throw new Error('길이 검사 표시가 올바르지 않습니다')
  const before = ctx.store.state.get()
  if (before.lengthOk.includes(signature) === on) return
  const rest = before.lengthOk.filter((s) => s !== signature)
  if (on && rest.length >= 5000) throw new Error('정상 표시는 5,000개까지 기억할 수 있습니다')
  ctx.store.state.set({ ...before, lengthOk: on ? [signature, ...rest] : rest })
  // 백신·동기화가 기록 파일을 잠깐 잡을 수 있어 짧게 다시 저장한다.
  for (let i = 0; i < 3; i++) {
    if (ctx.store.state.flush()) {
      ctx.changed()
      return
    }
    if (i < 2) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 60)
  }
  ctx.store.state.set(before)
  throw new Error('정상 표시를 저장하지 못했습니다. 다시 시도하세요')
}
