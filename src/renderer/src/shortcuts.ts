// 단축키의 키 판정과 도움말을 함께 둔다. 화면 처리기는 이 표에서 할 일을 골라 실행한다.
import type { Route } from './router'
import type { ViewerCommand } from './viewerLogic'

export interface ShortcutKey {
  key: string
  code: string
  altKey: boolean
  ctrlKey: boolean
  metaKey: boolean
  shiftKey: boolean
  typing?: boolean
  isComposing?: boolean
  repeat?: boolean
}

interface Shortcut<A extends string> {
  keys: string
  description: string
  viewerDescription?: string
  action: A
  matches(k: ShortcutKey): boolean
}

function binding<A extends string>(keys: string, description: string, action: A, ...values: string[]): Shortcut<A> {
  return { keys, description, action, matches: (k) => values.includes(k.key.toLowerCase()) }
}

export function shortcutAction<A extends string>(table: readonly Shortcut<A>[], key: ShortcutKey): A | null {
  return table.find((s) => s.matches(key))?.action ?? null
}

export const HELP_SHORTCUT: Shortcut<'help'> = {
  keys: '?',
  description: '단축키 도움말 열기·닫기 (입력 칸 밖)',
  action: 'help',
  matches: (k) => k.key === '?' && !k.altKey && !k.ctrlKey && !k.metaKey && !k.typing && !k.isComposing && !k.repeat,
}

export function canOpenShortcutHelp(key: ShortcutKey, state: { locked: boolean; moving: boolean }): boolean {
  return !state.locked && !state.moving && HELP_SHORTCUT.matches(key)
}

export const NAV_SHORTCUTS: readonly Shortcut<'back' | 'forward'>[] = [
  {
    keys: 'Alt+←',
    description: '이전 화면으로',
    viewerDescription: '샘플·영상이면 표지로, 표지면 이전 작품·목록으로',
    action: 'back',
    matches: (k) => k.altKey && k.key === 'ArrowLeft',
  },
  {
    keys: 'Backspace',
    description: '이전 화면으로 (입력 칸 밖)',
    viewerDescription: '샘플·영상이면 표지로, 표지면 이전 작품·목록으로 (입력 칸 밖)',
    action: 'back',
    matches: (k) => k.key === 'Backspace' && !k.ctrlKey && !k.metaKey && !k.typing,
  },
  {
    keys: 'Alt+→',
    description: '앞으로 가기 (뒤로 가기로 닫은 뷰어도 다시 열기)',
    viewerDescription: '뒤로 가기로 떠난 작품으로',
    action: 'forward',
    matches: (k) => k.altKey && k.key === 'ArrowRight',
  },
]

export const VIEWER_SHORTCUTS: readonly Shortcut<ViewerCommand | 'rate'>[] = [
  { keys: 'Shift+1~4', description: '이 작품의 내 파일 평점 바꾸기', action: 'rate', matches: (k) => k.shiftKey && /^(Digit|Numpad)[1-4]$/.test(k.code) },
  { keys: 'Shift+0', description: '이 작품의 내 파일 평점 지우기', action: 'rate', matches: (k) => k.shiftKey && /^(Digit|Numpad)0$/.test(k.code) },
  binding('←', '이전 작품 (샘플 이미지에서는 이전 샘플)', 'prev', 'arrowleft'),
  binding('→', '다음 작품 (샘플 이미지에서는 다음 샘플)', 'next', 'arrowright'),
  binding('Esc', '샘플·영상이면 표지로, 표지면 뷰어 닫기', 'close', 'escape'),
  binding('+ / =', '확대', 'zoomIn', '+', '='),
  binding('−', '축소', 'zoomOut', '-'),
  binding('0', '화면에 맞춤', 'zoomReset', '0'),
  binding('1', '원본 크기', 'actualSize', '1'),
  binding('I', '정보 패널 열기·닫기', 'togglePanel', 'i'),
  binding('R', '비슷한 작품 패널 열기·닫기', 'toggleSide', 'r'),
  binding('V', '훑는 모드 켜기·끄기', 'toggleSkim', 'v'),
  binding('F', '즐겨찾기 켜기·끄기 (훑는 모드에서는 다음 작품으로)', 'favorite', 'f'),
  binding('C', '확인 켜기·끄기 (훑는 모드에서는 다음 작품으로)', 'checked', 'c'),
  binding('S', '표지 저장', 'save', 's'),
  binding('P', '연결된 내 파일 재생', 'play', 'p'),
]

