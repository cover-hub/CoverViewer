// 내 영상 통계의 달별 그래프 계산 (videoStatsView.ts): 최근 24달 목록, mtime 넣기, 다음 달까지 남은 시간.
import { describe, expect, it } from 'vitest'
import { MAX_WAIT_MS, monthBars, monthStartOf, msUntilNextMonth, nextWait } from '../../src/renderer/src/videoStatsView'

const at = (y: number, m: number, d = 1, h = 0, mi = 0, s = 0, ms = 0) => new Date(y, m - 1, d, h, mi, s, ms)

describe('monthBars', () => {
  it('24 months ending at the current month, oldest first', () => {
    const bars = monthBars([], at(2026, 10, 12))
    expect(bars).toHaveLength(24)
    expect(bars[0].key).toBe('2024-11')
    expect(bars[23].key).toBe('2026-10')
    expect(bars.every((b) => b.value === 0)).toBe(true)
  })

  it('labels show the year on the first bar and on January only', () => {
    const bars = monthBars([], at(2026, 10, 12))
    expect(bars[0].label).toBe('24.11')
    expect(bars[1].label).toBe('12')
    expect(bars[2].label).toBe('25.1')
    expect(bars[14].label).toBe('26.1')
    expect(bars[23].label).toBe('10')
  })

  it('counts files by mtime month and sums bytes in the title', () => {
    const files = [
      { mtime: at(2026, 10, 3).getTime(), size: 1024 },
      { mtime: at(2026, 10, 31, 23, 59).getTime(), size: 1024 },
      { mtime: at(2026, 9, 30, 23, 59).getTime(), size: 5 },
      { mtime: at(2020, 1, 1).getTime(), size: 9 },
    ]
    const bars = monthBars(files, at(2026, 10, 12))
    expect(bars[23].value).toBe(2)
    expect(bars[23].title).toBe('2026-10: 2개 · 2 KB')
    expect(bars[22].value).toBe(1)
    expect(bars.reduce((a, b) => a + b.value, 0)).toBe(3)
  })

  it('moves on when the month changes', () => {
    const files = [{ mtime: at(2026, 11, 2).getTime(), size: 1 }]
    expect(monthBars(files, at(2026, 10, 31, 23, 59))[23].value).toBe(0)
    const next = monthBars(files, at(2026, 11, 1))
    expect(next[23].key).toBe('2026-11')
    expect(next[23].value).toBe(1)
    expect(next[0].key).toBe('2024-12')
  })
})

describe('monthStartOf / msUntilNextMonth', () => {
  it('month start is the first instant of the month', () => {
    expect(monthStartOf(at(2026, 10, 12, 15, 30))).toBe(at(2026, 10, 1).getTime())
  })

  it('counts to the next month start', () => {
    expect(msUntilNextMonth(at(2026, 10, 31, 23, 59, 59, 0))).toBe(1000)
    expect(msUntilNextMonth(at(2026, 10, 1))).toBe(at(2026, 11, 1).getTime() - at(2026, 10, 1).getTime())
  })

  it('December rolls over to January', () => {
    expect(msUntilNextMonth(at(2026, 12, 31, 23, 0))).toBe(3600_000)
    expect(monthStartOf(new Date(at(2026, 12, 15).getTime() + msUntilNextMonth(at(2026, 12, 15))))).toBe(at(2027, 1, 1).getTime())
  })

  it('leap and non-leap February', () => {
    expect(msUntilNextMonth(at(2028, 2, 29, 23, 0))).toBe(3600_000)
    expect(msUntilNextMonth(at(2027, 2, 28, 23, 0))).toBe(3600_000)
    expect(monthStartOf(new Date(at(2028, 2, 1).getTime() + msUntilNextMonth(at(2028, 2, 1))))).toBe(at(2028, 3, 1).getTime())
    expect(monthStartOf(new Date(at(2027, 2, 1).getTime() + msUntilNextMonth(at(2027, 2, 1))))).toBe(at(2027, 3, 1).getTime())
  })

  it('is always positive', () => {
    expect(msUntilNextMonth(at(2026, 10, 31, 23, 59, 59, 999))).toBeGreaterThan(0)
  })
})

describe('nextWait', () => {
  it('caps a single wait below the setTimeout limit', () => {
    expect(MAX_WAIT_MS).toBeLessThan(2 ** 31 - 1)
    expect(nextWait(at(2026, 10, 1))).toBe(MAX_WAIT_MS)
  })

  it('waits the exact remainder near the month end', () => {
    expect(nextWait(at(2026, 10, 31, 23, 59, 30))).toBe(30_000)
  })
})
