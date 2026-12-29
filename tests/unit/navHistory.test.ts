// 뒤로·앞으로 가기 이력 (화면 이동의 묶음마다 쌓기, 뷰어의 비슷한 작품 고리)
import { describe, expect, it } from 'vitest'
import {
  linkedBack,
  linkedForward,
  linkedPush,
  navBack,
  navForward,
  navPush,
  navReset,
  openBack,
  openForward,
  relocateViewers,
  viewerCodes,
  type NavStack,
  type OpenNav,
} from '../../src/renderer/src/navHistory'

const nav = (stack: string[], forward: string[] = []): NavStack<string> => ({ stack, forward })

describe('화면 이동 이력 (묶음마다)', () => {
  it('뒤로 간 화면을 앞으로 가기로 차례대로 다시 연다', () => {
    let n = nav(['홈', 'A', 'B', 'C'])
    n = navBack(navBack(n))
    expect(n).toEqual(nav(['홈', 'A'], ['B', 'C']))
    n = navForward(n)
    expect(n).toEqual(nav(['홈', 'A', 'B'], ['C']))
    n = navForward(n)
    expect(n).toEqual(nav(['홈', 'A', 'B', 'C']))
    // 더 갈 곳이 없으면 그대로 (같은 것을 돌려준다: 다시 그리지 않게)
    expect(navForward(n)).toBe(n)
  })

  it('첫 화면에서 뒤로는 그대로 (앞으로 목록도 그대로)', () => {
    const n = nav(['홈'], ['A'])
    expect(navBack(n)).toBe(n)
  })

  it('새로 이동하면 앞으로 목록을 비운다', () => {
    const n = navBack(nav(['홈', 'A', 'B']))
    expect(navPush(n, 'X', 10)).toEqual(nav(['홈', 'A', 'X']))
    // 옆 메뉴에서 같은 묶음을 다시 누르면 첫 화면으로, 앞으로 목록도 비운다
    expect(navReset(n)).toEqual(nav(['홈']))
  })

  it('쌓기가 넘치면 첫 화면은 남기고 오래된 것부터 버린다. 뒤로·앞으로를 오가도 화면 수는 늘지 않는다', () => {
    let n = nav(['홈'])
    for (const s of ['A', 'B', 'C', 'D']) n = navPush(n, s, 4)
    expect(n).toEqual(nav(['홈', 'B', 'C', 'D']))
    n = navBack(navBack(navBack(navBack(n))))
    expect(n).toEqual(nav(['홈'], ['B', 'C', 'D']))
    n = navForward(navForward(navForward(navForward(n))))
    expect(n).toEqual(nav(['홈', 'B', 'C', 'D']))
  })
})

interface V {
  code: string
  back?: V
  forward?: V
}

