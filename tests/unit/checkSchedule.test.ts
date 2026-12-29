// 작품 데이터 자동 확인의 때를 정하는 순수 함수: 한 달에 한 번, 실패하면 하루 뒤 켤 때 한 번만 다시 (소유자 결정 2026-10-12).
import { describe, expect, it } from 'vitest'
import type { DumpInfo } from '@shared/types'
import { afterCheckFailed, afterCheckOk, autoCheckDue, cleanCatalogState, DAY, type CatalogState } from '../../src/main/catalog/checkSchedule'

const HOUR = 3_600_000
const NOW = Date.UTC(2026, 9, 12, 12, 0, 0)
const latest: DumpInfo = { url: 'https://r18.dev/dumps/r18dotdev_dump_2026-10-06.sql.gz', date: '2026-10-06', sizeText: '1.2 GB' }
const state = (p: Partial<CatalogState> = {}): CatalogState => ({ lastCheck: null, latest: null, retryAt: null, lastOk: null, failed: null, ...p })

describe('autoCheckDue: 한 달 간격', () => {
  it('한 번도 확인한 적 없으면 한다', () => {
    expect(autoCheckDue(state(), NOW)).toBe(true)
  })

  it('29일은 아직, 30일부터 한다 (경계)', () => {
    expect(autoCheckDue(state({ lastCheck: NOW - 29 * DAY }), NOW)).toBe(false)
    expect(autoCheckDue(state({ lastCheck: NOW - 30 * DAY + 1 }), NOW)).toBe(false)
    expect(autoCheckDue(state({ lastCheck: NOW - 30 * DAY }), NOW)).toBe(true)
    expect(autoCheckDue(state({ lastCheck: NOW - 45 * DAY }), NOW)).toBe(true)
  })

  it('예전 일주일 간격이었으면 이제는 하지 않는다 (7일·8일·13일·14일·29일)', () => {
    for (const days of [7, 8, 13, 14, 29]) expect(autoCheckDue(state({ lastCheck: NOW - days * DAY }), NOW)).toBe(false)
  })

  it('시계가 뒤로 돌아가 마지막 확인이 미래이면 한다 (몇 달씩 막히지 않게)', () => {
    expect(autoCheckDue(state({ lastCheck: NOW + 1 }), NOW)).toBe(true)
    expect(autoCheckDue(state({ lastCheck: NOW + 400 * DAY }), NOW)).toBe(true)
    // 지금과 같은 때는 방금 한 것
    expect(autoCheckDue(state({ lastCheck: NOW }), NOW)).toBe(false)
  })
})

describe('실패 뒤 다시 묻기: 하루 뒤 켤 때 한 번', () => {
  it('실패하면 24시간 뒤부터 다시 묻는다: 23시간 59분은 안 하고 24시간은 한다', () => {
    const failed = afterCheckFailed(state({ lastCheck: NOW - 40 * DAY }), NOW, true)
    expect(failed).toMatchObject({ lastCheck: NOW, retryAt: NOW + DAY })
    expect(autoCheckDue(failed, NOW)).toBe(false)
    expect(autoCheckDue(failed, NOW + 23 * HOUR)).toBe(false)
    expect(autoCheckDue(failed, NOW + 24 * HOUR - 1)).toBe(false)
    expect(autoCheckDue(failed, NOW + 24 * HOUR)).toBe(true)
    // 며칠 뒤에 켜도 다시 묻는다 (한 달을 기다리지 않는다)
    expect(autoCheckDue(failed, NOW + 5 * DAY)).toBe(true)
  })

  it('다시 묻기도 실패하면 더 묻지 않고 마지막 확인에서 한 달 뒤', () => {
    const first = afterCheckFailed(state({ lastCheck: NOW - 40 * DAY }), NOW, true)
    const retryAt = NOW + DAY
    const second = afterCheckFailed(first, retryAt, true)
    expect(second).toMatchObject({ lastCheck: retryAt, retryAt: null })
    expect(autoCheckDue(second, retryAt)).toBe(false)
    expect(autoCheckDue(second, retryAt + 29 * DAY)).toBe(false)
    expect(autoCheckDue(second, retryAt + 30 * DAY - 1)).toBe(false)
    expect(autoCheckDue(second, retryAt + 30 * DAY)).toBe(true)
  })

  it('다시 묻기가 성공하면 표시를 지우고 그때부터 한 달', () => {
    const first = afterCheckFailed(state({ lastCheck: NOW - 40 * DAY }), NOW, true)
    const retryAt = NOW + DAY + 3 * HOUR
    const ok = afterCheckOk(first, latest, retryAt)
    expect(ok).toStrictEqual({ lastCheck: retryAt, latest, retryAt: null, lastOk: retryAt, failed: null })
    expect(autoCheckDue(ok, retryAt + 29 * DAY)).toBe(false)
    expect(autoCheckDue(ok, retryAt + 30 * DAY)).toBe(true)
  })

  it('실패해도 알던 최신 덤프와 필드는 그대로 둔다', () => {
    const before = state({ lastCheck: NOW - 31 * DAY, latest })
    expect(afterCheckFailed(before, NOW, true).latest).toBe(latest)
    // 입력은 바꾸지 않는다
    expect(before).toStrictEqual(state({ lastCheck: NOW - 31 * DAY, latest }))
  })

  it('수동 확인이 실패해도 같은 규칙: 하루 뒤 자동으로 한 번', () => {
    const failed = afterCheckFailed(state({ lastCheck: NOW - 2 * DAY, latest }), NOW, false)
    expect(failed).toMatchObject({ lastCheck: NOW, retryAt: NOW + DAY })
    expect(autoCheckDue(failed, NOW + 23 * HOUR)).toBe(false)
    expect(autoCheckDue(failed, NOW + 24 * HOUR)).toBe(true)
    // 그 자동 다시 묻기가 실패하면 한 달
    expect(afterCheckFailed(failed, NOW + 24 * HOUR, true)).toMatchObject({ lastCheck: NOW + 24 * HOUR, retryAt: null })
  })

  it('다시 묻기를 기다리는 중 수동 확인이 또 실패하면 하루 뒤로 미룬다 (사람이 누른 횟수만큼만, 자동은 한 번)', () => {
    const first = afterCheckFailed(state({ lastCheck: NOW - 40 * DAY }), NOW, true)
    const again = afterCheckFailed(first, NOW + 3 * HOUR, false)
    expect(again).toMatchObject({ lastCheck: NOW + 3 * HOUR, retryAt: NOW + 3 * HOUR + DAY })
    // 자동 확인이 연달아 실패해도 두 번째에서 끝난다
    expect(afterCheckFailed(again, NOW + 3 * HOUR + DAY, true).retryAt).toBeNull()
  })

  it('수동 확인이 성공하면 다시 묻기 표시를 지우고 그때부터 한 달', () => {
    const pending = afterCheckFailed(state({ lastCheck: NOW - 40 * DAY }), NOW, true)
    const ok = afterCheckOk(pending, latest, NOW + 2 * HOUR)
    expect(ok.retryAt).toBeNull()
    expect(autoCheckDue(ok, NOW + 2 * HOUR + 29 * DAY)).toBe(false)
    expect(autoCheckDue(ok, NOW + 2 * HOUR + 30 * DAY)).toBe(true)
  })

  it('시계가 뒤로 돌아가 다시 묻기 시각이 하루보다 먼 미래이면 한다', () => {
    expect(autoCheckDue(state({ lastCheck: NOW, retryAt: NOW + DAY }), NOW)).toBe(false)
    expect(autoCheckDue(state({ lastCheck: NOW, retryAt: NOW + DAY + 1 }), NOW)).toBe(true)
  })
})

