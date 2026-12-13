// 숨기기·잠금 때 창 소리 끄기: 이유가 하나라도 있으면 끄고, 모두 사라질 때만 켠다.
import { describe, expect, it } from 'vitest'
import { AudioGate } from '../../src/main/audioGate'

describe('AudioGate', () => {
  const make = () => {
    const calls: boolean[] = []
    return { calls, gate: new AudioGate((m) => calls.push(m)) }
  }

  it('숨기면 끄고 다시 보이면 켠다', () => {
    const { gate, calls } = make()
    gate.set('hidden', true)
    expect(gate.muted).toBe(true)
    gate.set('hidden', false)
    expect(gate.muted).toBe(false)
    expect(calls).toEqual([true, false])
  })

  it('잠겨 있으면 다시 보여도 켜지 않고, 푼 뒤에 켠다', () => {
    const { gate, calls } = make()
    gate.set('hidden', true)
    gate.set('locked', true)
    gate.set('hidden', false)
    expect(gate.muted).toBe(true)
    gate.set('locked', false)
    expect(gate.muted).toBe(false)
    expect(calls).toEqual([true, false])
  })

  it('상태가 바뀔 때만 적용한다 (같은 값을 되풀이해도 부르지 않는다)', () => {
    const { gate, calls } = make()
    gate.set('hidden', false)
    gate.set('locked', true)
    gate.set('locked', true)
    gate.set('hidden', true)
    expect(calls).toEqual([true])
  })
})
