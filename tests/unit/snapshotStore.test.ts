import { describe, expect, it, vi } from 'vitest'
import { sameSelection, selectedSnapshot, snapshotStore } from '../../src/renderer/src/snapshotStore'

describe('화면의 선택 구독', () => {
  it('최신 상태를 먼저 공개하고 해제한 구독에는 알리지 않는다', () => {
    const store = snapshotStore(1)
    const read = vi.fn(() => store.get())
    const off = store.subscribe(read)
    store.set(1)
    expect(read).not.toHaveBeenCalled()
    store.set(2)
    expect(read).toHaveReturnedWith(2)
    off()
    store.set(3)
    expect(read).toHaveBeenCalledTimes(1)
    expect(store.get()).toBe(3)
  })

  it('다른 파일·진행 상태만 바뀌면 선택한 파일과 명령의 묶음을 유지한다', () => {
    const one = { width: 1920 }
    const two = { width: 1280 }
    const play = vi.fn()
    const store = snapshotStore({ files: [one, two], play, status: 0 })
    const get = selectedSnapshot(store.get, (v) => ({ file: v.files[0], play: v.play }))
    const initial = get()
    expect(get()).toBe(initial)
    store.set({ files: [one, { width: 640 }], play, status: 1 })
    expect(get()).toBe(initial)
    store.set({ ...store.get(), files: [{ width: 3840 }, two] })
    expect(get()).not.toBe(initial)
    expect(get().file.width).toBe(3840)
  })

  it('제목 완료·교정·null과 다른 품번으로 바뀐 선택을 구별한다', () => {
    const store = snapshotStore(new Map<string, string | null>())
    const first = selectedSnapshot(store.get, (m) => m.get('one'))
    expect(first()).toBeUndefined()
    store.set(new Map([['two', '다른 제목']]))
    expect(first()).toBeUndefined()
    store.set(new Map([...store.get(), ['one', '완료']]))
    expect(first()).toBe('완료')
    store.set(new Map([...store.get(), ['one', null]]))
    expect(first()).toBeNull()
    const second = selectedSnapshot(store.get, (m) => m.get('two'))
    expect(second()).toBe('다른 제목')
    // 전체 map 구독은 검색·정렬에 새 값을 전달한다.
    const all = selectedSnapshot(store.get, (m) => m)
    const before = all()
    store.set(new Map([...store.get(), ['two', '직접 고침']]))
    expect(all()).not.toBe(before)
    expect(second()).toBe('직접 고침')
  })

  it('주소 판·잠금·명령 변경은 놓치지 않고 Map·Set을 빈 객체로 보지 않는다', () => {
    const store = snapshotStore({ src: 'thumb?v=1', busy: false, play: vi.fn() })
    const get = selectedSnapshot(store.get, (v) => ({ ...v }))
    for (const patch of [{ src: 'thumb?v=2' }, { busy: true }, { play: vi.fn() }]) {
      const before = get()
      store.set({ ...store.get(), ...patch })
      expect(get()).not.toBe(before)
    }
    expect(sameSelection(new Map(), new Map())).toBe(false)
    expect(sameSelection(new Set(), new Set())).toBe(false)
    expect(sameSelection([], [])).toBe(false)
    expect(sameSelection({ missing: undefined }, { other: undefined })).toBe(false)
  })
})
