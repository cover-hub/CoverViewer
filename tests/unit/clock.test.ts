// 거친 시계(clock.ts): 칸 계산, 구독자가 있을 때만 도는 타이머 하나, 화면이 숨으면 멈춤, 시계 값으로 만드는 "n분 전" 글.
// 타이머와 Date는 vitest의 가짜 시계로 바꾼다. 화면이 보이는지는 가짜 env로 흉내 낸다.
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  anyFreshAt,
  BADGE_CLOCK_MS,
  bucketOf,
  createClock,
  MAX_TIMEOUT,
  MINUTE_MS,
  releaseYears,
  waitUntilNext,
  yearOfMonthStart,
  type ClockEnv,
} from '../../src/renderer/src/clock'
import { NewBadge } from '../../src/renderer/src/components/NewBadge'
import type { PlayStatItem } from '@shared/videoTypes'
import { rewatchNotes, type RewatchRow } from '../../src/renderer/src/picksView'
import { topBars, type Described } from '../../src/renderer/src/playStatsView'
import { NEW_BADGE_MS } from '../../src/renderer/src/videoFormat'
import { monthStartOf, msUntilNextMonth } from '../../src/renderer/src/videoStatsView'
import { file } from './viewFixture'
import { relativeTime } from '../../src/renderer/src/util'

const HOUR = 60 * MINUTE_MS
/** 칸 경계에서 30초 지난 때 */
const START = new Date('2026-10-12T03:00:30Z').getTime()

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(START)
})

afterEach(() => {
  vi.useRealTimers()
})

/** 가짜 env: 시각은 가짜 Date, 화면이 보이는지와 "다시 보임" 알림은 손으로 */
function fakeEnv() {
  const shown = new Set<() => void>()
  const state = { visible: true }
  const env: ClockEnv = {
    now: () => Date.now(),
    visible: () => state.visible,
    onShow: (cb) => {
      shown.add(cb)
      return () => void shown.delete(cb)
    },
  }
  return {
    env,
    hide: () => {
      state.visible = false
    },
    show: () => {
      state.visible = true
      for (const cb of Array.from(shown)) cb()
    },
    watchers: () => shown.size,
  }
}

describe('칸 계산', () => {
  it('bucketOf: 속한 칸의 시작', () => {
    expect(bucketOf(0, MINUTE_MS)).toBe(0)
    expect(bucketOf(59_999, MINUTE_MS)).toBe(0)
    expect(bucketOf(MINUTE_MS, MINUTE_MS)).toBe(MINUTE_MS)
    expect(bucketOf(START, MINUTE_MS)).toBe(START - 30_000)
    expect(bucketOf(START, 10 * MINUTE_MS)).toBe(new Date('2026-10-12T03:00:00Z').getTime())
  })

  it('waitUntilNext: 다음 칸까지 + 여유 50ms, 경계 한가운데·경계 직전·경계 위', () => {
    expect(waitUntilNext(START, MINUTE_MS)).toBe(30_000 + 50)
    expect(waitUntilNext(START + 29_999, MINUTE_MS)).toBe(1 + 50)
    // 경계 위에서는 한 칸 전체 (바로 불리지 않는다)
    expect(waitUntilNext(START - 30_000, MINUTE_MS)).toBe(MINUTE_MS + 50)
    expect(waitUntilNext(START, MINUTE_MS, 0)).toBe(30_000)
  })

  it('waitUntilNext: setTimeout 한도(약 24.8일)를 넘지 않고 1ms 아래로 내려가지 않는다', () => {
    expect(MAX_TIMEOUT).toBe(2_147_483_647)
    const DAY = 24 * HOUR
    for (const period of [DAY, 25 * DAY, 400 * DAY, 2 ** 40]) {
      for (const now of [0, 1, START, START + 3 * DAY]) {
        const wait = waitUntilNext(now, period)
        expect(wait).toBeGreaterThanOrEqual(1)
        expect(wait).toBeLessThanOrEqual(MAX_TIMEOUT)
      }
    }
    expect(waitUntilNext(0, 400 * DAY)).toBe(MAX_TIMEOUT)
    // slack을 터무니없이 줘도 한도 안
    expect(waitUntilNext(START, MINUTE_MS, 10 ** 12)).toBe(MAX_TIMEOUT)
  })
})

