import { describe, expect, it } from 'vitest'
import { homeRoute } from '../../src/renderer/src/router'
import {
  canOpenShortcutHelp,
  CARD_SHORTCUTS,
  NAV_SHORTCUTS,
  SEARCH_INPUT_SHORTCUTS,
  SEARCH_SHORTCUTS,
  shortcutAction,
  shortcutGroups,
  type ShortcutKey,
} from '../../src/renderer/src/shortcuts'

const key = (value: string, patch: Partial<ShortcutKey> = {}): ShortcutKey => ({ key: value, code: '', altKey: false, ctrlKey: false, metaKey: false, shiftKey: false, ...patch })

describe('단축키 도움말 열기', () => {
  const free = { locked: false, moving: false }
  it('?는 Shift와 함께 눌러도 받고, 입력 칸·조합 키·한글 조합·길게 누르기는 받지 않는다', () => {
    expect(canOpenShortcutHelp(key('?', { shiftKey: true }), free)).toBe(true)
    for (const patch of [{ typing: true }, { altKey: true }, { ctrlKey: true }, { metaKey: true }, { isComposing: true }, { repeat: true }]) {
      expect(canOpenShortcutHelp(key('?', patch), free)).toBe(false)
    }
    for (const value of ['/', '？', 'Escape', 'Process']) expect(canOpenShortcutHelp(key(value), free)).toBe(false)
  })
  it('잠금·옮기기 창이 떠 있으면 열지 않는다', () => {
    expect(canOpenShortcutHelp(key('?'), { locked: true, moving: false })).toBe(false)
    expect(canOpenShortcutHelp(key('?'), { locked: false, moving: true })).toBe(false)
  })
})

describe('화면 처리기와 함께 쓰는 키 표', () => {
  it('검색창 이동과 검색창 안의 키', () => {
    expect(shortcutAction(SEARCH_SHORTCUTS, key('/'))).toBe('focusSearch')
    expect(shortcutAction(SEARCH_SHORTCUTS, key('/', { typing: true }))).toBeNull()
    expect(shortcutAction(SEARCH_SHORTCUTS, key('F', { ctrlKey: true, typing: true }))).toBe('focusSearch')
    expect(shortcutAction(SEARCH_SHORTCUTS, key('f'))).toBeNull()
    expect(shortcutAction(SEARCH_INPUT_SHORTCUTS, key('ArrowDown'))).toBe('suggestion')
    expect(shortcutAction(SEARCH_INPUT_SHORTCUTS, key('ArrowUp'))).toBe('suggestion')
    expect(shortcutAction(SEARCH_INPUT_SHORTCUTS, key('Enter'))).toBe('submit')
    expect(shortcutAction(SEARCH_INPUT_SHORTCUTS, key('Escape'))).toBe('dismiss')
    expect(shortcutAction(SEARCH_INPUT_SHORTCUTS, key('Backspace'))).toBe('removeTerm')
  })
  it('카드 이동·열기와 뒤로·앞으로', () => {
    for (const value of ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown']) expect(shortcutAction(CARD_SHORTCUTS, key(value))).toBe('focusCard')
    expect(shortcutAction(CARD_SHORTCUTS, key('Enter'))).toBe('openCard')
    expect(shortcutAction(NAV_SHORTCUTS, key('ArrowLeft', { altKey: true }))).toBe('back')
    expect(shortcutAction(NAV_SHORTCUTS, key('ArrowRight', { altKey: true }))).toBe('forward')
    expect(shortcutAction(NAV_SHORTCUTS, key('Backspace'))).toBe('back')
    for (const patch of [{ typing: true }, { ctrlKey: true }, { metaKey: true }]) expect(shortcutAction(NAV_SHORTCUTS, key('Backspace', patch))).toBeNull()
  })
})

describe('지금 화면에 맞는 도움말', () => {
  const rows = (route: Parameters<typeof shortcutGroups>[0], viewer = false) => shortcutGroups(route, viewer).groups.flatMap((g) => g.rows)
  it('검색 키는 검색에서만, 뷰어 키는 뷰어가 열렸을 때만 보인다', () => {
    expect(rows(homeRoute()).some((r) => r.keys === 'Ctrl+F')).toBe(true)
    expect(rows({ name: 'videos', tab: 'works' }).some((r) => r.keys === 'Ctrl+F')).toBe(false)
    expect(rows(homeRoute()).some((r) => r.keys === 'Shift+1~4')).toBe(false)
    const help = shortcutGroups({ name: 'videos', tab: 'works' }, true)
    expect(help.title).toBe('뷰어')
    expect(rows(homeRoute(), true).some((r) => r.keys === 'Shift+1~4')).toBe(true)
    expect(help.note).toContain('쪽 끝')
    expect(rows(homeRoute(), true).find((r) => r.keys === '→')?.description).toContain('샘플')
    expect(rows(homeRoute(), true).find((r) => r.keys === 'F')?.description).toContain('훑는 모드')
  })
  it('내 영상은 카드가 있는 탭의 키만 안내한다', () => {
    const works = shortcutGroups({ name: 'videos', tab: 'works' }, false)
    expect(works.note).toContain('고르기 모드')
    expect(rows({ name: 'videos', tab: 'browse' }).some((r) => r.keys.includes('↑'))).toBe(true)
    const recent = rows({ name: 'videos', tab: 'recent' })
    expect(recent.some((r) => r.keys === 'Enter')).toBe(true)
    expect(recent.some((r) => r.keys.includes('↑'))).toBe(false)
    for (const tab of ['nocode', 'review', 'dups', 'length', 'stats', 'folders'] as const) {
      expect(rows({ name: 'videos', tab }).some((r) => r.keys === 'Enter' || r.keys.includes('↑'))).toBe(false)
    }
  })
  it('설정·보관함·추천에도 화면 이동과 도움말을 안내한다', () => {
    for (const route of [{ name: 'settings' }, { name: 'library', tab: 'favorite' }, { name: 'picks', tab: 'taste' }] as const) {
      expect(rows(route).some((r) => r.keys === '?')).toBe(true)
      expect(rows(route).some((r) => r.keys === 'Alt+←')).toBe(true)
    }
  })
})
