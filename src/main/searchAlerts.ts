// 고른 검색만 로컬 데이터 교체 전후로 견준다. 실패한 수집을 빈 결과로 저장하지 않는다.
import { SEARCH_ALERT_LIMIT, SEARCH_ALERT_MATCH_LIMIT, searchAlertSignature, type SearchAlert, type SearchAlertStatus } from '@shared/searchAlerts'
import type { SavedSearch } from '@shared/savedSearches'
import type { JsonStore } from './jsonStore'

export class SavedSearchAlerts {
  private pending: Promise<unknown> = Promise.resolve()
  private closed = false
  constructor(
    private deps: {
      store: JsonStore<SearchAlert[]>
      searches: () => SavedSearch[]
      revision: () => string | null
      query: (entry: SavedSearch) => Promise<string[]>
      /** codes 가운데 since(시각)의 날 뒤에 오늘까지 발매된 품번 */
      released: (codes: string[], since: number) => Promise<string[]>
      emit: () => void
    },
  ) {}

  private serial<T>(fn: () => Promise<T>): Promise<T> {
    const task = this.pending.then(() => {
      if (this.closed) throw new Error('앱을 종료하는 중입니다')
      return fn()
    })
    this.pending = task.catch(() => {})
    return task
  }
  private commit(next: SearchAlert[]): void {
    if (this.closed) return
    const before = this.deps.store.get()
    this.deps.store.set(next)
    if (!this.deps.store.flush()) {
      this.deps.store.set(before)
      throw new Error('검색 알림을 저장하지 못했습니다')
    }
    this.deps.emit()
  }
  status(): SearchAlertStatus[] {
    return this.deps.store.get().flatMap((s) => {
      const entry = this.deps.searches().find((e) => e.name === s.name)
      if (!entry) return []
      const same = searchAlertSignature(entry) === s.signature
      return [{ name: s.name, fresh: same ? s.fresh : [], at: s.at, error: same ? s.error : (s.error ?? '바뀐 조건의 기준 결과를 확인하는 중입니다') }]
    })
  }
  private async collect(entry: SavedSearch): Promise<string[]> {
    const result = [...new Set(await this.deps.query(entry))]
    if (result.length > SEARCH_ALERT_MATCH_LIMIT) throw new Error(`결과가 ${SEARCH_ALERT_MATCH_LIMIT.toLocaleString()}편을 넘습니다. 검색 조건을 좁혀 주세요`)
    return result
  }
  setEnabled(name: string, enabled: boolean): Promise<SearchAlertStatus[]> {
    return this.serial(async () => {
      const before = this.deps.store.get()
      if (!enabled) this.commit(before.filter((e) => e.name !== name))
      else if (!before.some((e) => e.name === name)) {
        const revision = this.deps.revision()
        if (!revision) throw new Error('작품 데이터가 준비된 뒤에 알림을 켜세요')
        const entry = this.deps.searches().find((e) => e.name === name)
        if (!entry) throw new Error('저장한 검색을 찾지 못했습니다')
        if (before.length >= SEARCH_ALERT_LIMIT) throw new Error(`검색 알림은 ${SEARCH_ALERT_LIMIT}개까지 켤 수 있습니다`)
        const codes = await this.collect(entry)
        if (this.deps.searches().find((e) => e.name === name) !== entry || this.deps.revision() !== revision)
          throw new Error('확인 중 검색 조건이나 작품 데이터가 바뀌었습니다. 다시 시도하세요')
        this.commit([...before, { name, signature: searchAlertSignature(entry), revision, codes, fresh: [], at: Date.now(), error: null }])
      }
      return this.status()
    })
  }
  seen(name: string): Promise<SearchAlertStatus[]> {
    return this.serial(async () => {
      this.commit(this.deps.store.get().map((r) => (r.name === name ? { ...r, fresh: [] } : r)))
      return this.status()
    })
  }

  /**
   * 데이터 교체 직전에 현재 보유·확인·숨김 조건으로 기준을 맞춘다. 읽지 못했으면 다음 결과를 새 알림으로 만들지 않는다.
   * 지난 기준 뒤에 발매된 작품은 새 결과로 둔다: 발매 예정으로 먼저 실린 작품은 발매일이 지나며 결과에 들어와,
   * 여기서 말없이 기준에 넣으면 끝내 알리지 못한다.
   */
  capture(): Promise<void> {
    return this.update(true)
  }
  refresh(): Promise<void> {
    return this.update(false)
  }
  changed(): Promise<void> {
    return this.update(false)
  }
  private update(capture: boolean): Promise<void> {
    return this.serial(async () => {
      const revision = this.deps.revision()
      if (!revision) return
      for (const previous of this.deps.store.get()) {
        const entry = this.deps.searches().find((e) => e.name === previous.name)
        if (!entry) {
          this.commit(this.deps.store.get().filter((r) => r !== previous))
          continue
        }
        const signature = searchAlertSignature(entry)
        if (!capture && previous.revision === revision && previous.signature === signature && !previous.error) continue
        let next: SearchAlert
        try {
          const codes = await this.collect(entry)
          if (this.closed) return
          if (this.deps.searches().find((e) => e.name === entry.name) !== entry || this.deps.revision() !== revision) continue
          const same = signature === previous.signature
          const old = new Set(previous.codes)
          const available = new Set(codes)
          let added = same && !previous.error ? codes.filter((c) => !old.has(c)) : []
          // 데이터가 그대로면 보유·확인·숨김이 바뀌어 들어온 것은 빼고, 그사이 발매된 것만 새 결과다
          if (capture || previous.revision === revision) {
            added = added.length && previous.at ? await this.deps.released(added, previous.at) : []
            if (this.closed) return
            if (this.deps.searches().find((e) => e.name === entry.name) !== entry || this.deps.revision() !== revision) continue
          }
          const fresh = same ? [...new Set([...previous.fresh, ...added])].filter((c) => available.has(c)) : []
          next = { name: entry.name, signature, revision, codes, fresh, at: Date.now(), error: null }
        } catch (e) {
          next = { ...previous, error: e instanceof Error ? e.message : String(e) }
        }
        this.commit(this.deps.store.get().map((r) => (r === previous ? next : r)))
      }
    })
  }
  close(): void {
    this.closed = true
  }
}
