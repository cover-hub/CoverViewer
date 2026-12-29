// 뷰어의 순수 계산 (viewerLogic.ts): 확대 제한·한 점 중심 확대·원본 크기, 키 → 할 일 (이벤트를 막는 방법 포함).
import { describe, expect, it } from 'vitest'
import {
  actualSizeZoom,
  clampZoom,
  MAX_ZOOM,
  mergePage,
  NO_ZOOM,
  pageToLoad,
  skimAdvances,
  stepSample,
  viewerKeyAction,
  zoomAround,
  type ViewerKey,
} from '../../src/renderer/src/viewerLogic'

describe('확대', () => {
  it('1배 이하면 맞춤 (같은 값을 돌려줘 다시 그리지 않게)', () => {
    expect(clampZoom({ s: 1, x: -30, y: 5 }, 100, 50)).toBe(NO_ZOOM)
    expect(clampZoom({ s: 0.5, x: 0, y: 0 }, 100, 50)).toBe(NO_ZOOM)
  })

  it('확대한 그림이 자리 안의 빈 곳을 보이지 않게', () => {
    // 2배, 자리 100×50: x는 -100~0, y는 -50~0
    expect(clampZoom({ s: 2, x: 10, y: 10 }, 100, 50)).toEqual({ s: 2, x: 0, y: 0 })
    expect(clampZoom({ s: 2, x: -150, y: -80 }, 100, 50)).toEqual({ s: 2, x: -100, y: -50 })
    expect(clampZoom({ s: 2, x: -30, y: -20 }, 100, 50)).toEqual({ s: 2, x: -30, y: -20 })
  })

  it('한 점을 중심으로: 그 점 아래의 그림 자리는 그대로', () => {
    const z = zoomAround(NO_ZOOM, 2, 50, 25)
    expect(z).toEqual({ s: 2, x: -50, y: -25 })
    const z2 = zoomAround(z, 1.25, 10, 10)
    expect(z2).toEqual({ s: 2.5, x: -65, y: -33.75 })
    // 점 (10,10) 아래의 그림 좌표가 같다
    expect((10 - z2.x) / z2.s).toBeCloseTo((10 - z.x) / z.s)
    expect((10 - z2.y) / z2.s).toBeCloseTo((10 - z.y) / z.s)
  })

  it('1배~최대 배율', () => {
    expect(zoomAround({ s: 6, x: 0, y: 0 }, 2, 0, 0).s).toBe(MAX_ZOOM)
    expect(zoomAround({ s: 1.2, x: -5, y: -5 }, 0.5, 0, 0)).toEqual({ s: 1, x: 0 - (0 + 5) * (1 / 1.2), y: 0 - (0 + 5) * (1 / 1.2) })
    // 1배가 되면 자리 제한에서 맞춤으로
    expect(clampZoom(zoomAround({ s: 1.2, x: -5, y: -5 }, 0.5, 0, 0), 100, 100)).toBe(NO_ZOOM)
  })

  it('원본 크기: 화면 1픽셀 = 그림 1픽셀, 가운데', () => {
    expect(actualSizeZoom(800, 600, 1600, 1200)).toEqual({ s: 2, x: -400, y: -300 })
    // 더 많이 줄어든 쪽(세로) 기준
    expect(actualSizeZoom(800, 600, 1600, 2400)).toEqual({ s: 4, x: -1200, y: -900 })
    // 그림이 자리보다 작으면 1배 (맞춤)
    expect(actualSizeZoom(800, 600, 400, 300)).toEqual({ s: 1, x: 0, y: 0 })
    // 최대 배율까지
    expect(actualSizeZoom(800, 600, 10000, 10000).s).toBe(MAX_ZOOM)
  })
})

