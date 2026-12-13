// 창 크기 맞추기: 배율이 1.0이 아닐 때 setBounds ↔ getBounds가 어긋나도 켤 때마다 커지지 않는다.
import { describe, expect, it } from 'vitest'
import { fitBounds, sameSize, type Rect } from '../../src/main/windowFit'

/** 배율 1.2 모니터를 흉내 낸다: 물리 픽셀로 반올림하고 테두리 몫 2px이 더해져 돌아온다 (실제로 1200x800 요청이 1208x807이 된다). */
function fakeWindow(scale: number) {
  return (ask: Rect): Rect => {
    const grow = (v: number) => Math.round(Math.round(v * scale) / scale) + 2
    return { x: ask.x, y: ask.y, width: grow(ask.width), height: grow(ask.height) }
  }
}

describe('fitBounds', () => {
  it('딱 맞는 창은 한 번에 끝낸다', () => {
    const calls: Rect[] = []
    const got = fitBounds({ x: 1, y: 2, width: 1200, height: 800 }, (a) => (calls.push(a), a))
    expect(got).toEqual({ x: 1, y: 2, width: 1200, height: 800 })
    expect(calls).toHaveLength(1)
  })

  it('요청보다 크게 돌아오면 차이만큼 줄여 다시 요청하고 크기를 맞춘다', () => {
    const calls: Rect[] = []
    const got = fitBounds({ x: 0, y: 0, width: 1200, height: 800 }, (a) => {
      calls.push(a)
      return { ...a, width: a.width + 2, height: a.height + 2 }
    })
    expect(got.width).toBe(1200)
    expect(got.height).toBe(800)
    expect(calls.at(-1)).toMatchObject({ width: 1198, height: 798 })
  })

  it('맞출 수 없는 크기는 가장 가까웠던 요청으로 돌려 두고, 되풀이해도 커지지 않는다', () => {
    // 1200 요청은 1202, 1198 요청은 1199, 1199 요청은 1201 ... 처럼 건너뛰는 창
    const table: Record<number, number> = { 1200: 1202, 1198: 1199, 1197: 1199, 1196: 1198 }
    const win = (a: Rect): Rect => ({ ...a, width: table[a.width] ?? a.width + 3, height: a.height })
    let want: Rect = { x: 0, y: 0, width: 1200, height: 800 }
    for (let i = 0; i < 5; i++) {
      const got = fitBounds(want, win)
      expect(Math.abs(got.width - 1200)).toBeLessThanOrEqual(1)
      // 저장 값은 그대로 두므로 다음 켜기도 같은 요청으로 시작한다
      want = { x: 0, y: 0, width: 1200, height: 800 }
    }
  })

  it('마지막 요청이 최선이 아니면 최선의 요청을 한 번 더 건다', () => {
    const seq = [5, 1, 3, 4, 6]
    let n = 0
    const asks: Rect[] = []
    fitBounds({ x: 0, y: 0, width: 100, height: 100 }, (a) => {
      asks.push(a)
      return { ...a, width: 100 + (seq[n++] ?? 9), height: 100 }
    })
    // 두 번째 시도(오차 1)가 최선이었으므로 마지막에 그 요청을 다시 건다
    expect(asks.at(-1)).toEqual(asks[1])
  })

  it('배율 1.2 흉내 창을 여러 번 켜도 크기가 늘지 않는다', () => {
    const saved: Rect = { x: 100, y: 100, width: 1200, height: 800 }
    for (let boot = 0; boot < 5; boot++) {
      const got = fitBounds(saved, fakeWindow(1.2))
      expect(Math.abs(got.width - saved.width)).toBeLessThanOrEqual(2)
      expect(Math.abs(got.height - saved.height)).toBeLessThanOrEqual(2)
    }
  })
})

describe('sameSize', () => {
  it('반올림 오차 안이면 같은 크기', () => {
    const a = { x: 0, y: 0, width: 1200, height: 800 }
    expect(sameSize(a, { ...a, width: 1202, height: 799 })).toBe(true)
    expect(sameSize(a, { ...a, width: 1210 })).toBe(false)
  })
})
