// 워커 스레드와 주고받기: 요청마다 번호를 붙여 보내고 답을 그 번호로 찾는다. 가져오기 진행 알림은 onProgress로 받는다.
// 워커가 끝나면 (스스로 죽거나 terminate) 기다리던 요청도 그 뒤에 온 요청도 바로 거절하고, onExit로 알린다.
import type { Worker } from 'node:worker_threads'

type WorkerMethods = Record<string, (...args: any[]) => unknown>

/** 워커가 끝났다는 알림. terminated: 우리가 terminate()로 끈 것 (다시 띄우면 안 됨) / false면 스스로 죽은 것 */
export interface WorkerExit {
  terminated: boolean
  error: Error
}

/** 워커 하나와 주고받기. M: 워커가 하는 일의 모양 (주면 request가 이름·인수·답의 타입을 확인한다) */
export class WorkerClient<M extends { [K in keyof M]: (...args: any[]) => unknown } = WorkerMethods> {
  private seq = 0
  private pending = new Map<number, { resolve(v: unknown): void; reject(e: Error): void }>()
  private ended: WorkerExit | null = null
  /** terminate()를 불렀다 (워커가 실제로 끝나기 전에도 새 요청은 받지 않는다) */
  private stopping = false
  onProgress: ((p: unknown) => void) | null = null
  /** 워커가 끝날 때 한 번 불린다 (error·exit가 잇따라 와도 한 번). 다시 띄울지는 쓰는 쪽이 정한다. */
  onExit: ((exit: WorkerExit) => void) | null = null

  constructor(private worker: Worker) {
    worker.on('message', (m: { id?: number; value?: unknown; error?: string; canceled?: boolean; type?: string; progress?: unknown }) => {
      if (m.type === 'progress') {
        this.onProgress?.(m.progress)
        return
      }
      const p = this.pending.get(m.id!)
      if (!p) return
      this.pending.delete(m.id!)
      if (m.error !== undefined) p.reject(Object.assign(new Error(m.error), { canceled: !!m.canceled }))
      else p.resolve(m.value)
    })
    worker.on('error', (e: Error) => this.finish(e))
    worker.on('exit', (code) => this.finish(exitError(`작업 프로세스가 끝났습니다 (${code})`)))
  }

  /** 워커가 끝났다 (스스로 죽었거나 terminate()로 껐다). 끝난 워커에 온 요청은 거절된다. */
  get dead(): boolean {
    return this.ended !== null
  }

  /** 끝난 사유 (살아 있으면 null) */
  get exit(): WorkerExit | null {
    return this.ended
  }

  private finish(e: Error): void {
    if (this.ended) return
    this.ended = { terminated: this.stopping, error: e }
    for (const p of this.pending.values()) p.reject(e)
    this.pending.clear()
    this.onExit?.(this.ended)
  }

  call<T>(method: string, ...args: unknown[]): Promise<T> {
    // 끝난 워커에 보낸 메시지는 아무 소리 없이 사라져 답이 영원히 오지 않으므로 보내지 않고 바로 거절한다
    if (this.ended || this.stopping) return Promise.reject(new Error('작업 프로세스가 이미 끝났습니다', { cause: this.ended?.error }))
    const id = ++this.seq
    return new Promise<T>((resolve, reject) => {
      this.pending.set(id, { resolve: resolve as (v: unknown) => void, reject })
      try {
        this.worker.postMessage({ id, method, args })
      } catch (e) {
        this.pending.delete(id)
        reject(e)
      }
    })
  }

  /** call과 같지만 M의 메서드 이름·인수로 보내고 그 메서드가 돌려주는 값(Promise면 푼 값)을 받는다 */
  request<K extends keyof M & string>(method: K, ...args: Parameters<M[K]>): Promise<Awaited<ReturnType<M[K]>>> {
    return this.call<Awaited<ReturnType<M[K]>>>(method, ...args)
  }

  terminate(): Promise<number> {
    this.stopping = true
    // 진짜 Worker는 exit가 먼저 오지만, 오지 않는 가짜 워커여도 끈 것으로 마무리한다 (finish는 한 번만 한다)
    return this.worker.terminate().finally(() => this.finish(exitError('작업 프로세스를 껐습니다')))
  }
}

/** 스택이 필요 없는 오류 (이벤트 안에서 만든 것이라 스택이 쓸모없고, 로그에 한 줄로 남게 한다) */
function exitError(message: string): Error {
  return Object.assign(new Error(message), { stack: message })
}

/**
 * 스스로 죽은 워커를 다시 띄워도 되는지 센다: windowMs 안에 max번 띄웠으면 더 띄우지 않는다
 * (시작하자마자 계속 죽는 워커를 끝없이 띄우지 않게). 기본은 1분에 3번.
 */
export class RestartLimit {
  private times: number[] = []

  constructor(
    private max = 3,
    private windowMs = 60_000,
    private now: () => number = () => Date.now(),
  ) {}

  /** 지금 다시 띄워도 되면 그 시각을 적고 true */
  take(): boolean {
    const t = this.now()
    this.times = this.times.filter((x) => t - x < this.windowMs)
    if (this.times.length >= this.max) return false
    this.times.push(t)
    return true
  }
}
