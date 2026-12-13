/** 확인 글에서 선택해서 펼치는 읽기 전용 목록 */
export type ConfirmDetails = { label: string; text: string }
export type ConfirmRequest = { id: number; text: string; origin?: HTMLElement | null; details?: ConfirmDetails }

/** 확인 하나만 기다린다. 큐에 쌓지 않아 뒤늦게 다른 작업의 확인이 뜨지 않는다. */
export class ConfirmController {
  private current: (ConfirmRequest & { owner: object; valid?: () => boolean; resolve(value: boolean): void }) | null = null
  private listeners = new Set<() => void>()
  private nextId = 0
  private enabled = false

  getSnapshot = (): ConfirmRequest | null => this.current
  isEnabled = (): boolean => this.enabled
  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }
  private changed(): void {
    for (const listener of this.listeners) listener()
  }
  setEnabled(enabled: boolean): void {
    this.enabled = enabled
    if (!enabled) this.cancel()
  }
  request(owner: object, text: string, valid?: () => boolean, origin?: HTMLElement | null, details?: ConfirmDetails): Promise<boolean> {
    if (!this.enabled || this.current || (valid && !valid())) return Promise.resolve(false)
    return new Promise((resolve) => {
      this.current = { id: ++this.nextId, text, owner, valid, origin, details, resolve }
      this.changed()
    })
  }
  answer(id: number, value: boolean): void {
    if (this.current?.id !== id) return
    const request = this.current
    this.current = null
    this.changed()
    request.resolve(this.enabled && value === true && (!request.valid || request.valid()))
  }
  cancel(owner?: object): void {
    if (this.current && (!owner || this.current.owner === owner)) this.answer(this.current.id, false)
  }
}

export const appConfirm = new ConfirmController()
export const confirmPending = (): boolean => appConfirm.getSnapshot() !== null
