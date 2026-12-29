// 화면 주소(해시) ↔ 화면 이름 (주소창 기록·처음 화면 복원이 이것을 쓴다).
import { describe, expect, it } from 'vitest'
import type { SearchDefaults, SearchFilters } from '@shared/types'
import { applyDefaultFilters, EMPTY_FILTERS, hashToRoute, hasQuery, homeRoute, routeToHash, startRoute, type Route, type SearchRoute } from '../../src/renderer/src/router'

const search = (p: Partial<SearchRoute> = {}): SearchRoute => ({ ...homeRoute(), ...p })
const filters = (p: Partial<SearchFilters> = {}): SearchFilters => ({ ...EMPTY_FILTERS, ...p })

describe('화면 주소: 검색', () => {
  it('첫 화면은 주소에 아무것도 붙이지 않는다', () => {
    expect(routeToHash(homeRoute())).toBe('#/search')
    expect(hashToRoute('#/search')).toStrictEqual(homeRoute())
    // 빈 주소·모르는 주소는 검색 첫 화면
    for (const h of ['', '#', '#/', '#/nowhere', '#/search?']) expect(hashToRoute(h)).toStrictEqual(homeRoute())
  })

  it('검색어·조건·정렬·쪽·거르기를 모두 적고 다시 읽는다', () => {
    const r = search({
      text: 'a b&c=d?#e',
      terms: [
        { kind: 'actress', id: 12, name: '미카미 유아', exclude: false },
        { kind: 'genre', id: 3, name: '단체', exclude: true },
      ],
      sort: 'code-desc',
      page: 3,
      filters: filters({ yearFrom: 2019, yearTo: 2021, hideChecked: true, hideViewed: true, upcoming: true, owned: 'have', allEditions: true }),
    })
    const h = routeToHash(r)
    expect(h).toBe(
      '#/search?q=a+b%26c%3Dd%3F%23e&t=actress%3A12%3A%EB%AF%B8%EC%B9%B4%EB%AF%B8+%EC%9C%A0%EC%95%84&t=-genre%3A3%3A%EB%8B%A8%EC%B2%B4&sort=code-desc&page=3&from=2019&to=2021&hc=1&hv=1&up=1&own=have&ed=all',
    )
    expect(hashToRoute(h)).toStrictEqual(r)
  })

  it('정렬 date·1쪽·꺼진 거르기는 주소에 넣지 않는다', () => {
    expect(routeToHash(search({ text: 'x', sort: 'date', page: 1 }))).toBe('#/search?q=x')
    expect(routeToHash(search({ sort: 'date-asc' }))).toBe('#/search?sort=date-asc')
    expect(routeToHash(search({ filters: filters({ owned: 'lack' }) }))).toBe('#/search?own=lack')
    expect((hashToRoute('#/search?own=lack') as SearchRoute).filters).toStrictEqual(filters({ owned: 'lack' }))
  })

  it('조건 이름에 쌍점이 있어도 (빼기 조건도) 그대로 읽는다', () => {
    const r = search({
      terms: [
        { kind: 'series', id: 7, name: 'A:B:C', exclude: true },
        { kind: 'maker', id: 8, name: ':앞 쌍점', exclude: false },
      ],
    })
    const back = hashToRoute(routeToHash(r)) as SearchRoute
    expect(back.terms).toStrictEqual(r.terms)
  })

  it('exclude가 없던 조건은 다시 읽으면 exclude: false', () => {
    const back = hashToRoute(routeToHash(search({ terms: [{ kind: 'label', id: 1, name: 'L' }] }))) as SearchRoute
    expect(back.terms).toStrictEqual([{ kind: 'label', id: 1, name: 'L', exclude: false }])
  })

  it('모르는 조건 종류·숫자가 아닌 번호·모양이 틀린 조건은 버린다', () => {
    const r = hashToRoute('#/search?t=studio%3A1%3Ax&t=actress%3Aab%3Ax&t=actress%3A1&t=actor%3A5%3A') as SearchRoute
    expect(r.terms).toStrictEqual([{ kind: 'actor', id: 5, name: '', exclude: false }])
  })

  it('틀린 정렬·쪽·연도는 기본값', () => {
    const r = hashToRoute('#/search?sort=random&page=abc&from=99&to=20200') as SearchRoute
    expect(r.sort).toBe('date')
    expect(r.page).toBe(1)
    expect(r.filters.yearFrom).toBeNull()
    expect(r.filters.yearTo).toBeNull()
    expect((hashToRoute('#/search?page=0') as SearchRoute).page).toBe(1)
    expect((hashToRoute('#/search?page=-4') as SearchRoute).page).toBe(1)
    expect((hashToRoute('#/search?page=7') as SearchRoute).page).toBe(7)
  })

  it('쪽 번호는 1 이상의 정수만 받는다 (소수·음수·0·숫자가 아닌 글은 1쪽, 소유자 결정 2026-10-12)', () => {
    const page = (v: string) => (hashToRoute(`#/search?page=${encodeURIComponent(v)}`) as SearchRoute).page
    for (const v of ['2.5', '1.5', '0.5', '2.0', '2.', '.5', '-1', '-2.5', '-0', '0', '00', 'NaN', 'abc', '', ' ', 'Infinity', '-Infinity']) expect(page(v), v).toBe(1)
    // 지수·16진수·부호·빈칸이 붙은 글은 숫자로 풀지 않는다
    for (const v of ['1e3', '0x10', '+3', ' 3', '3 ', '3,5', '３']) expect(page(v), v).toBe(1)
    // 안전한 정수가 아닌 큰 수도 1쪽
    for (const v of ['9007199254740993', '1'.repeat(30)]) expect(page(v), v).toBe(1)
    for (const [v, n] of [
      ['1', 1],
      ['2', 2],
      ['10', 10],
      ['007', 7],
      ['9007199254740991', 9007199254740991],
    ] as const)
      expect(page(v), v).toBe(n)
    // 쪽이 없거나 여러 번 적혀 있으면 첫 값
    expect((hashToRoute('#/search') as SearchRoute).page).toBe(1)
    expect((hashToRoute('#/search?page=4&page=5') as SearchRoute).page).toBe(4)
    expect((hashToRoute('#/search?page=2.5&page=5') as SearchRoute).page).toBe(1)
  })

  it('쪽 번호를 주소에 적고 다시 읽으면 같다', () => {
    for (const page of [1, 2, 3, 99]) expect((hashToRoute(routeToHash(search({ page }))) as SearchRoute).page).toBe(page)
  })

  it('거르기는 1·have·lack·all만 받는다', () => {
    const r = hashToRoute('#/search?hc=yes&hv=0&up=true&own=all&ed=1') as SearchRoute
    expect(r.filters).toStrictEqual(EMPTY_FILTERS)
    // owned·allEditions는 꺼져 있으면 열쇠도 없다
    expect('owned' in r.filters).toBe(false)
    expect('allEditions' in r.filters).toBe(false)
  })

  it('연도 0은 주소에 넣지 않는다', () => {
    expect(routeToHash(search({ filters: filters({ yearFrom: 0 as unknown as number }) }))).toBe('#/search')
  })

  it('가린 것 보기는 sh=1', () => {
    expect(routeToHash(search({ text: 'x', filters: filters({ showHidden: true }) }))).toBe('#/search?q=x&sh=1')
    expect(hashToRoute('#/search?q=x&sh=1')).toStrictEqual(search({ text: 'x', filters: filters({ showHidden: true }) }))
    expect('showHidden' in (hashToRoute('#/search?sh=yes') as SearchRoute).filters).toBe(false)
  })
})

