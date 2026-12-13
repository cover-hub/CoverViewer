// 창 닫기·앱 종료 전에 화면의 마지막 위치와 메모 저장 결과를 받는다.
export class TabStateQuit {
  private waiting: Promise<boolean> | null = null
  private finish: ((ok: boolean) => void) | null = null
  private timer: ReturnType<typeof setTimeout> | null = null
  ready = false

  request(send: () => void): Promise<boolean> {
    if (this.waiting) return this.waiting
    this.waiting = new Promise<boolean>((resolve) => {
      this.timer = setTimeout(() => this.saved(), 1500)
      this.finish = (ok) => {
        this.saving()
        this.ready = ok
        this.finish = null
        if (!ok) this.waiting = null
        resolve(ok)
      }
      send()
    })
    return this.waiting
  }

  /** 살아 있는 화면이 메모를 저장 중이면 응답 시간 제한으로 초안을 버리지 않는다. */
  saving(): void {
    if (this.timer) clearTimeout(this.timer)
    this.timer = null
  }

  saved(ok = true): void {
    this.finish?.(ok)
  }
}
