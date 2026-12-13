// 팔로우: 팔로우한 배우·시리즈·감독·레이블의 새 작품을 알린다. 매주 받는 작품 데이터만 보고 사이트에는 묻지 않는다.
// 기록은 data\follows.json (하루 한 번 백업에 들어간다).
import { followKey, type FollowRef } from '@shared/followKey'
import { FOLLOW_KINDS, type FollowEntry, type FollowInfo, type FollowKind, type FollowNews, type FollowStatus } from '@shared/types'
import type { FollowTarget, FollowTargetRow } from './catalog/query/followTargets'
import { jpToday } from './catalog/query/sql'
import { JsonStore } from './jsonStore'

export interface FollowCatalog {
  followState(list: FollowTarget[]): Promise<FollowTargetRow[] | null>
  followNews(list: FollowTarget[]): Promise<FollowNews[]>
  followSeen(ids: number[], today: string, kind?: FollowKind): Promise<FollowTarget[] | null>
}

/** 팔로우 하나 (종류와 함께) */
export interface FollowItem extends FollowEntry {
  kind: FollowKind
}

/**
 * follows.json 모양: 종류마다 목록. 처음 판은 배우 목록 하나뿐이었다({ actresses }). 그 파일은 나머지 목록이 빈 것으로 읽고,
 * 배우 목록은 같은 이름·같은 항목 모양으로 저장해 옛 항목이 그대로 남는다 (예전 판도 배우 팔로우는 그대로 읽는다).
 */
interface FollowFile {
  actresses: FollowEntry[]
  series: FollowEntry[]
  directors: FollowEntry[]
  labels: FollowEntry[]
}

/** 종류 → 파일 속 목록 이름 */
const LIST: Record<FollowKind, keyof FollowFile> = { actress: 'actresses', series: 'series', director: 'directors', label: 'labels' }

const DAY = /^\d{4}-\d{2}-\d{2}$/

function cleanList(list: unknown): FollowEntry[] {
  if (!Array.isArray(list)) return []
  const seen = new Set<number>()
  const out: FollowEntry[] = []
  for (const e of list) {
    const id = Number(e?.id)
    if (!Number.isInteger(id) || id <= 0 || seen.has(id)) continue
    seen.add(id)
    out.push({
      id,
      name: typeof e.name === 'string' ? e.name : `#${id}`,
      followedAt: Number(e.followedAt) || Date.now(),
      seenDate: typeof e.seenDate === 'string' && DAY.test(e.seenDate) ? e.seenDate : jpToday(),
      seenCodes: Array.isArray(e.seenCodes) ? e.seenCodes.filter((c: unknown): c is string => typeof c === 'string') : [],
    })
  }
  return out
}

function cleanFile(loaded: unknown): FollowFile {
  const f = (loaded && typeof loaded === 'object' ? loaded : {}) as Partial<Record<keyof FollowFile, unknown>>
  return { actresses: cleanList(f.actresses), series: cleanList(f.series), directors: cleanList(f.directors), labels: cleanList(f.labels) }
}

const emptyFile = (): FollowFile => ({ actresses: [], series: [], directors: [], labels: [] })

export class FollowService {
  private store: JsonStore<FollowFile>

  constructor(
    file: string,
    private catalog: FollowCatalog,
    private emit: (s: FollowStatus) => void,
    /** 일본 날짜 (작품 발매일과 같은 기준) */
    private today: () => string = () => jpToday(),
  ) {
    this.store = new JsonStore<FollowFile>(file, emptyFile(), cleanFile)
  }

  /** 팔로우 모두 (배우 → 시리즈 → 감독 → 레이블, 종류 안에서는 팔로우한 순) */
  entries(): FollowItem[] {
    const f = this.store.get()
    return FOLLOW_KINDS.flatMap((kind) => f[LIST[kind]].map((e) => ({ ...e, kind })))
  }

  /** 팔로우한 배우 번호 (그 배우의 작품 제목을 미리 번역한다) */
  actressIds(): number[] {
    return this.store.get().actresses.map((e) => e.id)
  }

  /** 고른 팔로우 (refs가 없으면 모두) */
  private pick(refs?: FollowRef[]): FollowItem[] {
    const want = refs && new Set(refs.map((r) => followKey(r.kind, r.id)))
    return this.entries().filter((e) => !want || want.has(followKey(e.kind, e.id)))
  }