describe('검색 기본값 (applyDefaultFilters)', () => {
  const vr = { kind: 'genre' as const, id: 6793, name: 'VR専用', exclude: true }
  const d: SearchDefaults = { filters: { hideChecked: true, hideViewed: false, upcoming: true, owned: 'lack' }, exclude: [{ id: 6793, name: 'VR専用' }] }

  it('켤 때: 해시에 조건이 없는 검색 화면이면 기본 필터와 늘 빼는 장르를 붙인다', () => {
    const home = startRoute('', d) as SearchRoute
    expect(home.filters).toStrictEqual(filters({ hideChecked: true, upcoming: true, owned: 'lack' }))
    expect(home.terms).toStrictEqual([vr])
    // 제외 칩만 있으면 검색어가 없는 첫 화면이다
    expect(hasQuery(home)).toBe(false)
    expect(startRoute('#/search', d)).toStrictEqual(home)
    // 해시에 조건이 있으면(다시 읽기·검증) 그대로, 다른 화면도 그대로
    expect(startRoute('#/search?q=x', d)).toStrictEqual(search({ text: 'x' }))
    expect(startRoute('#/settings', d)).toStrictEqual({ name: 'settings' })
    // 기본값이 없으면 그대로
    expect(startRoute('', undefined)).toStrictEqual(homeRoute())
  })

  it('새 검색: 필터는 이어받고 늘 빼는 장르만 붙인다 (같은 장르 칩이 있으면 그대로)', () => {
    const actress = { kind: 'actress' as const, id: 1, name: '배우' }
    const prev = filters({ hideViewed: true })
    const next = applyDefaultFilters(search({ terms: [actress], filters: prev }), d, { filters: false })
    expect(next.filters).toBe(prev)
    expect(next.terms).toStrictEqual([actress, vr])
    expect(hasQuery(next)).toBe(true)
    // 그 장르를 포함으로 눌러 연 검색은 제외 칩을 붙이지 않는다
    const genre = { kind: 'genre' as const, id: 6793, name: 'VR専用' }
    expect(applyDefaultFilters(search({ terms: [genre] }), d, { filters: false }).terms).toStrictEqual([genre])
    // 붙일 것이 없으면 같은 객체
    const same = search({ terms: [vr] })
    expect(applyDefaultFilters(same, d, { filters: false })).toBe(same)
  })
})