describe('뷰어 키', () => {
  const key = (k: string, p: Partial<ViewerKey> = {}): ViewerKey => ({ key: k, code: '', altKey: false, ctrlKey: false, metaKey: false, shiftKey: false, typing: false, ...p })
  const cover = { cover: true }
  const sample = { cover: false }

  it('입력 칸에서는 단축키를 받지 않고, Esc는 포커스만 뺀다 (뒤로 가기·평점보다 먼저)', () => {
    expect(viewerKeyAction(key('Escape', { typing: true }), cover)).toEqual({ kind: 'typing', blur: true })
    expect(viewerKeyAction(key('f', { typing: true }), cover)).toEqual({ kind: 'typing', blur: false })
    expect(viewerKeyAction(key('Backspace', { typing: true }), cover)).toEqual({ kind: 'typing', blur: false })
    expect(viewerKeyAction(key('ArrowLeft', { typing: true, altKey: true }), cover)).toEqual({ kind: 'typing', blur: false })
    expect(viewerKeyAction(key('!', { typing: true, shiftKey: true, code: 'Digit1' }), cover)).toEqual({ kind: 'typing', blur: false })
  })

  it('뒤로 가기: Alt+←, Backspace (Ctrl·Meta와 함께면 아님). 샘플·영상이면 표지로', () => {
    expect(viewerKeyAction(key('ArrowLeft', { altKey: true }), cover)).toEqual({ kind: 'back', toCover: false })
    expect(viewerKeyAction(key('ArrowLeft', { altKey: true }), sample)).toEqual({ kind: 'back', toCover: true })
    expect(viewerKeyAction(key('Backspace'), cover)).toEqual({ kind: 'back', toCover: false })
    expect(viewerKeyAction(key('Backspace'), sample)).toEqual({ kind: 'back', toCover: true })
    expect(viewerKeyAction(key('Backspace', { shiftKey: true }), cover)).toEqual({ kind: 'back', toCover: false })
    expect(viewerKeyAction(key('Backspace', { altKey: true }), cover)).toEqual({ kind: 'back', toCover: false })
    expect(viewerKeyAction(key('Backspace', { ctrlKey: true }), cover)).toEqual({ kind: 'ignore' })
    expect(viewerKeyAction(key('Backspace', { metaKey: true }), cover)).toEqual({ kind: 'ignore' })
    // Ctrl+Alt+←도 뒤로 가기 (Alt+←가 먼저)
    expect(viewerKeyAction(key('ArrowLeft', { altKey: true, ctrlKey: true }), cover)).toEqual({ kind: 'back', toCover: false })
  })

  it('앞으로 가기: Alt+→ (샘플을 보는 중에도, 입력 칸에서는 아님)', () => {
    expect(viewerKeyAction(key('ArrowRight', { altKey: true }), cover)).toEqual({ kind: 'forward' })
    expect(viewerKeyAction(key('ArrowRight', { altKey: true }), { cover: false, sample: true })).toEqual({ kind: 'forward' })
    expect(viewerKeyAction(key('ArrowRight', { altKey: true, typing: true }), cover)).toEqual({ kind: 'typing', blur: false })
  })

  it('Alt·Ctrl·Meta 조합은 받지 않는다', () => {
    for (const p of [{ altKey: true }, { ctrlKey: true }, { metaKey: true }]) {
      expect(viewerKeyAction(key('f', p), cover)).toEqual({ kind: 'ignore' })
      expect(viewerKeyAction(key('Escape', p), cover)).toEqual({ kind: 'ignore' })
    }
    for (const p of [{ ctrlKey: true }, { metaKey: true }]) expect(viewerKeyAction(key('ArrowRight', p), cover)).toEqual({ kind: 'ignore' })
    expect(viewerKeyAction(key('@', { ctrlKey: true, shiftKey: true, code: 'Digit2' }), cover)).toEqual({ kind: 'ignore' })
  })

  it('내 평점: Shift+숫자 0~4 (위 줄·숫자판, 글자 대신 자리로 본다)', () => {
    expect(viewerKeyAction(key('!', { shiftKey: true, code: 'Digit1' }), cover)).toEqual({ kind: 'rate', rating: 1 })
    expect(viewerKeyAction(key('$', { shiftKey: true, code: 'Digit4' }), cover)).toEqual({ kind: 'rate', rating: 4 })
    expect(viewerKeyAction(key(')', { shiftKey: true, code: 'Digit0' }), sample)).toEqual({ kind: 'rate', rating: 0 })
    expect(viewerKeyAction(key('End', { shiftKey: true, code: 'Numpad1' }), cover)).toEqual({ kind: 'rate', rating: 1 })
    // 5 이상은 평점이 아니다 (글자로 본다: 모르는 키)
    expect(viewerKeyAction(key('%', { shiftKey: true, code: 'Digit5' }), cover)).toEqual({ kind: 'command', command: null })
    // Shift 없이 1·0은 확대
    expect(viewerKeyAction(key('1', { code: 'Digit1' }), cover)).toEqual({ kind: 'command', command: 'actualSize' })
    expect(viewerKeyAction(key('0', { code: 'Digit0' }), cover)).toEqual({ kind: 'command', command: 'zoomReset' })
  })

  it('누르고 있는 키는 넘기기·확대만 되풀이하고, 나머지는 한 번만 한다', () => {
    const held = (k: string, p: Partial<ViewerKey> = {}, state: { cover: boolean; sample?: boolean } = cover) => viewerKeyAction(key(k, { ...p, repeat: true }), state)
    for (const [k, c] of [
      ['ArrowLeft', 'prev'],
      ['ArrowRight', 'next'],
      ['+', 'zoomIn'],
      ['-', 'zoomOut'],
    ])
      expect(held(k)).toEqual({ kind: 'command', command: c })
    expect(held('ArrowRight', {}, { cover: false, sample: true })).toEqual({ kind: 'command', command: 'nextSample' })
    for (const k of ['c', 'f', 'p', 's', 'v', 'i', 'r', '0', '1', 'Escape', 'Backspace']) expect([k, held(k)]).toEqual([k, { kind: 'held' }])
    expect(held('!', { shiftKey: true, code: 'Digit1' })).toEqual({ kind: 'held' })
    expect(held('ArrowLeft', { altKey: true })).toEqual({ kind: 'held' })
    expect(held('ArrowRight', { altKey: true })).toEqual({ kind: 'held' })
    // 입력 칸·받지 않는 조합·모르는 키는 그대로
    expect(held('f', { typing: true })).toEqual({ kind: 'typing', blur: false })
    expect(held('f', { ctrlKey: true })).toEqual({ kind: 'ignore' })
    expect(held('q')).toEqual({ kind: 'command', command: null })
  })

  it('단축키', () => {
    const table: [string, string][] = [
      ['ArrowLeft', 'prev'],
      ['ArrowRight', 'next'],
      ['+', 'zoomIn'],
      ['=', 'zoomIn'],
      ['-', 'zoomOut'],
      ['0', 'zoomReset'],
      ['1', 'actualSize'],
      ['i', 'togglePanel'],
      ['I', 'togglePanel'],
      ['r', 'toggleSide'],
      ['R', 'toggleSide'],
      ['v', 'toggleSkim'],
      ['V', 'toggleSkim'],
      ['f', 'favorite'],
      ['F', 'favorite'],
      ['c', 'checked'],
      ['C', 'checked'],
      ['s', 'save'],
      ['S', 'save'],
      ['p', 'play'],
      ['P', 'play'],
    ]
    for (const [k, c] of table) {
      expect(viewerKeyAction(key(k), cover)).toEqual({ kind: 'command', command: c })
      // Shift만 함께 눌러도 같다 (대문자)
      expect(viewerKeyAction(key(k, { shiftKey: true, code: 'KeyX' }), sample)).toEqual({ kind: 'command', command: c })
    }
  })

  it('Esc: 샘플·영상이면 표지로, 표지면 닫기', () => {
    expect(viewerKeyAction(key('Escape'), cover)).toEqual({ kind: 'command', command: 'close' })
    expect(viewerKeyAction(key('Escape'), sample)).toEqual({ kind: 'command', command: 'toCover' })
  })

  it('모르는 키는 할 일 없음 (뒤 화면으로는 보내지 않는다)', () => {
    for (const k of ['ArrowUp', 'ArrowDown', 'Enter', ' ', 'x', '2', 'Tab', 'Delete']) expect(viewerKeyAction(key(k), cover)).toEqual({ kind: 'command', command: null })
  })
})

