// 시간이 지나면 바뀌는 화면 글·표시를 위한 거친 시계 ("n분 전", 새로 들어옴 배지).
// 렌더 중에 Date.now()를 읽으면 다시 그리기 전까지 값이 굳는다. 그래서 시각을 "칸(period)"으로 끊어 두고,
// 모듈마다 시계 하나가 칸이 넘어갈 때만 구독자에게 알린다 (useSyncExternalStore).
//  - 카드마다 타이머를 두지 않는다: 시계도 타이머도 모듈마다 하나, 구독자가 있을 때만 돈다
//  - 화면이 숨으면 타이머를 멈추고, 다시 보이면(절전 뒤에도) 곧바로 알린다
// 칸 계산(bucketOf·waitUntilNext)은 window를 읽지 않는 순수 함수다.
import { useSyncExternalStore } from 'react'
import type { VideoFile } from '@shared/videoTypes'
import { isFresh } from './videoFormat'

export const MINUTE_MS = 60_000

/** setTimeout이 받는 가장 긴 지연 (약 24.8일). 넘으면 바로 불린다 */
export const MAX_TIMEOUT = 2 ** 31 - 1

/** now가 속한 칸의 시작 */
export function bucketOf(now: number, period: number): number {
  return Math.floor(now / period) * period
}

/**
 * 다음 칸이 시작할 때까지 기다릴 시간(ms). 타이머가 경계보다 먼저 불리지 않게 slack만큼 더 기다린다.
 * 1 이상 MAX_TIMEOUT 이하로 자른다 (칸이 24.8일보다 길면 여러 번에 나눠 기다린다)
 */
export function waitUntilNext(now: number, period: number, slack = 50): number {
  return Math.min(MAX_TIMEOUT, Math.max(1, bucketOf(now, period) + period - now + slack))
}

/** 시계가 기대는 바깥 세상 (시험에서는 가짜로 바꾼다) */
export interface ClockEnv {
  now(): number
  /** 화면이 보이는가 */
  visible(): boolean
  /** 화면이 다시 보이면 cb를 부른다. 거는 것을 푸는 함수를 돌려준다 */
  onShow(cb: () => void): () => void
}

const browserEnv: ClockEnv = {
  now: () => Date.now(),
  visible: () => typeof document === 'undefined' || document.visibilityState === 'visible',
  onShow: (cb) => {
    if (typeof document === 'undefined') return () => {}
    const show = () => {
      if (document.visibilityState === 'visible') cb()
    }
    document.addEventListener('visibilitychange', show)
    window.addEventListener('focus', show)
    return () => {
      document.removeEventListener('visibilitychange', show)
      window.removeEventListener('focus', show)
    }
  },
}

export interface Clock {
  /** 지금이 속한 칸의 시작 (ms). 칸이 넘어가기 전에는 같은 값이다 */
  now(): number
  /** 칸이 넘어갈 때 cb를 부른다. 푸는 함수를 돌려준다 */
  subscribe(cb: () => void): () => void
}

/** period(ms)마다 값이 바뀌는 시계. 구독자가 하나도 없으면 타이머도 없다 */
export function createClock(period: number, env: ClockEnv = browserEnv): Clock {
  const listeners = new Set<() => void>()
  let timer: ReturnType<typeof setTimeout> | undefined
  let unwatch: (() => void) | undefined

  const stop = () => {
    clearTimeout(timer)
    timer = undefined
  }
  // 알리는 도중에 구독을 풀거나 거는 일이 있어도 되도록 사본을 돌고, 이미 풀린 구독자는 건너뛴다
  const notify = () => {
    for (const cb of Array.from(listeners)) if (listeners.has(cb)) cb()
  }
  const arm = () => {
    stop()
    if (!listeners.size || !env.visible()) return
    timer = setTimeout(
      () => {
        timer = undefined
        if (env.visible()) notify()
        // 숨겨져 있으면 다시 걸지 않는다 (다시 보일 때 onShow가 건다)
        arm()
      },
      waitUntilNext(env.now(), period),
    )
  }

  return {
    now: () => bucketOf(env.now(), period),
    subscribe: (cb) => {
      listeners.add(cb)
      if (listeners.size === 1) {
        unwatch = env.onShow(() => {
          // 절전·창 숨김 뒤에는 칸이 여러 번 넘어갔을 수 있다: 값이 그대로면 구독자(React)가 다시 그리지 않는다
          notify()
          arm()
        })
      }
      if (timer === undefined) arm()
      return () => {
        listeners.delete(cb)
        if (!listeners.size) {
          stop()
          unwatch?.()
          unwatch = undefined
        }
      }
    },
  }
}

const minuteClock = createClock(MINUTE_MS)
const noSubscribe = () => () => {}

/**
 * 1분마다 바뀌는 지금(ms). "n분 전" 글을 만드는 순수 함수(topBars·rewatchNotes 등)에 now로 넘긴다.
 * active가 아니면(가려진 화면) 구독하지 않아 깨우지 않는다. 다시 active가 되어 그릴 때 최신 값을 읽는다.
 */
export function useMinuteNow(active = true): number {
  return useSyncExternalStore(active ? minuteClock.subscribe : noSubscribe, minuteClock.now, minuteClock.now)
}

// ---------- 새로 들어옴 배지 ----------

/** 배지 시계의 칸. 배지 기간(하루)에 견주어 10분 늦게 사라지는 정도면 되고, 카드 수백 개를 깨우는 일이 10분에 한 번뿐이다 */
export const BADGE_CLOCK_MS = 10 * MINUTE_MS
const badgeClock = createClock(BADGE_CLOCK_MS)

/** files 중 ms 안에 처음 본 것이 있는가 (지금은 시계가 알려 준 now) */
export function anyFreshAt(files: readonly VideoFile[], ms: number, now: number): boolean {
  return files.some((f) => isFresh(f, ms, now))
}

/**
 * files 중 ms 안에 처음 본 것이 있는가. 거친 시계가 칸을 넘길 때 다시 판단한다.
 * 스냅샷이 참·거짓이라 판단이 뒤집힌 배지만 다시 그려진다 (카드 전체는 시계를 읽지 않는다)
 */
export function useAnyFresh(files: readonly VideoFile[], ms: number): boolean {
  const get = () => anyFreshAt(files, ms, badgeClock.now())
  return useSyncExternalStore(badgeClock.subscribe, get, get)
}

// ---------- 올해 ----------

/** 달 시작 시각(useMonthStart의 값)이 속한 해. 달이 바뀔 때만 값이 바뀌므로 새해를 넘기면 이 값도 바뀐다 */
export function yearOfMonthStart(monthStart: number): number {
  return new Date(monthStart).getFullYear()
}

/** 발매 연도 선택 목록: 올해부터 1980년까지 (최근 해가 위) */
export function releaseYears(thisYear: number): number[] {
  return Array.from({ length: thisYear - 1979 }, (_, i) => thisYear - i)
}