describe('사이트가 앱의 요청을 거부함 (봇 확인·403)', () => {
  it('다시 묻기를 걸지 않고, 한 달이 지나도 자동으로는 묻지 않는다', () => {
    const ok = afterCheckOk(state(), latest, NOW - 31 * DAY)
    const blocked = afterCheckFailed(ok, NOW, true, true)
    expect(blocked).toStrictEqual({ lastCheck: NOW, latest, retryAt: null, lastOk: NOW - 31 * DAY, failed: 'blocked' })
    expect(autoCheckDue(blocked, NOW + DAY)).toBe(false)
    expect(autoCheckDue(blocked, NOW + 400 * DAY)).toBe(false)
  })

  it('수동 확인이 성공하면 자동 확인이 다시 시작된다', () => {
    const ok = afterCheckOk(afterCheckFailed(state(), NOW, false, true), latest, NOW + DAY)
    expect(ok.failed).toBeNull()
    expect(autoCheckDue(ok, NOW + 31 * DAY)).toBe(true)
  })
})

describe('cleanCatalogState: 옛 상태 파일', () => {
  const defaults = state()

  it('retryAt이 없던 옛 파일은 null로 읽는다 (나머지는 그대로)', () => {
    expect(cleanCatalogState({ lastCheck: 123, latest }, defaults)).toStrictEqual(state({ lastCheck: 123, latest }))
    expect(cleanCatalogState({ lastCheck: null, latest: null }, defaults)).toStrictEqual(state())
  })

  it('새 파일은 그대로', () => {
    const s = state({ lastCheck: 5, latest, lastOk: 4, failed: 'blocked' })
    expect(cleanCatalogState({ ...s }, defaults)).toStrictEqual(s)
  })

  it('failed가 없던 옛 파일: 다시 묻기가 걸려 있으면 실패로 읽는다', () => {
    expect(cleanCatalogState({ lastCheck: 5, latest, retryAt: 9 }, defaults)).toStrictEqual(state({ lastCheck: 5, latest, retryAt: 9, failed: 'error' }))
    expect(cleanCatalogState({ lastCheck: 5, latest, failed: 'x', lastOk: 'y' }, defaults)).toStrictEqual(state({ lastCheck: 5, latest }))
  })

  it('파일이 비었거나 모양이 틀리면 기본값', () => {
    for (const bad of [undefined, null, 3, 'x', [], true]) expect(cleanCatalogState(bad, defaults)).toStrictEqual(state())
    expect(cleanCatalogState({}, defaults)).toStrictEqual(state())
  })

  it('숫자가 아닌 시각·모양이 틀린 latest는 null로 둔다', () => {
    expect(cleanCatalogState({ lastCheck: '1', latest: 'x', retryAt: NaN }, defaults)).toStrictEqual(state())
    expect(cleanCatalogState({ lastCheck: Infinity, latest: [], retryAt: '2' }, defaults)).toStrictEqual(state())
  })

  it('JSON으로 쓰고 읽어도 같다', () => {
    const s = state({ lastCheck: NOW, latest, retryAt: NOW + DAY, failed: 'error' })
    expect(cleanCatalogState(JSON.parse(JSON.stringify(s)), defaults)).toStrictEqual(s)
  })
})
