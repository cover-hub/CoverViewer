import { describe, expect, it } from 'vitest'
import { relaxSearch, searchRestrictions } from '../../src/renderer/src/searchView'
import { homeRoute } from '../../src/renderer/src/router'

describe('0건 검색의 필터 풀기', () => {
  const route = {
    ...homeRoute(),
    text: '검색어',
    page: 3,
    sort: 'taste' as const,
    terms: [
      { kind: 'actress' as const, id: 1, name: '배우' },
      { kind: 'genre' as const, id: 2, name: '제외 장르', exclude: true },
    ],
    filters: { yearFrom: 2020, yearTo: 2025, hideChecked: true, hideViewed: true, upcoming: false, owned: 'lack' as const, allEditions: true },
  }
  it('연도·보유·숨김·제외 칩을 보이고 검색어·포함 조건·정렬은 유지한다', () => {
    expect(searchRestrictions(route, 'catalog', true)).toEqual([
      '없는 작품만',
      '발매 2020~2025년',
      '발매 예정 제외',
      '확인한 작품 숨기기',
      '표지를 열어 본 작품 숨기기',
      '제외: 제외 장르',
      '설정의 작품 가리기',
    ])
    expect(relaxSearch(route)).toEqual({
      ...route,
      page: 1,
      terms: [route.terms[0]],
      filters: { yearFrom: null, yearTo: null, hideChecked: false, hideViewed: false, upcoming: true, showHidden: true, allEditions: true },
    })
    expect(route.filters.owned).toBe('lack')
    expect(route.terms).toHaveLength(2)
  })
  it('품번 직접 검색과 계열·번호 검색에서 적용하지 않는 가리기는 안내하지 않는다', () => {
    expect(searchRestrictions(route, 'codes', true)).toEqual(['없는 작품만'])
    expect(searchRestrictions(route, 'range', true)).toEqual(['없는 작품만'])
    expect(searchRestrictions(route, 'prefix', true)).not.toContain('설정의 작품 가리기')
    expect(searchRestrictions({ ...route, text: '500' }, 'catalog', true)).not.toContain('설정의 작품 가리기')
    expect(searchRestrictions({ ...route, filters: { ...route.filters, showHidden: true } }, 'catalog', true)).not.toContain('설정의 작품 가리기')
  })
  it('이미 풀린 조건이면 더 풀 조건이 없고 전역 설정을 건드리지 않는다', () => {
    const relaxed = relaxSearch(route)
    expect(searchRestrictions(relaxed, 'catalog', true)).toEqual([])
    expect(relaxSearch(relaxed)).toEqual(relaxed)
  })
})
