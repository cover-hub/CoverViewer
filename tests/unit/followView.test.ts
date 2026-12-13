// 팔로우 열쇠(화면 ↔ main)와 보관함 › 팔로우의 표시 계산, 설정의 팔로우 미리 번역 상태 글.
import { describe, expect, it } from 'vitest'
import { followKey, isFollowKind, parseFollowKey } from '@shared/followKey'
import { seriesKey } from '@shared/titleKo'
import { FOLLOW_KINDS, type FollowInfo, type FollowNews } from '@shared/types'
import { followKindOf, optFollowRefs } from '../../src/main/ipc/args'
import { followedLine, followLabel, followSub, orderNews } from '../../src/renderer/src/followView'

describe('팔로우 열쇠', () => {
  it('종류:번호를 만들고 푼다. 모르는 종류·양의 정수가 아닌 번호·글자가 아닌 값은 null', () => {
    for (const kind of FOLLOW_KINDS) expect(parseFollowKey(followKey(kind, 77))).toEqual({ kind, id: 77 })
    for (const bad of ['maker:1', 'genre:2', 'series:0', 'series:-1', 'series:1.5', 'series:', ':1', 'series:1 ', 'work WHERE 1=1:1', 7, null, undefined, ['series:1']])
      expect(parseFollowKey(bad), String(bad)).toBeNull()
    expect(isFollowKind('label')).toBe(true)
    expect(isFollowKind('maker')).toBe(false)
  })

  it('IPC 인수: 배열이 아니면 모두(undefined), 풀리지 않는 열쇠는 빼고, 종류가 아니면 예외', () => {
    expect(optFollowRefs(undefined)).toBeUndefined()
    expect(optFollowRefs('series:1')).toBeUndefined()
    expect(optFollowRefs(['series:1', 'evil', 3, 'actress:2'])).toEqual([
      { kind: 'series', id: 1 },
      { kind: 'actress', id: 2 },
    ])
    // 다 틀리면 빈 목록 (모두가 아니다)
    expect(optFollowRefs(['x'])).toEqual([])
    expect(optFollowRefs(['label:1', 'label:2', 'label:3'], 2)).toHaveLength(2)
    expect(followKindOf('director')).toBe('director')
    expect(() => followKindOf('maker')).toThrow(/종류/)
    expect(() => followKindOf(undefined)).toThrow(/종류/)
  })
})

describe('보관함 › 팔로우 표시', () => {
  const settings = { nameKorean: true, titleLang: 'ko' as const }
  const info = (p: Partial<FollowInfo> & Pick<FollowInfo, 'kind' | 'id'>): FollowInfo => ({
    name: '名前',
    ko: null,
    image: null,
    works: 1234,
    followedAt: 0,
    fresh: 0,
    missing: false,
    ...p,
  })

  it('이름: 배우·감독은 고친 이름 > 자동 한글, 시리즈는 한국어 제목일 때 번역 이름, 레이블은 그대로', () => {
    const names = new Map([['director:7', '고친 감독']])
    const ko = new Map<string, string | null>([[seriesKey(10), '번역한 시리즈']])
    expect(followLabel(info({ kind: 'actress', id: 1, ko: '아이' }), settings, names, ko)).toBe('아이')
    expect(followLabel(info({ kind: 'actress', id: 1, ko: '아이' }), { ...settings, nameKorean: false }, names, ko)).toBe('名前')
    expect(followLabel(info({ kind: 'director', id: 7, ko: '자동' }), settings, names, ko)).toBe('고친 감독')
    expect(followLabel(info({ kind: 'series', id: 10, ko: '예전 번역' }), settings, names, ko)).toBe('번역한 시리즈')
    expect(followLabel(info({ kind: 'series', id: 11, ko: '예전 번역' }), settings, names, ko)).toBe('예전 번역')
    // 번역에 실패한 시리즈(null)는 원래 이름
    expect(followLabel(info({ kind: 'series', id: 12 }), settings, names, new Map([[seriesKey(12), null]]))).toBe('名前')
    expect(followLabel(info({ kind: 'series', id: 10, ko: '예전 번역' }), { ...settings, titleLang: 'ja' }, names, ko)).toBe('名前')
    expect(followLabel(info({ kind: 'label', id: 5, ko: '무시' }), settings, names, ko)).toBe('名前')
  })

  it('둘째 줄: 배우는 작품 수만, 나머지는 종류를 앞에. 데이터에 없으면 알린다', () => {
    expect(followSub(info({ kind: 'actress', id: 1 }))).toBe('1,234편')
    expect(followSub(info({ kind: 'series', id: 1, works: 24 }))).toBe('시리즈 · 24편')
    expect(followSub(info({ kind: 'label', id: 1, missing: true }))).toBe('작품 데이터에 없음')
  })

  it('설정의 팔로우 미리 번역 상태 글: 번역한 수, 남은 수, "지금 끄기"로 쉬는 중', () => {
    const t = (followed: { total: number; left: number }, paused = false) => ({ followed, owned: { total: 0, left: 0, paused } })
    expect(followedLine(t({ total: 1200, left: 0 }))).toBe('1,200 / 1,200편 번역됨 · 모두 번역했습니다. 새로 들어온 작품도 알아서 번역합니다')
    expect(followedLine(t({ total: 9000, left: 4000 }))).toBe('5,000 / 9,000편 번역됨 · 4,000편 남음')
    expect(followedLine(t({ total: 90, left: 40 }, true))).toBe('50 / 90편 번역됨 · 40편 남음 · 번역 서버를 꺼서 쉬는 중 (서버를 다시 켜면 이어서)')
  })

  it('새 작품 묶음은 팔로우 목록 순서로, 목록에 없는 것은 빼고 (종류가 없는 묶음은 배우)', () => {
    const list = [info({ kind: 'series', id: 1 }), info({ kind: 'actress', id: 1 }), info({ kind: 'label', id: 2 })]
    const news: FollowNews[] = [
      { kind: 'label', id: 2, items: [] },
      { id: 1, items: [] },
      { kind: 'director', id: 9, items: [] },
      { kind: 'series', id: 1, items: [] },
    ]
    expect(orderNews(news, list).map((g) => [g.info, g.news.kind ?? 'actress', g.news.id])).toEqual([
      [0, 'series', 1],
      [1, 'actress', 1],
      [2, 'label', 2],
    ])
  })
})
