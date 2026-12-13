import { describe, expect, it } from 'vitest'
import { matchingSettings, SETTINGS_SECTIONS } from '../../src/renderer/src/settingsView'
import { restoredSettingsQuery } from '../../src/renderer/src/tabStateView'

describe('설정 안 찾기', () => {
  it('이름과 관련 단어를 함께 찾고 모든 단어에 맞는 구역만 순서대로 보인다', () => {
    expect(matchingSettings('재생 평점').map((s) => s.id)).toEqual(['videos'])
    expect(matchingSettings('  qBITTORRENT  ').map((s) => s.id)).toEqual(['videos'])
    expect(matchingSettings('ＰＩＮ').map((s) => s.id)).toEqual(['security'])
    expect(matchingSettings('기록 백업').map((s) => s.id)).toEqual(['about'])
    expect(matchingSettings('번역 용어집').map((s) => s.id)).toEqual(['translate'])
    expect(matchingSettings('프록시').map((s) => s.id)).toEqual(['network'])
    expect(matchingSettings('검색어에 맞는 설정 없음')).toEqual([])
    expect(matchingSettings('   ')).toEqual(SETTINGS_SECTIONS)
  })
  it('저장한 찾기 글은 길이를 제한하고 잘못된 기록은 기본값으로 돌아간다', () => {
    expect(restoredSettingsQuery('  프록시 ', '')).toBe('  프록시 ')
    expect(restoredSettingsQuery('x'.repeat(300), '')).toHaveLength(200)
    for (const raw of [null, undefined, {}, 123]) expect(restoredSettingsQuery(raw, '')).toBe('')
  })
})