describe('샘플을 보는 중의 ←/→', () => {
  const key = (k: string): ViewerKey => ({ key: k, code: '', altKey: false, ctrlKey: false, metaKey: false, shiftKey: false, typing: false })
  it('샘플 이미지를 보는 중이면 샘플 넘기기, 아니면 작품 넘기기', () => {
    const sampleView = { cover: false, sample: true }
    expect(viewerKeyAction(key('ArrowLeft'), sampleView)).toEqual({ kind: 'command', command: 'prevSample' })
    expect(viewerKeyAction(key('ArrowRight'), sampleView)).toEqual({ kind: 'command', command: 'nextSample' })
    expect(viewerKeyAction(key('ArrowRight'), { cover: false })).toEqual({ kind: 'command', command: 'next' })
    expect(viewerKeyAction(key('ArrowRight'), { cover: true })).toEqual({ kind: 'command', command: 'next' })
  })
  it('샘플 넘기기는 처음·끝에서 멈춘다', () => {
    expect(stepSample(0, -1, 5)).toBeNull()
    expect(stepSample(4, 1, 5)).toBeNull()
    expect(stepSample(2, 1, 5)).toBe(3)
    expect(stepSample(2, -1, 5)).toBe(1)
    expect(stepSample(0, 1, 0)).toBeNull()
  })
})