  /** 팔로우 목록과 새 작품 수. 새 작품이 있는 것 먼저, 그다음 최근에 팔로우한 순. */
  async status(): Promise<FollowStatus> {
    const entries = this.entries()
    const rows = await this.catalog.followState(entries)
    const byKey = new Map((rows ?? []).map((r) => [followKey(r.kind, r.id), r]))
    const fresh = new Set<string>()
    const order = new Map(entries.map((e, i) => [followKey(e.kind, e.id), i]))
    const list: FollowInfo[] = entries.map((e) => {
      const r = byKey.get(followKey(e.kind, e.id))
      for (const c of r?.fresh ?? []) fresh.add(c)
      return {
        kind: e.kind,
        id: e.id,
        name: r?.name ?? e.name,
        ko: r?.ko ?? null,
        image: r?.image ?? null,
        works: r?.works ?? 0,
        followedAt: e.followedAt,
        fresh: r?.fresh.length ?? 0,
        // 작품 데이터가 없을 때(rows가 null)는 빠졌는지 알 수 없다
        missing: !!rows && !r?.name,
      }
    })
    // 같은 때 팔로우했으면 나중에 넣은 것 먼저
    const at = (p: FollowInfo) => order.get(followKey(p.kind, p.id))!
    list.sort((a, b) => Number(b.fresh > 0) - Number(a.fresh > 0) || b.followedAt - a.followedAt || at(b) - at(a))
    return { list, fresh: fresh.size }
  }

  async refresh(): Promise<FollowStatus> {
    const s = await this.status()
    this.emit(s)
    return s
  }

  isFollowing(id: number, kind: FollowKind = 'actress'): boolean {
    return this.store.get()[LIST[kind]].some((e) => e.id === id)
  }

  /** 팔로우한다. 지금 있는 작품(발매 예정 포함)은 확인한 것으로 둔다. */
  async follow(id: number, name: string, kind: FollowKind = 'actress'): Promise<FollowStatus> {
    if (!Number.isSafeInteger(id) || id <= 0) throw new Error('팔로우할 번호가 아닙니다')
    if (!this.isFollowing(id, kind)) {
      const today = this.today()
      const seen = (await this.catalog.followSeen([id], today, kind))?.[0] ?? { id, seenDate: today, seenCodes: [] }
      const entry: FollowEntry = { id, name: name.slice(0, 200), followedAt: Date.now(), seenDate: seen.seenDate, seenCodes: seen.seenCodes }
      const key = LIST[kind]
      this.store.update((f) => ({ ...f, [key]: [...f[key].filter((e) => e.id !== id), entry] }))
    }
    return this.refresh()
  }

  async unfollow(id: number, kind: FollowKind = 'actress'): Promise<FollowStatus> {
    const key = LIST[kind]
    this.store.update((f) => ({ ...f, [key]: f[key].filter((e) => e.id !== id) }))
    return this.refresh()
  }

  /** 새 작품을 확인한 것으로 둔다 (refs가 없으면 모두) */
  async markSeen(refs?: FollowRef[]): Promise<FollowStatus> {
    const targets = this.pick(refs)
    if (targets.length) {
      const today = this.today()
      const seen = new Map<string, FollowTarget>()
      for (const kind of FOLLOW_KINDS) {
        const ids = targets.filter((t) => t.kind === kind).map((t) => t.id)
        if (!ids.length) continue
        for (const s of (await this.catalog.followSeen(ids, today, kind)) ?? []) seen.set(followKey(kind, s.id), s)
      }
      const hit = new Set(targets.map((t) => followKey(t.kind, t.id)))
      this.store.update((f) => {
        const next = { ...f }
        for (const kind of FOLLOW_KINDS)
          next[LIST[kind]] = f[LIST[kind]].map((e) => {
            const k = followKey(kind, e.id)
            if (!hit.has(k)) return e
            const s = seen.get(k)
            return { ...e, seenDate: today, seenCodes: s ? s.seenCodes : e.seenCodes }
          })
        return next
      })
    }
    return this.refresh()
  }

  /** 새 작품 (팔로우마다, refs가 없으면 모두) */
  news(refs?: FollowRef[]): Promise<FollowNews[]> {
    return this.catalog.followNews(this.pick(refs))
  }

  flush(): void {
    this.store.flush()
  }
}