describe('화면 주소: 보관함·추천·설정', () => {
  it('보관함 탭', () => {
    for (const tab of ['favorite', 'interest', 'checked', 'note', 'history', 'all', 'follow', 'compare', 'lists', 'changes'] as const) {
      const r: Route = { name: 'library', tab }
      expect(routeToHash(r)).toBe(`#/library?tab=${tab}`)
      expect(hashToRoute(routeToHash(r))).toStrictEqual(r)
    }
    expect(hashToRoute('#/library?tab=nope')).toStrictEqual({ name: 'library', tab: 'favorite' })
    expect(hashToRoute('#/library')).toStrictEqual({ name: 'library', tab: 'favorite' })
  })

  it('추천 탭', () => {
    for (const tab of ['fresh', 'taste', 'rewatch', 'torrents'] as const) {
      const r: Route = { name: 'picks', tab }
      expect(routeToHash(r)).toBe(`#/picks?tab=${tab}`)
      expect(hashToRoute(routeToHash(r))).toStrictEqual(r)
    }
    expect(hashToRoute('#/picks?tab=old')).toStrictEqual({ name: 'picks', tab: 'fresh' })
  })

  it('설정 (#이나 /가 없어도 읽는다)', () => {
    expect(routeToHash({ name: 'settings' })).toBe('#/settings')
    expect(hashToRoute('#/settings')).toStrictEqual({ name: 'settings' })
    expect(hashToRoute('#settings')).toStrictEqual({ name: 'settings' })
    expect(hashToRoute('settings')).toStrictEqual({ name: 'settings' })
    // 뒤에 붙은 것은 무시한다
    expect(hashToRoute('#/settings?tab=x')).toStrictEqual({ name: 'settings' })
  })
})