describe('createClock', () => {
  it('now()는 칸의 시작이고, 칸 안에서는 같은 값이다 (useSyncExternalStore가 바라는 대로)', () => {
    const { env } = fakeEnv()
    const clock = createClock(MINUTE_MS, env)
    const a = clock.now()
    expect(a).toBe(START - 30_000)
    vi.advanceTimersByTime(29_000)
    expect(clock.now()).toBe(a)
    vi.advanceTimersByTime(1_000)
    expect(clock.now()).toBe(a + MINUTE_MS)
  })

  it('구독자가 있으면 칸이 넘어갈 때마다 한 번씩 알리고, 구독자가 없으면 타이머도 없다', () => {
    const { env, watchers } = fakeEnv()
    const clock = createClock(MINUTE_MS, env)
    expect(vi.getTimerCount()).toBe(0)

    const cb = vi.fn()
    const off = clock.subscribe(cb)
    expect(vi.getTimerCount()).toBe(1)
    vi.advanceTimersByTime(30_000) // 경계 위: 아직 (여유 50ms)
    expect(cb).not.toHaveBeenCalled()
    vi.advanceTimersByTime(60)
    expect(cb).toHaveBeenCalledTimes(1)
    vi.advanceTimersByTime(MINUTE_MS)
    expect(cb).toHaveBeenCalledTimes(2)
    vi.advanceTimersByTime(5 * MINUTE_MS)
    expect(cb).toHaveBeenCalledTimes(7)

    off()
    expect(vi.getTimerCount()).toBe(0)
    expect(watchers()).toBe(0)
    vi.advanceTimersByTime(10 * MINUTE_MS)
    expect(cb).toHaveBeenCalledTimes(7)
  })

  it('구독자가 여럿이어도 타이머는 하나이고, 마지막 구독자가 풀릴 때까지 돈다', () => {
    const { env, watchers } = fakeEnv()
    const clock = createClock(MINUTE_MS, env)
    const a = vi.fn()
    const b = vi.fn()
    const offA = clock.subscribe(a)
    const offB = clock.subscribe(b)
    expect(vi.getTimerCount()).toBe(1)
    expect(watchers()).toBe(1)
    vi.advanceTimersByTime(31_000)
    expect([a.mock.calls.length, b.mock.calls.length]).toEqual([1, 1])
    offA()
    expect(vi.getTimerCount()).toBe(1)
    vi.advanceTimersByTime(MINUTE_MS)
    expect([a.mock.calls.length, b.mock.calls.length]).toEqual([1, 2])
    offB()
    expect(vi.getTimerCount()).toBe(0)
    // 풀고 다시 구독해도 정상
    const c = vi.fn()
    clock.subscribe(c)
    vi.advanceTimersByTime(MINUTE_MS)
    expect(c).toHaveBeenCalledTimes(1)
  })

  it('알리는 도중에 구독을 풀거나 걸어도 풀린 구독자는 부르지 않고 나머지는 빠짐없이 부른다', () => {
    const { env } = fakeEnv()
    const clock = createClock(MINUTE_MS, env)
    const late = vi.fn()
    const removed = vi.fn()
    const last = vi.fn()
    let offRemoved = () => {}
    const offFirst = clock.subscribe(() => {
      offFirst() // 자기 자신을 풀고
      offRemoved() // 아직 안 불린 다른 구독자도 풀고
      clock.subscribe(late) // 새로 거는 구독자는 이번 알림에 부르지 않는다
    })
    offRemoved = clock.subscribe(removed)
    clock.subscribe(last)
    vi.advanceTimersByTime(31_000)
    expect(removed).not.toHaveBeenCalled()
    expect(last).toHaveBeenCalledTimes(1)
    expect(late).not.toHaveBeenCalled()
    vi.advanceTimersByTime(MINUTE_MS)
    expect(late).toHaveBeenCalledTimes(1)
  })

  it('화면이 숨으면 타이머가 알리지도 다시 걸리지도 않고, 다시 보이면 곧바로 알리고 다시 건다', () => {
    const { env, hide, show } = fakeEnv()
    const clock = createClock(MINUTE_MS, env)
    const cb = vi.fn()
    clock.subscribe(cb)
    vi.advanceTimersByTime(31_000)
    expect(cb).toHaveBeenCalledTimes(1)

    hide()
    vi.advanceTimersByTime(10 * MINUTE_MS) // 걸려 있던 타이머가 한 번 불려도 알리지 않는다
    expect(cb).toHaveBeenCalledTimes(1)
    expect(vi.getTimerCount()).toBe(0)

    show()
    expect(cb).toHaveBeenCalledTimes(2) // 다시 보이면 곧바로 (칸이 여러 번 넘어갔어도 한 번)
    expect(vi.getTimerCount()).toBe(1)
    vi.advanceTimersByTime(MINUTE_MS)
    expect(cb).toHaveBeenCalledTimes(3)
  })

  it('숨은 채로 구독하면 타이머를 걸지 않고, 보이게 되면 건다', () => {
    const { env, hide, show } = fakeEnv()
    hide()
    const clock = createClock(MINUTE_MS, env)
    const cb = vi.fn()
    clock.subscribe(cb)
    expect(vi.getTimerCount()).toBe(0)
    vi.advanceTimersByTime(5 * MINUTE_MS)
    expect(cb).not.toHaveBeenCalled()
    show()
    expect(vi.getTimerCount()).toBe(1)
    vi.advanceTimersByTime(MINUTE_MS)
    expect(cb.mock.calls.length).toBeGreaterThanOrEqual(2)
  })

  it('절전처럼 시각이 훌쩍 건너뛰어도 다음 알림에서 최신 칸을 읽는다', () => {
    const { env } = fakeEnv()
    const clock = createClock(10 * MINUTE_MS, env)
    const seen: number[] = []
    clock.subscribe(() => seen.push(clock.now()))
    const before = clock.now()
    vi.setSystemTime(START + 3 * HOUR) // 타이머는 그대로 남아 있다가 늦게 불린다
    vi.advanceTimersByTime(10 * MINUTE_MS)
    expect(seen.length).toBeGreaterThanOrEqual(1)
    expect(seen[0]).toBeGreaterThanOrEqual(before + 3 * HOUR)
  })

  it('칸이 24.8일보다 길어도 타이머는 한도 안에서 걸린다 (알림은 칸이 넘어갈 때까지 오지 않는다)', () => {
    const { env } = fakeEnv()
    const clock = createClock(400 * 24 * HOUR, env)
    const cb = vi.fn()
    const spy = vi.spyOn(globalThis, 'setTimeout')
    clock.subscribe(cb)
    expect(spy).toHaveBeenCalled()
    for (const call of spy.mock.calls) expect(call[1]).toBeLessThanOrEqual(MAX_TIMEOUT)
    spy.mockRestore()
  })
})