export const SEARCH_SHORTCUTS: readonly Shortcut<'focusSearch'>[] = [
  { keys: '/', description: '검색창으로 (입력 칸 밖)', action: 'focusSearch', matches: (k) => k.key === '/' && !k.typing },
  { keys: 'Ctrl+F', description: '검색창으로', action: 'focusSearch', matches: (k) => k.ctrlKey && k.key.toLowerCase() === 'f' },
]

export const SEARCH_INPUT_SHORTCUTS = [
  binding('↓ / ↑', '자동완성 항목 고르기', 'suggestion', 'arrowdown', 'arrowup'),
  binding('Enter', '고른 자동완성 적용, 없으면 검색', 'submit', 'enter'),
  binding('Esc', '자동완성 닫기', 'dismiss', 'escape'),
  binding('Backspace', '글자가 없으면 마지막 검색 조건 빼기', 'removeTerm', 'backspace'),
] as const

export const CARD_SHORTCUTS = [
  binding('← / → / ↑ / ↓', '카드 사이로 이동 (카드에 포커스가 있을 때)', 'focusCard', 'arrowleft', 'arrowright', 'arrowup', 'arrowdown'),
  binding('Enter', '포커스가 있는 카드의 뷰어 열기', 'openCard', 'enter'),
] as const

export interface ShortcutGroup {
  title: string
  rows: readonly { keys: string; description: string }[]
}

export function shortcutGroups(route: Route, viewer: boolean): { title: string; groups: ShortcutGroup[]; note: string } {
  if (viewer)
    return {
      title: '뷰어',
      groups: [
        { title: '뷰어', rows: VIEWER_SHORTCUTS },
        { title: '뒤로·앞으로', rows: NAV_SHORTCUTS.map((s) => ({ keys: s.keys, description: s.viewerDescription ?? s.description })) },
        { title: '도움말', rows: [HELP_SHORTCUT] },
      ],
      note: '입력 칸에서는 뷰어 단축키가 쉬고, Esc는 입력 칸에서 포커스만 뺍니다. 작품 목록의 쪽 끝에서도 ←/→로 이전·다음 쪽을 이어 봅니다.',
    }
  const title = { search: '검색', library: '보관함', videos: '내 영상', picks: '추천', operations: '로그', settings: '설정' }[route.name]
  const groups: ShortcutGroup[] = []
  if (route.name === 'search') {
    groups.push({ title: '검색', rows: SEARCH_SHORTCUTS }, { title: '검색창 안', rows: SEARCH_INPUT_SHORTCUTS })
  }
  const cards = route.name === 'search' || route.name === 'library' || route.name === 'picks' || (route.name === 'videos' && ['works', 'browse', 'cleanup'].includes(route.tab))
  if (cards) groups.push({ title: '표지 카드', rows: CARD_SHORTCUTS })
  if (route.name === 'videos' && route.tab === 'recent') groups.push({ title: '표지 카드', rows: CARD_SHORTCUTS.filter((s) => s.action === 'openCard') })
  groups.push({ title: '화면 이동·도움말', rows: [...NAV_SHORTCUTS, HELP_SHORTCUT] })
  return {
    title,
    groups,
    note:
      route.name === 'videos' && route.tab === 'works'
        ? '고르기 모드의 Enter는 작품을 고릅니다. Ctrl+Enter도 작품 고르기입니다.'
        : 'Tab으로 버튼·입력 칸·카드 사이를 이동합니다. 옮기기 창·잠금 화면에서는 도움말을 열지 않습니다.',
  }
}
