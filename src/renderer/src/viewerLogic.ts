// 뷰어의 순수 계산: 확대(자리 안으로 제한·한 점을 중심으로 확대·원본 크기)와 키 → 할 일.
// 화면(Viewer.tsx)은 자리 크기를 재고 여기서 정한 대로 상태를 바꾸고 이벤트를 막는다. 단위 테스트가 직접 부른다.
import { NAV_SHORTCUTS, shortcutAction, VIEWER_SHORTCUTS } from './shortcuts'

export interface Zoom {
  s: number
  x: number
  y: number
}
export const NO_ZOOM: Zoom = { s: 1, x: 0, y: 0 }
export const MAX_ZOOM = 8

/** 확대한 그림이 자리(W×H) 안의 빈 곳을 보이지 않게 옮김을 제한한다. 1배 이하면 맞춤(NO_ZOOM 그 값) */
export function clampZoom(z: Zoom, W: number, H: number): Zoom {
  if (z.s <= 1) return NO_ZOOM
  return { s: z.s, x: Math.min(0, Math.max(W - W * z.s, z.x)), y: Math.min(0, Math.max(H - H * z.s, z.y)) }
}

/** (cx, cy)가 그 자리에 있도록 factor배 (1~MAX_ZOOM배). 자리 안으로의 제한은 clampZoom이 한다 */
export function zoomAround(z: Zoom, factor: number, cx: number, cy: number): Zoom {
  const s = Math.min(MAX_ZOOM, Math.max(1, z.s * factor))
  return { s, x: cx - (cx - z.x) * (s / z.s), y: cy - (cy - z.y) * (s / z.s) }
}

/** 화면 1픽셀 = 그림 1픽셀 (자리 W×H 가운데, 그림 nw×nh). 자리 안으로의 제한은 clampZoom이 한다 */
export function actualSizeZoom(W: number, H: number, nw: number, nh: number): Zoom {
  const shown = Math.min(W / nw, H / nh)
  const s = Math.min(MAX_ZOOM, Math.max(1, 1 / shown))
  return { s, x: (W - W * s) / 2, y: (H - H * s) / 2 }
}

/** 키 하나에서 뷰어가 보는 것 (KeyboardEvent에서 골라 담는다. typing: 입력 칸에서 누름) */
export interface ViewerKey {
  key: string
  code: string
  altKey: boolean
  ctrlKey: boolean
  metaKey: boolean
  shiftKey: boolean
  typing: boolean
  /** 누르고 있어 되풀이된 것 (KeyboardEvent.repeat) */
  repeat?: boolean
}

/** 뷰어가 키로 하는 일 */
export type ViewerCommand =
  | 'prev'
  | 'next'
  | 'prevSample'
  | 'nextSample'
  | 'toCover'
  | 'close'
  | 'zoomIn'
  | 'zoomOut'
  | 'zoomReset'
  | 'actualSize'
  | 'togglePanel'
  | 'toggleSide'
  | 'toggleSkim'
  | 'favorite'
  | 'checked'
  | 'save'
  | 'play'

/**
 * 키 → 할 일. 이벤트를 어떻게 막을지도 이것으로 정한다 (Viewer의 키 처리):
 *  - ignore: 받지 않는다 (이벤트를 건드리지 않는다)
 *  - typing: 입력 칸. Esc면 포커스만 빼고(blur), 뒤 화면으로 보내지 않는다
 *  - back: 뒤로 가기. 먼저 막고(기본 동작·뒤 화면) 샘플·영상이면 표지로(toCover), 표지면 뒤로
 *  - forward: 앞으로 가기 (뒤로 가기로 떠난 비슷한 작품으로). 갈 곳이 없어도 막는다 (뒤 화면이 움직이지 않게)
 *  - rate: 내 평점 (내 파일이 있을 때만 막고 바꾼다)
 *  - held: 한 번만 할 일의 키를 누르고 있다. 다시 하지 않고 뒤 화면으로도 보내지 않는다
 *  - command: 할 일을 한 뒤 뒤 화면으로 보내지 않고, 한 일이 있으면 기본 동작도 막는다 (null = 모르는 키)
 */
export type ViewerKeyAction =
  | { kind: 'ignore' }
  | { kind: 'typing'; blur: boolean }
  | { kind: 'back'; toCover: boolean }
  | { kind: 'forward' }
  | { kind: 'rate'; rating: number }
  | { kind: 'held' }
  | { kind: 'command'; command: ViewerCommand | null }

const command = (c: ViewerCommand | null): ViewerKeyAction => ({ kind: 'command', command: c })

/** 누르고 있으면 되풀이하는 일: 넘기기와 확대·축소뿐이다. 나머지(확인·즐겨찾기·재생·평점·저장·켜고 끄기·닫기)는 한 번만 한다 */
const REPEATS: ReadonlySet<ViewerCommand> = new Set(['prev', 'next', 'prevSample', 'nextSample', 'zoomIn', 'zoomOut'])