describe('시계 값으로 만드는 "n분 전" 글', () => {
  it('1분 시계가 한 칸 넘어가면 같은 기록의 "n분 전" 글이 바뀐다 (시계 없이 한 번 굳히던 때와 다르다)', () => {
    const { env } = fakeEnv()
    const clock = createClock(MINUTE_MS, env)
    const at = START - 5 * MINUTE_MS - 10_000 // 5분 10초 전에 재생
    const item: PlayStatItem = { key: 'ABC-123', code: 'ABC-123', name: 'ABC-123.mp4', count: 3, at }
    const described: Described[] = [{ label: 'ABC-123', title: null, open: undefined, hint: '' }]
    const rows: RewatchRow[] = [{ code: 'ABC-123', rating: 2, plays: 3, at, score: 0, jitter: 0 }]
    const titleAt = () => topBars([item], described, clock.now())[0].title
    const noteAt = () => rewatchNotes(rows, clock.now()).get('ABC-123')

    const first = titleAt()
    expect(first).toContain('마지막 4분 전')
    expect(noteAt()).toContain('마지막 재생 4분 전')

    const seen: string[] = []
    clock.subscribe(() => seen.push(titleAt() ?? ''))
    vi.advanceTimersByTime(31_000) // 03:01:00 칸으로
    expect(seen.at(-1)).toContain('마지막 5분 전')
    expect(noteAt()).toContain('마지막 재생 5분 전')
    vi.advanceTimersByTime(3 * MINUTE_MS)
    expect(seen.at(-1)).toContain('마지막 8분 전')

    // 칸 시작은 진짜 지금보다 늦지 않다: 방금 한 재생이 "-1분 전" 같은 글이 되지 않는다
    expect(relativeTime(Date.now() - 1, clock.now())).toBe('방금')
  })
})

describe('발매 연도 목록 (검색 화면)', () => {
  it('올해부터 1980년까지 내림차순이다 (모듈을 읽을 때 한 번 만들던 목록과 같은 모양)', () => {
    const before = (thisYear: number) => Array.from({ length: thisYear - 1979 }, (_, i) => thisYear - i)
    for (const year of [1980, 1981, 2026, 2027, 2100]) expect(releaseYears(year)).toEqual(before(year))
    const years = releaseYears(2026)
    expect(years).toHaveLength(47)
    expect([years[0], years.at(-1)]).toEqual([2026, 1980])
  })

  it('달 시작(useMonthStart의 값)에서 올해를 구한다: 연말의 달은 그 해, 1월 1일부터는 새해', () => {
    expect(yearOfMonthStart(monthStartOf(new Date(2026, 11, 31, 23, 59, 59)))).toBe(2026)
    expect(yearOfMonthStart(monthStartOf(new Date(2027, 0, 1, 0, 0, 0)))).toBe(2027)
    expect(yearOfMonthStart(monthStartOf(new Date(2026, 0, 1)))).toBe(2026)
  })

  it('새해를 넘기면 목록 맨 앞에 새해가 늘어난다 (12월 31일 밤 → 다음 달이 되는 순간)', () => {
    const eve = new Date(2026, 11, 31, 23, 59, 59)
    const list = (now: Date) => releaseYears(yearOfMonthStart(monthStartOf(now)))
    const before = list(eve)
    const after = list(new Date(eve.getTime() + msUntilNextMonth(eve)))
    expect(before[0]).toBe(2026)
    expect(after[0]).toBe(2027)
    expect(after).toEqual([2027, ...before])
  })
})

