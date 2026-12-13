// 탭마다 하던 일과 위치를 data에 남기는 계약. main은 파일·IPC 값을 같은 규칙으로 다시 확인한다.
export const TAB_SECTIONS = ['search', 'library', 'videos', 'picks', 'operations', 'settings'] as const
export type TabSection = (typeof TAB_SECTIONS)[number]
export type TabValue = null | boolean | number | string | TabValue[] | { [key: string]: TabValue }

export interface TabState {
  version: 1
  section: TabSection
  routes: Partial<Record<TabSection, string>>
  views: Record<string, Record<string, TabValue>>
}

const isRecord = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)
const safeKey = (key: string) => key.length > 0 && key.length <= 200 && !['__proto__', 'constructor', 'prototype'].includes(key)

/** 모르는 판·화면은 되살리지 않는다. 값은 깊이·글자 수·개수를 잘라 잘못된 요청이 기록을 크게 만들지 못하게 한다. */
export function cleanTabState(loaded: unknown): TabState | null {
  if (!isRecord(loaded) || loaded.version !== 1 || !TAB_SECTIONS.includes(loaded.section as TabSection)) return null
  const section = loaded.section as TabSection
  const routes: TabState['routes'] = {}
  if (isRecord(loaded.routes)) {
    for (const sec of TAB_SECTIONS) {
      const hash = loaded.routes[sec]
      if (typeof hash === 'string' && hash.length <= 20000 && (hash === `#/${sec}` || hash.startsWith(`#/${sec}?`))) routes[sec] = hash
    }
  }
  // 마지막 화면을 읽지 못하면 첫 화면으로 돌아간다. 잘못된 IPC 요청으로 정상 기록을 비우지 않는다.
  if (!routes[section]) return null
  let nodes = 20000
  let chars = 500000
  const value = (v: unknown, depth: number): TabValue | undefined => {
    if (depth > 8 || --nodes < 0) return undefined
    if (v === null || typeof v === 'boolean') return v
    if (typeof v === 'number') return Number.isFinite(v) ? v : undefined
    if (typeof v === 'string') {
      const s = v.slice(0, Math.min(20000, chars))
      chars -= s.length
      return s
    }
    if (Array.isArray(v)) {
      const out: TabValue[] = []
      for (const item of v.slice(0, 300)) {
        const cleaned = value(item, depth + 1)
        if (cleaned !== undefined) out.push(cleaned)
      }
      return out
    }
    if (isRecord(v)) {
      const out: Record<string, TabValue> = {}
      for (const [key, item] of Object.entries(v).slice(0, 100)) {
        if (!safeKey(key)) continue
        const cleaned = value(item, depth + 1)
        if (cleaned !== undefined) out[key] = cleaned
      }
      return out
    }
    return undefined
  }
  const views: TabState['views'] = {}
  if (isRecord(loaded.views)) {
    for (const [key, view] of Object.entries(loaded.views).slice(0, 100)) {
      if (!safeKey(key) || !isRecord(view)) continue
      const cleaned = value(view, 0)
      if (isRecord(cleaned)) views[key] = cleaned as Record<string, TabValue>
    }
  }
  return { version: 1, section, routes, views }
}
