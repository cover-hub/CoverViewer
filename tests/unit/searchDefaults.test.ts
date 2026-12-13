// 설정의 검색 기본값·가리기 바로잡기, 화면에서 고른 것 기억하기(내 영상 작품 탭)
import { describe, expect, it } from 'vitest'
import { DEFAULT_HIDE } from '@shared/hideRules'
import { cleanSearchDefaults, defaultSettings, sanitizeSettings } from '../../src/main/settings'
import { pickRemembered } from '../../src/renderer/src/remembered'
import { cleanShowsKey } from '../../src/renderer/src/worksView'

describe('설정: 검색 기본값', () => {
  it('아는 필터만, 늘 빼는 장르는 번호와 이름이 있는 것만 (같은 번호는 하나)', () => {
    expect(
      cleanSearchDefaults({
        filters: { hideChecked: true, hideViewed: 'yes', upcoming: true, allEditions: true, owned: 'all', extra: 1 },
        exclude: [{ id: 6793, name: ' VR専用 ' }, { id: 6793, name: '또' }, { id: -1, name: 'x' }, { id: 5, name: '' }, { id: 'abc', name: 'y' }, null],
      }),
    ).toStrictEqual({ filters: { hideChecked: true, hideViewed: false, upcoming: true, allEditions: true }, exclude: [{ id: 6793, name: 'VR専用' }] })
    expect(cleanSearchDefaults({ filters: { owned: 'lack' }, exclude: 'x' })).toStrictEqual({
      filters: { hideChecked: false, hideViewed: false, upcoming: false, owned: 'lack' },
      exclude: [],
    })
    const many = Array.from({ length: 80 }, (_, i) => ({ id: i + 1, name: `g${i}` }))
    expect(cleanSearchDefaults({ exclude: many }).exclude).toHaveLength(50)
  })

  it('예전 설정 파일(검색 기본값·가리기가 없음)은 기본값: 가리기는 모두 켬', () => {
    const d = defaultSettings('x')
    const s = sanitizeSettings({ perPage: 60 }, d)
    expect(s.searchDefaults).toStrictEqual(d.searchDefaults)
    expect(s.hide).toStrictEqual(DEFAULT_HIDE)
    expect(sanitizeSettings({ hide: { set: false } }, d).hide).toStrictEqual({ ...DEFAULT_HIDE, set: false })
  })
})

describe('화면에서 고른 것 기억하기', () => {
  it('기억한 값이 고를 수 있는 것이면 그것, 아니면 기본값', () => {
    const shows = ['all', 'new', 'nosub'] as const
    expect(pickRemembered('nosub', shows, 'all')).toBe('nosub')
    expect(pickRemembered('lowres', shows, 'all')).toBe('all')
    expect(pickRemembered(null, shows, 'all')).toBe('all')
    // 확인 함수를 주면 그 함수가 고친 값 (내 영상의 함께 고른 보기 조건)
    expect(pickRemembered('online+unplayed', cleanShowsKey, 'all')).toBe('unplayed+online')
    expect(pickRemembered('online', cleanShowsKey, 'all')).toBe('online')
    expect(pickRemembered('bogus', cleanShowsKey, 'all')).toBe('all')
  })
})
