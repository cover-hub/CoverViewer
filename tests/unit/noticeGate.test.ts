// 켤 때 알림을 언제 가져갈지 (noticeGate.ts): PIN 잠금 화면이 덮은 동안에는 가져가지 않고, 풀린 뒤 한 번만.
import { describe, expect, it } from 'vitest'
import { shouldTakeNotices } from '../../src/renderer/src/noticeGate'

describe('켤 때 알림 가져오기 시점', () => {
  it('잠겨 있으면 가져가지 않는다 (잠금 화면 뒤에서 toast가 사라지지 않게)', () => {
    expect(shouldTakeNotices(true, false)).toBe(false)
  })

  it('잠금이 풀렸고 아직 안 가져갔으면 가져간다', () => {
    expect(shouldTakeNotices(false, false)).toBe(true)
  })

  it('이미 가져갔으면 다시 가져가지 않는다 (StrictMode 둘째 실행·다시 잠겼다 풀림)', () => {
    expect(shouldTakeNotices(false, true)).toBe(false)
    expect(shouldTakeNotices(true, true)).toBe(false)
  })

  it('효과가 도는 순서대로: 잠금 중 두 번(StrictMode) → 풀림 → 다시 잠겼다 풀려도 가져가기는 한 번뿐', () => {
    let taken = false
    let takes = 0
    // 컴포넌트의 효과와 같은 모양: 가져가야 하면 표시를 하고 가져간다
    const run = (locked: boolean) => {
      if (!shouldTakeNotices(locked, taken)) return
      taken = true
      takes++
    }
    run(true)
    run(true)
    expect(takes).toBe(0)
    run(false)
    run(false)
    expect(takes).toBe(1)
    run(true)
    run(false)
    expect(takes).toBe(1)
  })
})