describe('훑는 모드', () => {
  it('켜져 있을 때 즐겨찾기·확인만 다음 작품으로 넘어간다', () => {
    expect(skimAdvances('favorite', true)).toBe(true)
    expect(skimAdvances('checked', true)).toBe(true)
    expect(skimAdvances('favorite', false)).toBe(false)
    expect(skimAdvances('save', true)).toBe(false)
    expect(skimAdvances('next', true)).toBe(false)
    expect(skimAdvances(null, true)).toBe(false)
  })
})

describe('쪽을 넘는 뷰어', () => {
  const w = (code: string) => ({ code })
  const span = { first: 2, last: 3, pages: 5 }
  it('끝 작품에 닿았을 때만 다음·이전 쪽을 부른다', () => {
    expect(pageToLoad(5, 6, span)).toEqual({ page: 4, dir: 'next' })
    expect(pageToLoad(0, 6, span)).toEqual({ page: 1, dir: 'prev' })
    expect(pageToLoad(2, 6, span)).toBeNull()
    expect(pageToLoad(4, 6, span)).toBeNull()
  })
  it('마지막·첫 쪽이면 더 부르지 않고, 쪽 정보가 없으면(한 쪽짜리 목록) 부르지 않는다', () => {
    expect(pageToLoad(5, 6, { first: 1, last: 5, pages: 5 })).toBeNull()
    expect(pageToLoad(0, 6, { first: 1, last: 5, pages: 5 })).toBeNull()
    expect(pageToLoad(0, 1, { first: 1, last: 1, pages: 1 })).toBeNull()
    expect(pageToLoad(5, 6, null)).toBeNull()
    expect(pageToLoad(0, 0, span)).toBeNull()
  })
  it('다음 쪽은 뒤에, 이전 쪽은 앞에 붙이고 보던 작품이 그대로이게 index를 민다', () => {
    const items = [w('A'), w('B')]
    const next = mergePage(items, 1, span, { page: 4, dir: 'next' }, [w('C'), w('D')])
    expect(next.items.map((i) => i.code)).toEqual(['A', 'B', 'C', 'D'])
    expect(next.index).toBe(1)
    expect(next.span).toEqual({ first: 2, last: 4, pages: 5 })
    const prev = mergePage(items, 0, span, { page: 1, dir: 'prev' }, [w('X'), w('Y'), w('Z')])
    expect(prev.items.map((i) => i.code)).toEqual(['X', 'Y', 'Z', 'A', 'B'])
    expect(prev.index).toBe(3)
    expect(prev.items[prev.index].code).toBe('A')
    expect(prev.span).toEqual({ first: 1, last: 3, pages: 5 })
  })
  it('이미 있는 품번은 뺀다 (목록이 밀려 겹칠 때)', () => {
    const r = mergePage([w('A'), w('B')], 1, span, { page: 4, dir: 'next' }, [w('B'), w('C')])
    expect(r.items.map((i) => i.code)).toEqual(['A', 'B', 'C'])
    const p = mergePage([w('A'), w('B')], 0, span, { page: 1, dir: 'prev' }, [w('Z'), w('A')])
    expect(p.items.map((i) => i.code)).toEqual(['Z', 'A', 'B'])
    expect(p.index).toBe(1)
  })
  it('늦게 온 응답(이미 붙인 쪽·건너뛴 쪽)은 무시한다', () => {
    const items = [w('A')]
    expect(mergePage(items, 0, span, { page: 3, dir: 'next' }, [w('Q')])).toEqual({ items, index: 0, span })
    expect(mergePage(items, 0, span, { page: 5, dir: 'next' }, [w('Q')])).toEqual({ items, index: 0, span })
    expect(mergePage(items, 0, span, { page: 2, dir: 'prev' }, [w('Q')])).toEqual({ items, index: 0, span })
  })
  it('쪽 끝까지 이어 가다 보면 모든 쪽이 한 번씩만 붙는다', () => {
    let state = { items: [w('p3-0'), w('p3-1')], index: 1, span: { first: 3, last: 3, pages: 5 } }
    // 사용자가 끝까지 가서 (마지막 작품) 다음 쪽을 다 붙이고, 처음으로 가서 이전 쪽을 다 붙인다
    for (const dir of ['end', 'start'] as const) {
      for (let guard = 0; guard < 10; guard++) {
        const at = dir === 'end' ? state.items.length - 1 : 0
        const need = pageToLoad(at, state.items.length, state.span)
        if (!need) break
        state = mergePage(state.items, at, state.span, need, [w(`p${need.page}-0`), w(`p${need.page}-1`)])
      }
    }
    expect(state.span).toEqual({ first: 1, last: 5, pages: 5 })
    expect(state.items).toHaveLength(10)
  })
})
