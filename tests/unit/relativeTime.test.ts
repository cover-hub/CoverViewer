// 화면에 보이는 "n분 전" 글 (util.ts의 relativeTime). now를 안 주면 Date.now()를 읽던 때와 같고, 주면 그 시각 기준이다.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { relativeTime } from '../../src/renderer/src/util'

const MIN = 60_000
const HOUR = 60 * MIN
const DAY = 24 * HOUR
const NOW = new Date('2026-10-12T03:00:00Z').getTime()

afterEach(() => {
  vi.useRealTimers()
})

describe('relativeTime', () => {
  it('방금 → 분 → 시간 → 일, 30일부터는 날짜', () => {
    const at = (ago: number) => relativeTime(NOW - ago, NOW)
    expect(at(0)).toBe('방금')
    expect(at(59_999)).toBe('방금')
    expect(at(MIN)).toBe('1분 전')
    expect(at(59 * MIN + 59_000)).toBe('59분 전')
    expect(at(HOUR)).toBe('1시간 전')
    expect(at(23 * HOUR + 59 * MIN)).toBe('23시간 전')
    expect(at(DAY)).toBe('1일 전')
    expect(at(29 * DAY + 23 * HOUR)).toBe('29일 전')
    expect(at(30 * DAY)).toBe(new Date(NOW - 30 * DAY).toLocaleDateString('ko-KR'))
  })

  it('미래 시각도 "방금"', () => {
    expect(relativeTime(NOW + 5 * MIN, NOW)).toBe('방금')
  })

  it('now를 안 주면 지금(Date.now) 기준', () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(NOW)
    expect(relativeTime(NOW - 3 * DAY)).toBe('3일 전')
    expect(relativeTime(NOW - 3 * DAY)).toBe(relativeTime(NOW - 3 * DAY, Date.now()))
    vi.setSystemTime(NOW + 2 * DAY)
    expect(relativeTime(NOW - 3 * DAY)).toBe('5일 전')
  })

  it('now를 주면 시계와 상관없다', () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(NOW + 100 * DAY)
    expect(relativeTime(NOW - 3 * HOUR, NOW)).toBe('3시간 전')
  })
})