describe('뷰어 이력 (비슷한 작품 고리)', () => {
  const a: V = { code: 'A' }

  it('비슷한 작품으로 넘어간 뒤 뒤로·앞으로를 오간다', () => {
    const b = linkedPush(a, { code: 'B' })
    const c = linkedPush(b, { code: 'C' })
    const b2 = linkedBack(c)!
    expect(b2.code).toBe('B')
    expect(b2.forward?.code).toBe('C')
    const a2 = linkedBack(b2)!
    expect(a2).toEqual({ code: 'A', forward: { code: 'B', forward: { code: 'C' } } })
    // 앞 상태가 없으면 null (뷰어는 닫힌다)
    expect(linkedBack(a2)).toBeNull()
    const b3 = linkedForward(a2)!
    expect(b3.code).toBe('B')
    expect(b3.back).toEqual({ code: 'A' })
    const c3 = linkedForward(b3)!
    expect(c3).toEqual({ code: 'C', back: { code: 'B', back: { code: 'A' } } })
    expect(linkedForward(c3)).toBeNull()
  })

  it('뒤로 간 뒤 다른 작품으로 넘어가면 앞으로 갈 곳은 버린다', () => {
    const a2 = linkedBack(linkedPush(a, { code: 'B' }))!
    const d = linkedPush(a2, { code: 'D' })
    expect(d).toEqual({ code: 'D', back: { code: 'A' } })
    expect(linkedForward(d)).toBeNull()
  })

  it('뒤로 가기로 닫은 뷰어는 앞으로 가기로 다시 연다 (열린 뷰어는 그 고리 안에서만)', () => {
    let n: OpenNav<V> = { open: linkedPush(a, { code: 'B' }), closed: null }
    n = openBack(n)
    expect(n.open?.code).toBe('A')
    n = openBack(n)
    expect(n).toEqual({ open: null, closed: { code: 'A', forward: { code: 'B' } } })
    // 닫힌 채로 뒤로는 그대로
    expect(openBack(n)).toBe(n)
    n = openForward(n)
    expect(n).toEqual({ open: { code: 'A', forward: { code: 'B' } }, closed: null })
    n = openForward(n)
    expect(n).toEqual({ open: { code: 'B', back: { code: 'A' } }, closed: null })
    // 열려 있고 더 갈 곳이 없으면 그대로 (뒤 화면으로 넘기지 않는다)
    expect(openForward(n)).toBe(n)
    // 닫혀 있고 다시 열 것도 없으면 그대로
    const none: OpenNav<V> = { open: null, closed: null }
    expect(openForward(none)).toBe(none)
  })
})

describe('작품 데이터를 바꾼 뒤의 뷰어 (relocateViewers)', () => {
  interface W {
    id: number | null
    code: string
    title?: string
  }
  interface V {
    items: W[]
    index: number
    back?: V
    forward?: V
  }
  const w = (id: number | null, code: string): W => ({ id, code })
  const nav: OpenNav<V> = {
    open: {
      items: [w(1, 'A-1'), w(2, 'B-2')],
      index: 1,
      back: { items: [w(3, 'C-3')], index: 0, back: { items: [w(4, 'D-4')], index: 0 } },
      forward: { items: [w(1, 'A-1')], index: 0 },
    },
    closed: { items: [w(5, 'E-5'), w(null, 'F-6')], index: 0 },
  }

  it('뒤로·앞으로 고리와 닫은 뷰어의 품번까지 겹치지 않게 모은다', () => {
    expect(viewerCodes(nav).sort()).toEqual(['A-1', 'B-2', 'C-3', 'D-4', 'E-5', 'F-6'])
    expect(viewerCodes<V>({ open: null, closed: null })).toEqual([])
  })

  it('고리 전체의 번호를 품번으로 바꾸고, 새 데이터에 없는 작품은 번호를 비운다', () => {
    const found = new Map(['A-1', 'B-2', 'C-3', 'D-4', 'F-6'].map((code, i) => [code, { id: 11 + i, code, title: '새' }]))
    const next = relocateViewers<W, V>(nav, new Set(viewerCodes(nav)), found)
    expect(next.open).toMatchObject({ index: 1, items: [{ id: 11 }, { id: 12 }], back: { items: [{ id: 13 }], back: { items: [{ id: 14 }] } }, forward: { items: [{ id: 11 }] } })
    expect(next.closed!.items).toEqual([w(null, 'E-5'), { id: 15, code: 'F-6', title: '새' }])
  })

  it('묻지 않은 품번(기다리는 사이 이어 붙인 쪽)은 그대로 두고, 바뀐 것이 없으면 받은 객체 그대로', () => {
    const next = relocateViewers<W, V>(nav, new Set(['A-1']), new Map([['A-1', w(9, 'A-1')]]))
    expect(next.open!.items).toEqual([w(9, 'A-1'), w(2, 'B-2')])
    expect(next.open!.back).toBe(nav.open!.back)
    expect(next.closed).toBe(nav.closed)
    expect(relocateViewers<W, V>(nav, new Set(['A-1']), new Map([['A-1', w(1, 'A-1')]]))).toBe(nav)
  })
})
