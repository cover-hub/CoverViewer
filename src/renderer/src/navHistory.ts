// 뒤로·앞으로 가기 이력의 순수 계산 (window.api를 읽지 않아 단위 테스트가 직접 부른다).
// 뒤로 가면 지금 것을 앞으로 자리에 두고, 앞으로 가면 그것을 다시 연다. 새로 이동하면 앞으로 자리를 비운다 (브라우저와 같다).
//  - 화면 이동(router.tsx): 화면 묶음마다 쌓기(stack)와 앞으로 목록(forward). 지금 화면만 바꾸는 것(replace: 탭·정렬·쪽)은 앞으로 목록을 그대로 둔다
//  - 뷰어(store.tsx): 비슷한 작품을 눌러 넘어온 길을 고리(back·forward)로 잇는다

/** 화면 묶음 하나의 이력 */
export interface NavStack<T> {
  /** 지금까지 연 화면 (마지막이 지금 화면) */
  stack: T[]
  /** 뒤로 가기로 떠난 화면 (맨 앞이 앞으로 가기로 다시 열 것) */
  forward: T[]
}

/** 새로 이동: 쌓기에 더하고 앞으로 목록을 비운다. max를 넘으면 첫 화면은 남기고 오래된 것부터 버린다 */
export function navPush<T>(n: NavStack<T>, entry: T, max: number): NavStack<T> {
  const next = [...n.stack, entry]
  return { stack: next.length > max ? [next[0], ...next.slice(-(max - 1))] : next, forward: [] }
}

/** 뒤로: 지금 화면을 앞으로 목록 맨 앞에 둔다 (첫 화면이면 그대로) */
export function navBack<T>(n: NavStack<T>): NavStack<T> {
  if (n.stack.length <= 1) return n
  return { stack: n.stack.slice(0, -1), forward: [n.stack[n.stack.length - 1], ...n.forward] }
}

/** 앞으로: 앞으로 목록 맨 앞의 화면을 다시 연다 (없으면 그대로) */
export function navForward<T>(n: NavStack<T>): NavStack<T> {
  if (!n.forward.length) return n
  return { stack: [...n.stack, n.forward[0]], forward: n.forward.slice(1) }
}

/** 첫 화면으로 (옆 메뉴에서 같은 묶음을 다시 누름): 새로 이동이므로 앞으로 목록도 비운다 */
export function navReset<T>(n: NavStack<T>): NavStack<T> {
  return { stack: n.stack.slice(0, 1), forward: [] }
}

/** 뒤로·앞으로 고리로 이은 상태 (뷰어: 비슷한 작품을 눌러 넘어오기 전·뒤로 가기로 떠난 뒤) */
export interface Linked<T> {
  back?: T
  forward?: T
}

/** 새로 이동: 새 상태(next, 고리 없음)의 뒤로 자리에 from을 둔다 (from의 앞으로 고리는 버린다) */
export function linkedPush<T extends Linked<T>>(from: T, next: T): T {
  const { forward: _drop, ...back } = from
  return { ...next, back: back as T }
}

/** 뒤로: 앞 상태로 돌아가며 지금 상태를 그 앞으로 자리에 둔다. 앞 상태가 없으면 null */
export function linkedBack<T extends Linked<T>>(s: T): T | null {
  if (!s.back) return null
  const { back: _back, ...here } = s
  return { ...s.back, forward: here as T }
}

/** 앞으로: 뒤로 가기로 떠난 상태를 다시 열며 지금 상태를 그 뒤로 자리에 둔다. 없으면 null */
export function linkedForward<T extends Linked<T>>(s: T): T | null {
  if (!s.forward) return null
  const { forward: _fwd, ...here } = s
  return { ...s.forward, back: here as T }
}

/** 열고 닫는 것(뷰어)의 이력: 열린 것과, 뒤로 가기로 닫은 것 (앞으로 가기로 다시 연다) */
export interface OpenNav<T> {
  open: T | null
  closed: T | null
}

/** 뒤로: 앞 상태가 있으면 그리로, 없으면 닫고 닫은 것을 기억한다 */
export function openBack<T extends Linked<T>>(n: OpenNav<T>): OpenNav<T> {
  if (!n.open) return n
  return n.open.back ? { open: linkedBack(n.open), closed: null } : { open: null, closed: n.open }
}

/** 앞으로: 열려 있으면 그 고리의 앞으로, 닫혀 있으면 뒤로 가기로 닫은 것을 다시 연다 (없으면 그대로) */
export function openForward<T extends Linked<T>>(n: OpenNav<T>): OpenNav<T> {
  if (n.open) return n.open.forward ? { open: linkedForward(n.open), closed: null } : n
  return n.closed ? { open: n.closed, closed: null } : n
}

// ---------- 작품 데이터를 바꾼 뒤의 뷰어 ----------
// 작품 번호(id)는 데이터를 새로 넣을 때마다 바뀐다. 열린 뷰어가 옛 번호로 물으면 다른 작품의 정보·표지가 나오므로 품번으로 다시 찾는다.

interface WorkRef {
  id: number | null
  code: string
}

/** 뷰어 하나와 그 뒤로·앞으로 고리 */
function* linkedAll<V extends Linked<V>>(v: V | null | undefined): Generator<V> {
  if (!v) return
  yield v
  for (let b = v.back; b; b = b.back) yield b
  for (let f = v.forward; f; f = f.forward) yield f
}

/** 열린 뷰어와 닫은 뷰어(뒤로·앞으로 고리 포함)에 든 품번 모두 */
export function viewerCodes<V extends { items: WorkRef[]; back?: V; forward?: V }>(n: OpenNav<V>): string[] {
  const codes = new Set<string>()
  for (const v of [...linkedAll(n.open), ...linkedAll(n.closed)]) for (const w of v.items) codes.add(w.code)
  return [...codes]
}

/**
 * 뷰어의 작품을 품번으로 다시 찾은 것(found)으로 바꾼다. asked에 있는데 찾지 못한 작품은 새 데이터에 없는 것이라 번호를 비운다 (품번으로만 보인다).
 * asked에 없는 품번(기다리는 사이 이어 붙인 쪽)은 그대로 둔다. 바뀐 것이 없으면 받은 객체 그대로.
 */
export function relocateViewers<T extends WorkRef, V extends { items: T[]; back?: V; forward?: V }>(
  n: OpenNav<V>,
  asked: ReadonlySet<string>,
  found: ReadonlyMap<string, T>,
): OpenNav<V> {
  const items = (list: T[]): T[] => {
    let changed = false
    const next = list.map((w) => {
      if (!asked.has(w.code)) return w
      const f = found.get(w.code)
      if ((f?.id ?? null) === w.id) return w
      changed = true
      return f ?? { ...w, id: null }
    })
    return changed ? next : list
  }
  const one = (v: V): V => {
    const list = items(v.items)
    const back = v.back && one(v.back)
    const forward = v.forward && one(v.forward)
    if (list === v.items && back === v.back && forward === v.forward) return v
    return { ...v, items: list, ...(back ? { back } : {}), ...(forward ? { forward } : {}) }
  }
  const open = n.open && one(n.open)
  const closed = n.closed && one(n.closed)
  return open === n.open && closed === n.closed ? n : { open, closed }
}