/** 키 → 할 일. 누르고 있어 되풀이된 키는 REPEATS만 다시 한다 (훑는 모드에서 C를 누르고 있어 안 본 작품까지 확인하거나, P로 재생이 여러 번 되지 않게) */
export function viewerKeyAction(k: ViewerKey, state: { cover: boolean; sample?: boolean }): ViewerKeyAction {
  const a = keyAction(k, state)
  if (!k.repeat || a.kind === 'typing' || a.kind === 'ignore') return a
  if (a.kind === 'command' && (a.command === null || REPEATS.has(a.command))) return a
  return { kind: 'held' }
}

/** cover: 지금 표지를 보고 있음 (샘플 이미지·샘플 영상이 아님). sample: 샘플 이미지를 보는 중 (←/→는 샘플 넘기기) */
function keyAction(k: ViewerKey, state: { cover: boolean; sample?: boolean }): ViewerKeyAction {
  if (k.typing) return { kind: 'typing', blur: k.key === 'Escape' }
  // 뒤로 가기 (Alt+←, Backspace)
  const nav = shortcutAction(NAV_SHORTCUTS, k)
  if (nav === 'back') return { kind: 'back', toCover: !state.cover }
  // 앞으로 가기 (Alt+→)
  if (nav === 'forward') return { kind: 'forward' }
  if (k.altKey || k.ctrlKey || k.metaKey) return { kind: 'ignore' }
  // 내 평점: Shift+1~4, Shift+0은 지우기. 0·1만 누르면 확대 단축키라 Shift를 쓴다 (글자는 배치마다 달라 e.code로 본다)
  const action = shortcutAction(VIEWER_SHORTCUTS, k)
  if (action === 'rate') return { kind: 'rate', rating: Number(k.code.slice(-1)) }
  if (action === 'prev' && state.sample) return command('prevSample')
  if (action === 'next' && state.sample) return command('nextSample')
  if (action === 'close' && !state.cover) return command('toCover')
  return command(action)
}

// ---------- 훑는 모드 ----------

/** 훑는 모드에서는 즐겨찾기(F)·확인(C)을 누르면 다음 작품으로 넘어간다 */
export function skimAdvances(c: ViewerCommand | null, skim: boolean): boolean {
  return skim && (c === 'favorite' || c === 'checked')
}

/** 샘플 이미지 넘기기: 처음·끝에서는 멈춘다 (null = 그대로). 작품 넘기기는 ←/→를 표지로 돌아와서 한다 */
export function stepSample(i: number, delta: number, count: number): number | null {
  const next = i + delta
  return next < 0 || next >= count ? null : next
}

// ---------- 쪽을 넘는 뷰어 ----------

/**
 * 뷰어가 쪽 단위 목록에서 열렸을 때의 모습: items에 first~last쪽이 이어 붙어 있고, 전체는 pages쪽이다 (쪽 번호는 1부터).
 * 다음·이전 쪽은 그 쪽의 끝 작품에 닿았을 때만 불러온다 (작품 정보만. 다음 쪽 표지는 미리 받지 않는다).
 */
export interface PageSpan {
  first: number
  last: number
  pages: number
}

export interface PageLoad {
  page: number
  dir: 'next' | 'prev'
}

/** 지금 불러와야 할 쪽: 마지막 작품에 닿았고 다음 쪽이 있으면 next, 첫 작품에 닿았고 이전 쪽이 있으면 prev */
export function pageToLoad(index: number, length: number, span: PageSpan | null | undefined): PageLoad | null {
  if (!span || length === 0) return null
  if (index >= length - 1 && span.last < span.pages) return { page: span.last + 1, dir: 'next' }
  if (index <= 0 && span.first > 1) return { page: span.first - 1, dir: 'prev' }
  return null
}

/** 불러온 쪽을 이어 붙인다. 이미 있는 품번은 뺀다 (그사이 목록이 밀려 겹칠 수 있다). prev는 앞에 붙이고 보던 작품이 그대로이게 index를 민다 */
export function mergePage<T extends { code: string }>(items: T[], index: number, span: PageSpan, load: PageLoad, incoming: T[]): { items: T[]; index: number; span: PageSpan } {
  // 이미 붙인 쪽이거나 건너뛴 쪽이면 (늦게 온 응답) 그대로 둔다
  if ((load.dir === 'next' && load.page !== span.last + 1) || (load.dir === 'prev' && load.page !== span.first - 1)) return { items, index, span }
  const have = new Set(items.map((i) => i.code))
  const fresh = incoming.filter((i) => !have.has(i.code))
  if (load.dir === 'next') return { items: [...items, ...fresh], index, span: { ...span, last: load.page } }
  return { items: [...fresh, ...items], index: index + fresh.length, span: { ...span, first: load.page } }
}
