import { describe, expect, it, vi } from 'vitest'
import { ConfirmController } from '../../src/renderer/src/confirmController'

const setup = () => {
  const controller = new ConfirmController()
  controller.setEnabled(true)
  return controller
}

describe('앱 확인 창의 순수 제어', () => {
  it('확인을 명시적으로 누르기 전에는 실행하지 않는다', async () => {
    const controller = setup()
    const run = vi.fn()
    const pending = controller.request({}, '긴 계획\n\n파일 목록').then((ok) => {
      if (ok === true) run()
    })
    await Promise.resolve()
    expect(run).not.toHaveBeenCalled()
    expect(controller.getSnapshot()?.text).toBe('긴 계획\n\n파일 목록')
    controller.answer(controller.getSnapshot()!.id, true)
    await pending
    expect(run).toHaveBeenCalledTimes(1)
    expect(controller.getSnapshot()).toBeNull()
  })

  it.each(['취소 단추', 'Esc', '닫기 단추', '배경 닫기'])('%s는 실행하지 않고 false를 돌려준다', async () => {
    const controller = setup()
    const run = vi.fn()
    const pending = controller.request({}, '작업').then((ok) => {
      if (ok === true) run()
    })
    controller.answer(controller.getSnapshot()!.id, false)
    await pending
    expect(run).not.toHaveBeenCalled()
  })

  it.each(['잠금', '앱 종료', '확인 창 unmount'])('%s 때 기다리는 요청을 취소하고 다음 요청도 받지 않는다', async () => {
    const controller = setup()
    const pending = controller.request({}, '작업')
    controller.setEnabled(false)
    expect(await pending).toBe(false)
    expect(await controller.request({}, '다음 작업')).toBe(false)
    expect(controller.getSnapshot()).toBeNull()
  })

  it('요청 화면이 unmount되면 그 화면의 확인만 취소한다', async () => {
    const controller = setup()
    const owner = {}
    const pending = controller.request(owner, '작업')
    controller.cancel({})
    expect(controller.getSnapshot()).not.toBeNull()
    controller.cancel(owner)
    expect(await pending).toBe(false)
  })

  it('화면 이동으로 취소한 창의 늦은 확인은 새 창을 승인하지 못한다', async () => {
    const controller = setup()
    const first = controller.request({}, '첫 작업')
    const oldId = controller.getSnapshot()!.id
    controller.cancel()
    const second = controller.request({}, '새 작업')
    controller.answer(oldId, true)
    expect(await first).toBe(false)
    expect(controller.getSnapshot()?.text).toBe('새 작업')
    controller.cancel()
    expect(await second).toBe(false)
  })

  it('중복 호출은 false이고 뒤에 큐로 남기지 않는다', async () => {
    const controller = setup()
    const owner = {}
    const pending = controller.request(owner, '첫 작업')
    expect(await controller.request(owner, '중복 작업')).toBe(false)
    expect(await controller.request({}, '다른 작업')).toBe(false)
    controller.answer(controller.getSnapshot()!.id, true)
    expect(await pending).toBe(true)
    expect(controller.getSnapshot()).toBeNull()
  })

  it('중복 확인 클릭과 취소 뒤 늦은 클릭은 한 번만 처리한다', async () => {
    const controller = setup()
    const pending = controller.request({}, '작업')
    const id = controller.getSnapshot()!.id
    controller.answer(id, false)
    controller.answer(id, true)
    expect(await pending).toBe(false)
  })

  it('화면이 준비되지 않았으면 확인 요청을 거절한다', async () => {
    const controller = new ConfirmController()
    expect(await controller.request({}, '작업')).toBe(false)
    expect(controller.getSnapshot()).toBeNull()
  })

  it('구독에 열기·닫기를 알리고 구독을 떼면 더 알리지 않는다', async () => {
    const controller = setup()
    const listener = vi.fn()
    const off = controller.subscribe(listener)
    const pending = controller.request({}, '작업')
    controller.cancel()
    expect(await pending).toBe(false)
    expect(listener).toHaveBeenCalledTimes(2)
    off()
    const next = controller.request({}, '다음')
    controller.cancel()
    await next
    expect(listener).toHaveBeenCalledTimes(2)
  })
})
