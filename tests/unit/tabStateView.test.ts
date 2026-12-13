import { describe, expect, it } from 'vitest'
import type { TabState } from '@shared/tabState'
import { SORT_KEYS, type TasteOptions } from '@shared/types'
import { homeRoute, restoredRoutes, routeToHash } from '../../src/renderer/src/router'
import {
  coveredScroll,
  extendViewerPages,
  restoredChoice,
  restoredFollowCollapsed,
  restoredPage,
  restoredSearchDraft,
  restoredTabPage,
  restoredTaste,
  restoredValue,
  viewerPage,
} from '../../src/renderer/src/tabStateView'

describe('탭 상태 되살리기', () => {
  it('접은 팔로우 소식은 종류와 번호를 확인해 중복 없이 되살린다', () => {
    const fallback = ['actress:9']
    expect(restoredFollowCollapsed(null, fallback)).toBe(fallback)
    expect(restoredFollowCollapsed(['actress:1', 'series:1', 'actress:01', 'genre:1', 'label:0', null, 2, 'director:3'], [])).toEqual(['actress:1', 'series:1', 'director:3'])
    expect(
      restoredFollowCollapsed(
        Array.from({ length: 500 }, (_, i) => `actress:${i + 1}`),
        [],
      ),
    ).toHaveLength(300)
  })
  it('검색 기록의 필터·칩·정렬·쪽을 그대로 쓰고 새 알림의 일회 지시는 되살리지 않는다', () => {
    const search = { ...homeRoute(), text: '제목', page: 4, sort: 'code-desc' as const, terms: [{ kind: 'genre' as const, id: 12, name: '조건', exclude: false }] }
    const state: TabState = {
      version: 1,
      section: 'videos',
      routes: { search: routeToHash(search), library: '#/library?tab=note', picks: '#/picks?tab=taste', videos: '#/videos?tab=works&new=1', settings: '#/settings' },
      views: {},
    }
    const routes = restoredRoutes(state)
    expect(routes.search).toEqual(search)
    // 정렬은 모든 값을 되살린다 (대작순·취향순 포함)
    for (const sort of SORT_KEYS) expect(restoredRoutes({ ...state, routes: { ...state.routes, search: routeToHash({ ...search, sort }) } }).search).toMatchObject({ sort })
    expect(routes.library).toEqual({ name: 'library', tab: 'note' })
    expect(routes.picks).toEqual({ name: 'picks', tab: 'taste' })
    expect(routes.settings).toEqual({ name: 'settings' })
    expect(routes.videos).toEqual({ name: 'videos', tab: 'works', folder: undefined, recent: undefined })
  })

  it('잘못된 화면 값과 낡은 선택값은 기본값으로 되돌린다', () => {
    expect(restoredValue('true', false)).toBe(false)
    expect(restoredValue(Infinity, 1)).toBe(1)
    expect(restoredChoice('removed', ['one', 'two'], 'one')).toBe('one')
    for (const raw of [0, -1, 1.5, NaN, '4', Number.MAX_SAFE_INTEGER + 1]) expect(restoredPage(raw)).toBe(1)
    expect(restoredPage(7)).toBe(7)
  })

  it('입력만 한 검색 글과 칩은 같은 검색 뒤에서만 복원한다', () => {
    const fallback = { route: '현재 검색', text: '검색한 글', terms: [] }
    const saved = { route: '현재 검색', text: '입력 중', terms: [{ kind: 'actress', id: 3, name: '배우', exclude: true }] }
    expect(restoredSearchDraft(saved, fallback)).toEqual(saved)
    expect(restoredSearchDraft({ ...saved, route: '전 검색' }, fallback)).toBe(fallback)
    expect(restoredSearchDraft({ ...saved, terms: [{ kind: 'unknown', id: 3, name: '배우' }] }, fallback)).toBe(fallback)
  })

  it('새 폴더에서는 첫 쪽으로, 같은 폴더를 다시 켜면 저장한 쪽으로 간다', () => {
    expect(restoredTabPage(4, '폴더 A', '폴더 B')).toBe(1)
    expect(restoredTabPage(4, '폴더 A', '폴더 A')).toBe(4)
    expect(restoredTabPage(4, undefined, '조건')).toBe(4)
    expect(restoredTabPage(-1, '조건', '조건')).toBe(1)
  })

  it('추천 조건을 되살리되 다른 추천 탭의 mode와 낡은 조건은 받지 않는다', () => {
    const defaults: TasteOptions = { mode: 'fresh', period: '1m', upcoming: true, showViewed: false }
    const restored = restoredTaste(
      { mode: 'all', period: 'all', owned: 'have', downloaded: 'all', vr: false, rookie: 'only', shuffleSeed: 42, only: [{ kind: 'genre', id: 4, name: '장르' }] },
      defaults,
    )
    expect(restored).toEqual({ ...defaults, owned: 'have', downloaded: 'all', vr: false, rookie: 'only', shuffleSeed: 42, only: [{ kind: 'genre', id: 4, name: '장르' }] })
    expect(restoredTaste({ shuffleSeed: -1, period: '2w', upcoming: false, showViewed: true }, defaults)).toEqual({ ...defaults, period: '2w', upcoming: false, showViewed: true })
  })
})

describe('닫은 뷰어가 보던 쪽', () => {
  it('상세 뒤의 최근 목록이 갱신되거나 높이가 줄어도 처음 위치를 지키고 다른 주소에는 넘기지 않는다', () => {
    const origin = { route: '#/library?tab=history', top: 310, left: 0 }
    let held = coveredScroll(null, origin)
    for (const top of [0, 80, 600]) held = coveredScroll(held, { ...origin, top })
    expect(held).toBe(origin)
    const other = { route: '#/search?page=3', top: 0, left: 0 }
    expect(coveredScroll(held, other)).toBe(other)
    expect(coveredScroll(null, { ...origin, top: 120 })).toEqual({ ...origin, top: 120 })
  })
  it('앞뒤 쪽에서 겹친 품번은 원래 쪽을 유지하며 실제 작품의 쪽을 찾는다', () => {
    const first = new Map([
      ['p3-a', 3],
      ['shared', 3],
    ])
    const withNext = extendViewerPages(first, [{ code: 'shared' }, { code: 'p4-b' }], 4)
    const pages = extendViewerPages(withNext, [{ code: 'p2-a' }, { code: 'p3-a' }], 2)
    const items = [{ code: 'p2-a' }, { code: 'p3-a' }, { code: 'shared' }, { code: 'p4-b' }]
    expect(items.map((_, index) => viewerPage(items, index, pages))).toEqual([2, 3, 3, 4])
    expect(viewerPage(items, -1, pages)).toBeNull()
    expect(viewerPage([{ code: 'similar' }], 0, pages)).toBeNull()
    expect([...first]).toEqual([
      ['p3-a', 3],
      ['shared', 3],
    ])
  })
})
