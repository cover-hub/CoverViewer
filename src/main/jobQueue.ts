// 동시에 돌릴 작업 수 제한. 표지 찾기(covers.ts)가 품번마다·요청마다 쓴다.

/** 동시에 돌릴 작업 수 제한 (ShowCover JobQueue와 같음) */
export class JobQueue {
  private active = 0
  private pending: { work: () => Promise<unknown>; resolve: (v: any) => void; reject: (e: unknown) => void }[] = []
  constructor(public limit: number) {}
  run<T>(work: () => Promise<T>, priority = false): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      const job = { work, resolve, reject }
      if (priority) this.pending.unshift(job)
      else this.pending.push(job)
      this.drain()
    })
  }
  drain(): void {
    while (this.active < this.limit && this.pending.length) {
      const job = this.pending.shift()!
      this.active++
      Promise.resolve()
        .then(job.work)
        .then(job.resolve, job.reject)
        .finally(() => {
          this.active--
          this.drain()
        })
    }
  }
}
