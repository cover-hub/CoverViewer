// 창 크기를 저장한 값에 맞추는 순수 계산 (electron을 가져오지 않아 테스트가 돌린다).
// 배경: Windows에서 화면 배율이 1.0이 아닐 때(예: 120%) Electron의 getBounds ↔ BrowserWindow 생성 크기·setBounds가
// 한 바퀴 돌 때마다 가로·세로가 몇 px씩 커진다 (창 테두리 크기를 두 번 더하는 반올림). 저장한 크기를 그대로 넘기면 켤 때마다 창이 커진다.
export interface Rect {
  x: number
  y: number
  width: number
  height: number
}

/** 이 크기 차이(px) 안이면 같은 크기로 본다: 반올림 오차라 저장한 값을 바꾸지 않는다. */
export const SIZE_TOLERANCE = 2

export function sameSize(a: Rect, b: Rect, tolerance = SIZE_TOLERANCE): boolean {
  return Math.abs(a.width - b.width) <= tolerance && Math.abs(a.height - b.height) <= tolerance
}

/**
 * `apply`(setBounds 뒤 getBounds)가 돌려준 크기가 `want`와 같아질 때까지 차이만큼 빼서 다시 요청한다.
 * 반올림 때문에 딱 맞출 수 없는 크기도 있어서(1200 → 1199 또는 1201) 가장 가까웠던 요청으로 마지막에 되돌려 두고, 그때 크기를 돌려준다.
 */
export function fitBounds(want: Rect, apply: (ask: Rect) => Rect, tries = 5): Rect {
  let ask: Rect = { ...want }
  let best: { ask: Rect; got: Rect; err: number } | null = null
  let last: Rect = ask
  for (let i = 0; i < tries; i++) {
    const got = apply(ask)
    last = ask
    const dw = got.width - want.width
    const dh = got.height - want.height
    const err = Math.abs(dw) + Math.abs(dh)
    if (!best || err < best.err) best = { ask, got, err }
    if (err === 0) break
    ask = { ...ask, width: ask.width - dw, height: ask.height - dh }
  }
  // tries가 1 이상이라 best는 있다
  const b = best as { ask: Rect; got: Rect; err: number }
  if (b.ask !== last) apply(b.ask)
  return b.got
}