describe('화면 주소: 내 영상', () => {
  it('탭마다 다시 읽고, folder 열쇠는 늘 있다 (없으면 undefined)', () => {
    for (const tab of ['works', 'browse', 'nocode', 'review', 'dups', 'cleanup', 'length', 'recent', 'stats', 'folders', 'undo', 'pick'] as const) {
      expect(routeToHash({ name: 'videos', tab })).toBe(`#/videos?tab=${tab}`)
      const back = hashToRoute(routeToHash({ name: 'videos', tab }))
      expect(back).toStrictEqual({ name: 'videos', tab, folder: undefined })
      expect('folder' in back).toBe(true)
      expect('recent' in back).toBe(false)
    }
    expect(hashToRoute('#/videos?tab=bad')).toStrictEqual({ name: 'videos', tab: 'works', folder: undefined })
    expect(hashToRoute('#/videos')).toStrictEqual({ name: 'videos', tab: 'works', folder: undefined })
  })

  it('폴더 열쇠의 |·\\·한글·빈칸·+·&를 그대로 돌려받는다', () => {
    const folder = 'r1|배우\\미카미 유아\\a+b&c=d'
    const h = routeToHash({ name: 'videos', tab: 'browse', folder })
    expect(h).toBe(`#/videos?tab=browse&folder=${encodeURIComponent(folder)}`)
    expect(h).toContain('%7C')
    expect(h).toContain('%5C')
    expect(hashToRoute(h)).toStrictEqual({ name: 'videos', tab: 'browse', folder })
    // 맨 위 폴더 ("번호|")
    expect(hashToRoute(routeToHash({ name: 'videos', tab: 'browse', folder: 'r2|' }))).toStrictEqual({ name: 'videos', tab: 'browse', folder: 'r2|' })
  })

  it('빈 폴더 열쇠는 주소에 넣지 않는다', () => {
    expect(routeToHash({ name: 'videos', tab: 'browse', folder: '' })).toBe('#/videos?tab=browse')
  })

  it('기록 바로 가기는 맞는 기존 화면에서만 복원한다', () => {
    for (const record of ['rating', 'rename', 'dedupe'] as const) {
      const tab = record === 'dedupe' ? 'dups' : 'review'
      const route: Route = { name: 'videos', tab, record }
      expect(hashToRoute(routeToHash(route))).toStrictEqual({ ...route, folder: undefined })
    }
    for (const hash of ['#/videos?tab=works&record=rating', '#/videos?tab=review&record=dedupe', '#/videos?tab=dups&record=rename', '#/videos?tab=review&record=unknown']) {
      expect(hashToRoute(hash)).not.toHaveProperty('record')
    }
    expect(routeToHash({ name: 'videos', tab: 'works', record: 'rating' })).toBe('#/videos?tab=works')
  })

  it('새로 들어온 것 (new=1만 recent)', () => {
    expect(routeToHash({ name: 'videos', tab: 'works', recent: true })).toBe('#/videos?tab=works&new=1')
    expect(routeToHash({ name: 'videos', tab: 'works', recent: false })).toBe('#/videos?tab=works')
    expect(hashToRoute('#/videos?tab=works&new=1')).toStrictEqual({ name: 'videos', tab: 'works', folder: undefined, recent: true })
    expect(hashToRoute('#/videos?tab=works&new=true')).toStrictEqual({ name: 'videos', tab: 'works', folder: undefined })
    const both = routeToHash({ name: 'videos', tab: 'browse', folder: 'r|a', recent: true })
    expect(both).toBe('#/videos?tab=browse&folder=r%7Ca&new=1')
    expect(hashToRoute(both)).toStrictEqual({ name: 'videos', tab: 'browse', folder: 'r|a', recent: true })
  })
})
