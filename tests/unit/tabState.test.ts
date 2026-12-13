import { describe, expect, it } from 'vitest'
import { cleanTabState, type TabState } from '../../src/shared/tabState'

const state = (): TabState => ({
  version: 1,
  section: 'videos',
  routes: { search: '#/search?q=sample&page=3', videos: '#/videos?tab=recent', settings: '#/settings' },
  views: { 'videos.recent': { query: '찾던 것', source: 'potplayer', page: 4, scroll: 512 }, settings: { section: 'network', expanded: true } },
})

describe('탭 상태 기록 계약', () => {
  it('저장한 검색·쪽·각 탭의 값·위치를 그대로 읽고 입력과 참조를 나눈다', () => {
    const input = state()
    const cleaned = cleanTabState(input)
    expect(cleaned).toEqual(input)
    expect(cleaned).not.toBe(input)
    expect(cleaned!.views['videos.recent']).not.toBe(input.views['videos.recent'])
  })

  it('모르는 판·마지막 화면·그 화면의 주소가 없는 값은 되살리지 않는다', () => {
    for (const bad of [null, [], 'text', {}, { ...state(), version: 2 }, { ...state(), section: 'other' }, { ...state(), routes: {} }]) expect(cleanTabState(bad)).toBeNull()
    expect(cleanTabState({ ...state(), routes: { videos: '#/search?q=wrong' } })).toBeNull()
    expect(cleanTabState({ ...state(), routes: { videos: '#/videos-other' } })).toBeNull()
  })

  it('별도 화면의 잘못된 주소만 빼며 길이가 긴 주소는 버린다', () => {
    const cleaned = cleanTabState({ ...state(), routes: { ...state().routes, search: '#/settings', picks: '#/picks?q=' + 'x'.repeat(20000) } })
    expect(cleaned!.routes).toEqual({ videos: '#/videos?tab=recent', settings: '#/settings' })
  })

  it('값이 아닌 것은 버리고 큰 배열·글·깊은 객체를 제한한다', () => {
    let deep: unknown = '끝'
    for (let i = 0; i < 20; i++) deep = { next: deep }
    const cleaned = cleanTabState({
      ...state(),
      views: { test: { infinity: Infinity, missing: undefined, fn: () => {}, list: Array(500).fill(1), text: '가'.repeat(25000), deep, nested: [null, true, { key: 3 }] } },
    })!
    expect(cleaned.views.test).not.toHaveProperty('infinity')
    expect(cleaned.views.test).not.toHaveProperty('missing')
    expect(cleaned.views.test).not.toHaveProperty('fn')
    expect(cleaned.views.test.list).toHaveLength(300)
    expect(cleaned.views.test.text).toHaveLength(20000)
    expect(JSON.stringify(cleaned.views.test.deep)).not.toContain('끝')
    expect(cleaned.views.test.nested).toEqual([null, true, { key: 3 }])
  })

  it('prototype 열쇠를 받지 않고 scopes·열쇠·전체 글의 상한을 지킨다', () => {
    const views = JSON.parse('{"__proto__":{"bad":true},"normal":{"__proto__":{"bad":true},"constructor":3,"prototype":4,"ok":false}}')
    expect(cleanTabState({ ...state(), views })!.views).toEqual({ normal: { ok: false } })
    const long = 'x'.repeat(10000)
    const many = Object.fromEntries(Array.from({ length: 200 }, (_, i) => [`view${i}`, Object.fromEntries(Array.from({ length: 200 }, (_, j) => [`key${j}`, long]))]))
    const cleaned = cleanTabState({ ...state(), views: many })!
    expect(Object.keys(cleaned.views)).toHaveLength(100)
    expect(Object.keys(cleaned.views.view0)).toHaveLength(100)
    expect(JSON.stringify(cleaned).length).toBeLessThan(650000)
  })
})
