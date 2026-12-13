import { afterEach, describe, expect, it, vi } from 'vitest'
import { TabStateQuit } from '../../src/main/tabStateQuit'

describe('종료 전에 마지막 탭 위치 받기', () => {
  afterEach(() => vi.useRealTimers())

  it('화면 응답까지 기다리고 창 닫기·app.quit이 함께 와도 한 번만 요청한다', async () => {
    vi.useFakeTimers()
    const save = new TabStateQuit()
    const send = vi.fn()
    const first = save.request(send)
    expect(save.ready).toBe(false)
    expect(save.request(send)).toBe(first)
    expect(send).toHaveBeenCalledOnce()
    save.saved()
    await first
    expect(save.ready).toBe(true)
    expect(vi.getTimerCount()).toBe(0)
    expect(save.request(send)).toBe(first)
    expect(send).toHaveBeenCalledOnce()
  })

  it('메모 저장 실패는 종료를 취소하고 다음 닫기에서 다시 저장한다', async () => {
    const quit = new TabStateQuit()
    const send = vi.fn()
    const first = quit.request(send)
    quit.saved(false)
    expect(await first).toBe(false)
    expect(quit.ready).toBe(false)
    const second = quit.request(send)
    quit.saved(true)
    expect(await second).toBe(true)
    expect(send).toHaveBeenCalledTimes(2)
  })

  it('화면이 저장 중임을 알렸으면 느린 메모 저장도 기다린다', async () => {
    vi.useFakeTimers()
    const quit = new TabStateQuit()
    const pending = quit.request(() => {})
    quit.saving()
    vi.advanceTimersByTime(5000)
    expect(quit.ready).toBe(false)
    quit.saved(false)
    expect(await pending).toBe(false)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('화면이 응답하지 못해도 1.5초 뒤 종료를 허용한다', async () => {
    vi.useFakeTimers()
    const save = new TabStateQuit()
    // 평소 저장은 아직 시작하지 않은 종료 대기를 완료하지 않는다.
    save.saved()
    expect(save.ready).toBe(false)
    const waiting = save.request(() => {})
    vi.advanceTimersByTime(1499)
    expect(save.ready).toBe(false)
    vi.advanceTimersByTime(1)
    await waiting
    expect(save.ready).toBe(true)
    save.saved()
    expect(vi.getTimerCount()).toBe(0)
  })
})