describe('새로 들어옴 배지', () => {
  const seenAt = (ago: number) => file('a.mp4', { firstSeen: Date.now() - ago })

  it('anyFreshAt: 기간(ms) 안에 처음 본 파일이 하나라도 있으면 참, 처음 본 때가 0(기록 전부터 있던 파일)이거나 기간이 지났으면 거짓', () => {
    const now = Date.now()
    expect(anyFreshAt([], NEW_BADGE_MS, now)).toBe(false)
    expect(anyFreshAt([file('a.mp4', { firstSeen: 0 })], NEW_BADGE_MS, now)).toBe(false)
    expect(anyFreshAt([seenAt(NEW_BADGE_MS)], NEW_BADGE_MS, now)).toBe(false) // 딱 하루는 지난 것
    expect(anyFreshAt([seenAt(NEW_BADGE_MS - 1)], NEW_BADGE_MS, now)).toBe(true)
    expect(anyFreshAt([seenAt(5 * NEW_BADGE_MS), seenAt(HOUR)], NEW_BADGE_MS, now)).toBe(true)
    // 지금 시각은 인수다: 같은 파일도 시각에 따라 달라진다
    const f = seenAt(HOUR)
    expect(anyFreshAt([f], NEW_BADGE_MS, now)).toBe(true)
    expect(anyFreshAt([f], NEW_BADGE_MS, now + NEW_BADGE_MS)).toBe(false)
  })

  it('거친 시계: 하루가 지나면 배지 판단이 한 번 뒤집히고, 그 사이에는 시계가 10분마다 깨울 뿐이다 (다시 그릴 필요가 없는 동안 값은 그대로)', () => {
    const { env } = fakeEnv()
    const clock = createClock(BADGE_CLOCK_MS, env)
    const files = [seenAt(23 * HOUR)] // 하루가 되기 1시간 전에 처음 봄
    const fresh = () => anyFreshAt(files, NEW_BADGE_MS, clock.now())
    expect(fresh()).toBe(true)

    const results: boolean[] = []
    let wakes = 0
    clock.subscribe(() => {
      wakes++
      results.push(fresh())
    })
    vi.advanceTimersByTime(30 * MINUTE_MS)
    expect(results.every(Boolean)).toBe(true)
    vi.advanceTimersByTime(HOUR) // 하루 + 30분 뒤: 사라졌다
    expect(fresh()).toBe(false)
    expect(results.at(-1)).toBe(false)
    // 뒤집힌 것은 한 번뿐이고 (true...true,false...false) 깨움은 10분에 한 번꼴이다
    const flips = results.filter((v, i) => i > 0 && v !== results[i - 1]).length
    expect(flips).toBe(1)
    expect(wakes).toBeGreaterThanOrEqual(9)
    expect(wakes).toBeLessThanOrEqual(10)
    // 배지 시계의 칸은 배지 기간에 견주어 작다 (최대 10분 늦게 사라짐)
    expect(BADGE_CLOCK_MS).toBe(10 * MINUTE_MS)
    expect(BADGE_CLOCK_MS * 100).toBeLessThan(NEW_BADGE_MS * 10)
  })

  it('NewBadge: 하루 안에 처음 본 파일이 있으면 배지를 그리고, 없으면 아무것도 그리지 않는다', () => {
    const html = (files: ReturnType<typeof seenAt>[], className: string) => renderToStaticMarkup(createElement(NewBadge, { files, className }))
    expect(html([seenAt(HOUR)], 'badge badge-new')).toBe('<span class="badge badge-new" title="하루 안에 새로 들어온 영상">새로 들어옴</span>')
    expect(html([seenAt(2 * HOUR), seenAt(9 * 24 * HOUR)], 'tile-new')).toContain('class="tile-new"')
    expect(html([seenAt(25 * HOUR)], 'badge badge-new')).toBe('')
    expect(html([file('a.mp4', { firstSeen: 0 })], 'badge badge-new')).toBe('')
    expect(html([], 'badge badge-new')).toBe('')
  })
})
