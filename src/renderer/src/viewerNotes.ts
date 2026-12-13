// 메모 초안은 저장 성공 전까지 작품별로 남긴다. 화면이 바뀌거나 늦은 답이 와도 다른 작품에 붙이지 않는다.
export interface NoteDraft {
  text: string
  revision: number
  saving: boolean
  failed: boolean
}
type WriteNote = (code: string, text: string, title: string | null) => Promise<boolean>

export class ViewerNotes {
  private drafts = new Map<string, NoteDraft>()
  private pending = new Map<string, Promise<boolean>>()
  private listeners = new Set<() => void>()
  private version = 0

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }
  snapshot = (): number => this.version
  private changed(): void {
    this.version++
    this.listeners.forEach((listener) => listener())
  }
  get(code: string): NoteDraft | undefined {
    return this.drafts.get(code)
  }
  edit(code: string, text: string): void {
    const old = this.drafts.get(code)
    this.drafts.set(code, { text, revision: (old?.revision ?? 0) + 1, saving: !!old?.saving, failed: false })
    this.changed()
  }

  save(code: string, title: string | null, write: WriteNote): Promise<boolean> {
    const pending = this.pending.get(code)
    if (pending) return pending
    if (!this.drafts.has(code)) return Promise.resolve(true)
    // 같은 작품의 blur 저장과 이동 저장은 한 번으로 합친다.
    const task = Promise.resolve().then(async () => {
      try {
        for (;;) {
          const draft = this.drafts.get(code)
          if (!draft) return true
          this.drafts.set(code, { ...draft, saving: true, failed: false })
          this.changed()
          const ok = await write(code, draft.text, title)
          const current = this.drafts.get(code)!
          if (!ok) {
            this.drafts.set(code, { ...current, saving: false, failed: true })
            this.changed()
            return false
          }
          // 저장하는 동안 덧쓴 글까지 저장한 뒤에 이동한다.
          if (current.revision !== draft.revision) continue
          this.drafts.delete(code)
          this.changed()
          return true
        }
      } catch {
        const current = this.drafts.get(code)
        if (current) this.drafts.set(code, { ...current, saving: false, failed: true })
        this.changed()
        return false
      } finally {
        this.pending.delete(code)
      }
    })
    this.pending.set(code, task)
    return task
  }
}

/** 저장 대기 중 연타는 첫 조작만 받고, 대상이 바뀌면 이전 조작은 버린다. */
export class ViewerNoteTransition {
  private version = 0
  private pending = false
  invalidate(): void {
    this.version++
    this.pending = false
  }
  async run(save: () => Promise<boolean>, action: () => void): Promise<void> {
    if (this.pending) return
    this.pending = true
    const version = this.version
    try {
      if ((await save()) && this.version === version) action()
    } finally {
      if (this.version === version) this.pending = false
    }
  }
}
