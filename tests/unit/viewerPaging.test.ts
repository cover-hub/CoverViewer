import { describe, expect, it, vi } from 'vitest'
import { emptySummary } from '../../src/renderer/src/videoFormat'
import { codePaging, datedPaging, followViewerItems, orderedWorks, toViewerPaging } from '../../src/renderer/src/viewerPaging'
import { mergePage, pageToLoad } from '../../src/renderer/src/viewerLogic'
import { extendViewerPages, viewerPage } from '../../src/renderer/src/tabStateView'

const w = emptySummary

describe('다른 화면의 뷰어 목록', () => {
  it('조회 응답이 뒤섞이거나 품번이 없어도 화면의 순서·개수를 유지한다', () => {
    const found = [w('C'), { ...w('A'), titleJa: '찾은 작품' }]
    expect(orderedWorks(['A', 'B', 'C'], found)).toEqual([found[1], w('B'), found[0]])
  })

  it('연 시점의 목록과 쪽 크기를 고정하고 요청한 쪽의 요약만 읽는다', async () => {
    const codes = ['A', 'B', 'C', 'D', 'E']
    const load = vi.fn(async (codes: string[]) => codes.toReversed().map(w))
    const close = vi.fn()
    const paging = codePaging(codes, 2, 2, load, close)
    codes.reverse()
    expect(load).not.toHaveBeenCalled()
    expect(paging.pages).toBe(3)
    expect((await paging.load(3)).map((x) => x.code)).toEqual(['E'])
    expect(load).toHaveBeenCalledExactlyOnceWith(['E'])
    expect(close).not.toHaveBeenCalled()
  })

  it('중간 쪽에서 앞뒤를 붙인 뒤 닫으면 보던 작품의 실제 쪽을 찾는다', async () => {
    const p = codePaging(['A', 'B', 'C', 'D', 'E'], 2, 2, async (codes) => codes.map(w), vi.fn())
    const items = [w('C'), w('D')]
    const paging = toViewerPaging(p, items)
    const prev = { page: 1, dir: 'prev' } as const
    const incoming = await paging.load(1)
    const merged = mergePage(items, 0, paging, prev, incoming)
    const byCode = extendViewerPages(paging.pageByCode, incoming, 1)
    expect(merged.items[merged.index].code).toBe('C')
    expect(viewerPage(merged.items, 0, byCode)).toBe(1)
    expect(viewerPage(merged.items, merged.index, byCode)).toBe(2)
    expect(pageToLoad(merged.items.length - 1, merged.items.length, merged.span)).toEqual({ page: 3, dir: 'next' })
  })

  it('조회 실패는 빈 쪽으로 처리하지 않고 다시 요청할 수 있다', async () => {
    const load = vi
      .fn()
      .mockRejectedValueOnce(new Error('시험 실패'))
      .mockResolvedValue([w('B')])
    const p = codePaging(['A', 'B'], 1, 1, load, vi.fn())
    await expect(p.load(2)).rejects.toThrow('시험 실패')
    expect(await p.load(2)).toEqual([w('B')])
  })

  it('팔로우는 보이는 묶음 순서대로 이어 보고 겹친 작품은 한 번만 넣는다', () => {
    expect(followViewerItems([{ items: [w('C'), w('A')] }, { items: [w('A'), w('B')] }]).map((i) => i.code)).toEqual(['C', 'A', 'B'])
    expect(followViewerItems([])).toEqual([])
  })
})

describe('비슷한 작품의 현재 둘레와 바깥 구간', () => {
  it.each([
    [0, 48, 130],
    [25, 48, 130],
    [85, 48, 200],
    [82, 48, 130],
  ])('offset %i, 구간 %i, 전체 %i: 양끝까지 누락·겹침 없이 나눈다', (offset, length, total) => {
    const p = datedPaging(total, offset, length)!
    expect(p.range(p.page)).toEqual({ offset, limit: length })
    let end = 0
    for (let page = 1; page <= p.pages; page++) {
      const r = p.range(page)
      expect(r.offset).toBe(end)
      expect(r.limit).toBeGreaterThan(0)
      expect(r.limit).toBeLessThanOrEqual(length)
      end += r.limit
    }
    expect(end).toBe(total)
  })

  it('한 구간이거나 빈 목록은 더 읽지 않는다', () => {
    expect(datedPaging(3, 0, 3)).toBeNull()
    expect(datedPaging(0, 0, 0)).toBeNull()
  })
})
