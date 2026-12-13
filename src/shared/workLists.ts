// 보관함 › 내 목록: 이름 붙인 작품 목록 (예: "주말", "다시 비교할 것"). 한 작품을 여러 목록에 넣을 수 있고 목록 안의 순서는 손으로 정한다.
// 기록(data\work-lists.json)과 IPC 양쪽이 같은 규칙으로 값·개수를 확인하고 바꾼다. 작품·영상 파일·보관함 기록은 건드리지 않는다.
import { parseCode } from './codes'

export interface WorkList {
  id: string
  name: string
  /** 손으로 정한 순서 */
  codes: string[]
  createdAt: number
  updatedAt: number
}

export const MAX_WORK_LISTS = 100
export const MAX_LIST_CODES = 1000
export const MAX_LIST_NAME = 60

/** 목록 이름: 앞뒤 빈칸을 떼고 겹친 빈칸은 하나로, 60자까지 */
export function cleanListName(raw: unknown): string {
  return String(raw ?? '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, MAX_LIST_NAME)
}

/** 품번: 카드에 보이는 품번 그대로 두되, 품번으로 읽히는 글자만 받는다 */
export function cleanListCode(raw: unknown): string | null {
  const s = String(raw ?? '').trim()
  return s && s.length <= 64 && parseCode(s) ? s : null
}

const isId = (v: unknown): v is string => typeof v === 'string' && /^[A-Za-z0-9_-]{1,40}$/.test(v)
const sameName = (a: string, b: string) => a.toLocaleLowerCase() === b.toLocaleLowerCase()

/** 기록 파일·IPC 결과를 같은 규칙으로 확인한다: 모양이 맞는 것만, 번호·이름이 겹치면 앞의 것, 개수는 한도까지 */
export function cleanWorkLists(raw: unknown): WorkList[] {
  const out: WorkList[] = []
  for (const item of (Array.isArray(raw) ? raw : []).slice(0, MAX_WORK_LISTS * 2)) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue
    const r = item as Record<string, unknown>
    const name = cleanListName(r.name)
    if (!isId(r.id) || !name || out.some((l) => l.id === r.id || sameName(l.name, name))) continue
    const codes: string[] = []
    for (const c of Array.isArray(r.codes) ? r.codes : []) {
      const code = cleanListCode(c)
      if (code && !codes.includes(code)) codes.push(code)
      if (codes.length >= MAX_LIST_CODES) break
    }
    const time = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : 0)
    out.push({ id: r.id, name, codes, createdAt: time(r.createdAt), updatedAt: time(r.updatedAt) })
    if (out.length >= MAX_WORK_LISTS) break
  }
  return out
}

function find(lists: readonly WorkList[], id: string): WorkList {
  const list = lists.find((l) => l.id === id)
  if (!list) throw new Error('목록을 찾지 못했습니다. 이미 지웠을 수 있습니다')
  return list
}

function checkName(lists: readonly WorkList[], name: string, exceptId?: string): void {
  if (!name) throw new Error('목록 이름을 입력해 주세요')
  if (lists.some((l) => l.id !== exceptId && sameName(l.name, name))) throw new Error(`"${name}" 목록이 이미 있습니다`)
}

const replace = (lists: readonly WorkList[], next: WorkList) => lists.map((l) => (l.id === next.id ? next : l))

/** 새 목록 (맨 뒤에). id·now는 부르는 쪽이 정한다 */
export function createList(lists: readonly WorkList[], rawName: unknown, id: string, now: number): WorkList[] {
  const name = cleanListName(rawName)
  checkName(lists, name)
  if (lists.length >= MAX_WORK_LISTS) throw new Error(`목록은 ${MAX_WORK_LISTS}개까지 만들 수 있습니다`)
  return [...lists, { id, name, codes: [], createdAt: now, updatedAt: now }]
}

export function renameList(lists: readonly WorkList[], id: string, rawName: unknown, now: number): WorkList[] {
  const list = find(lists, id)
  const name = cleanListName(rawName)
  checkName(lists, name, id)
  return name === list.name ? [...lists] : replace(lists, { ...list, name, updatedAt: now })
}

export function removeList(lists: readonly WorkList[], id: string): WorkList[] {
  find(lists, id)
  return lists.filter((l) => l.id !== id)
}

/** 목록 끝에 더한다 (이미 있는 품번은 그 자리 그대로). 넘치면 하나도 더하지 않고 알린다 */
export function addCodes(lists: readonly WorkList[], id: string, raw: readonly unknown[], now: number): WorkList[] {
  const list = find(lists, id)
  const add: string[] = []
  for (const c of raw) {
    const code = cleanListCode(c)
    if (code && !list.codes.includes(code) && !add.includes(code)) add.push(code)
  }
  if (!add.length) return [...lists]
  if (list.codes.length + add.length > MAX_LIST_CODES) throw new Error(`한 목록에는 ${MAX_LIST_CODES.toLocaleString()}편까지 넣을 수 있습니다`)
  return replace(lists, { ...list, codes: [...list.codes, ...add], updatedAt: now })
}

export function removeCodes(lists: readonly WorkList[], id: string, raw: readonly unknown[], now: number): WorkList[] {
  const list = find(lists, id)
  const drop = new Set(raw.map(String))
  const codes = list.codes.filter((c) => !drop.has(c))
  return codes.length === list.codes.length ? [...lists] : replace(lists, { ...list, codes, updatedAt: now })
}

/** 손으로 정한 새 순서. 지금 목록과 같은 품번들이어야 한다 (그사이 바뀌었으면 거절해 빠지거나 되살아나지 않게) */
export function reorderList(lists: readonly WorkList[], id: string, raw: readonly unknown[], now: number): WorkList[] {
  const list = find(lists, id)
  const codes = raw.map(String)
  const same = codes.length === list.codes.length && new Set(codes).size === codes.length && codes.every((c) => list.codes.includes(c))
  if (!same) throw new Error('그사이 목록이 바뀌었습니다. 다시 시도해 주세요')
  return codes.every((c, i) => c === list.codes[i]) ? [...lists] : replace(lists, { ...list, codes, updatedAt: now })
}
