// 네트워크 요청. 실제 앱에서는 Electron net.fetch로 바꿔 끼워 Windows 프록시·VPN 설정을 따른다.
//
// 사이트 차단을 피하려고:
//  - 서버마다 동시에 보내는 요청 수를 제한한다.
//  - 429(너무 많은 요청)·503을 받으면 그 서버에는 한동안 요청하지 않는다.
//  - 받은 표지는 디스크에 저장해 같은 그림을 다시 요청하지 않는다 (covers.ts).

export type FetchImpl = (url: string, init?: RequestInit) => Promise<Response>

let fetchImpl: FetchImpl = (url, init) => fetch(url, init)

export function setFetchImpl(f: FetchImpl): void {
  fetchImpl = f
}

export class HttpError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message)
  }
}

const HOST_LIMIT: Record<string, number> = {
  'pics.dmm.co.jp': 6,
  'pics.dmm.com': 6,
  'r18.dev': 1,
}
const DEFAULT_LIMIT = 4
/** 서버가 쉬라고 하면 기다릴 시간 (Retry-After가 없을 때) */
const COOL_MS = 10 * 60_000

class HostGate {
  private active = new Map<string, number>()
  private waiting = new Map<string, (() => void)[]>()
  private coolUntil = new Map<string, number>()

  cooling(host: string): number {
    const until = this.coolUntil.get(host) ?? 0
    return Math.max(0, until - Date.now())
  }

  cool(host: string, ms: number): void {
    this.coolUntil.set(host, Date.now() + ms)
  }

  /** 지금 쉬는 중인 서버 목록 (설정 화면 표시용) */
  coolingHosts(): { host: string; ms: number }[] {
    return [...this.coolUntil.keys()].map((host) => ({ host, ms: this.cooling(host) })).filter((h) => h.ms > 0)
  }

  /** 서버의 자리 하나를 잡고, 돌려주는 함수를 건넨다 (여러 번 불러도 한 번만 돌려준다). */
  async acquire(host: string): Promise<() => void> {
    const limit = HOST_LIMIT[host] ?? DEFAULT_LIMIT
    if ((this.active.get(host) ?? 0) >= limit) {
      await new Promise<void>((resolve) => {
        const list = this.waiting.get(host) ?? []
        list.push(resolve)
        this.waiting.set(host, list)
      })
    }
    this.active.set(host, (this.active.get(host) ?? 0) + 1)
    let released = false
    return () => {
      if (released) return
      released = true
      this.active.set(host, (this.active.get(host) ?? 1) - 1)
      this.waiting.get(host)?.shift()?.()
    }
  }

  /** 지금 그 서버에서 자리를 쥐고 있는 요청 수 */
  inFlight(host: string): number {
    return this.active.get(host) ?? 0
  }

  async run<T>(host: string, fn: () => Promise<T>): Promise<T> {
    const release = await this.acquire(host)
    try {
      return await fn()
    } finally {
      release()
    }
  }
}

export const gate = new HostGate()

export interface FetchOptions {
  /** 내용 없이 있는지·크기만 물을 때 (request) */
  method?: 'HEAD'
  timeoutMs?: number
  signal?: AbortSignal
  headers?: Record<string, string>
}

function checkCooling(host: string): void {
  const ms = gate.cooling(host)
  if (ms > 0) throw new HttpError(429, `${host} 서버가 요청을 줄여 달라고 해서 ${Math.ceil(ms / 60_000)}분 동안 쉽니다`)
}

/** 429·503이면 그 서버를 쉬게 하고(Retry-After가 있으면 그 시간만큼) 응답을 버린 뒤 HttpError를 던진다. */
function rejectIfThrottled(host: string, res: Response): void {
  if (res.status !== 429 && res.status !== 503) return
  const retry = Number(res.headers.get('retry-after'))
  gate.cool(host, Number.isFinite(retry) && retry > 0 ? Math.min(retry * 1000, 60 * 60_000) : COOL_MS)
  res.body?.cancel().catch(() => {})
  throw new HttpError(res.status, `${host} 서버가 요청을 줄여 달라고 했습니다 (HTTP ${res.status})`)
}

/** 통째로 받는 응답(표지·덤프 목록 쪽)의 크기 상한. 표지 원본은 커도 몇 MB다 */
const MAX_BYTES = 40 * 1024 * 1024
/** 조금씩 계속 오더라도 응답 하나가 서버 자리를 쥐고 있을 수 있는 시간 */
const BODY_MAX_MS = 2 * 60_000

/**
 * 요청을 보내고, 자리와 시간 제한을 쥔 채 `use`로 응답을 쓴다. 응답 상태가 429·503이면 그 서버를 쉬게 한다.
 * `alive`를 부르면 시간 제한을 다시 잰다 (본문이 오고 있음). 멈춘 연결이 중단을 못 알아채도 `aborted`로 기다림을 끝낸다.
 */
async function send<T>(url: string, opts: FetchOptions, use: (res: Response, alive: () => void, aborted: Promise<never>) => Promise<T>): Promise<T> {
  const host = new URL(url).hostname
  checkCooling(host)
  return gate.run(host, async () => {
    // 자리를 기다리는 동안 취소됐거나 다른 요청이 서버를 쉬게 했을 수 있다
    opts.signal?.throwIfAborted()
    checkCooling(host)
    const ctrl = new AbortController()
    const ms = opts.timeoutMs ?? 20_000
    let timer = setTimeout(() => ctrl.abort(), ms)
    const alive = () => {
      clearTimeout(timer)
      timer = setTimeout(() => ctrl.abort(), ms)
    }
    const onAbort = () => ctrl.abort()
    opts.signal?.addEventListener('abort', onAbort, { once: true })
    const aborted = new Promise<never>((_, reject) => ctrl.signal.addEventListener('abort', () => reject(ctrl.signal.reason), { once: true }))
    aborted.catch(() => {})
    try {
      const res = await fetchImpl(url, { method: opts.method, signal: ctrl.signal, headers: opts.headers, redirect: 'follow' })
      rejectIfThrottled(host, res)
      return await use(res, alive, aborted)
    } catch (e) {
      if (ctrl.signal.aborted && !opts.signal?.aborted && !(e instanceof HttpError)) throw new Error('응답 시간이 초과되었습니다')
      throw e
    } finally {
      clearTimeout(timer)
      opts.signal?.removeEventListener('abort', onAbort)
    }
  })
}

/** 요청 하나. 자리와 시간 제한은 응답 머리까지만이다 (본문까지 받으려면 fetchBytes). */
export function request(url: string, opts: FetchOptions = {}): Promise<Response> {
  return send(url, opts, async (res) => res)
}

/** 본문을 끝까지 읽는다. 끊기거나(중단·시간 초과) 너무 크거나 오래 걸리면 연결을 닫고 예외. */
async function readBody(res: Response, alive: () => void, aborted: Promise<never>): Promise<Uint8Array> {
  if (!res.body) return new Uint8Array()
  const tooBig = () => new Error(`응답이 너무 큽니다 (${Math.round(MAX_BYTES / 1024 / 1024)}MB 넘음)`)
  const reader = res.body.getReader()
  const chunks: Uint8Array[] = []
  const start = Date.now()
  let size = 0
  try {
    if (Number(res.headers.get('content-length')) > MAX_BYTES) throw tooBig()
    for (;;) {
      const { done, value } = await Promise.race([reader.read(), aborted])
      if (done) break
      size += value.byteLength
      if (size > MAX_BYTES) throw tooBig()
      if (Date.now() - start > BODY_MAX_MS) throw new Error('응답 시간이 초과되었습니다')
      chunks.push(value)
      alive()
    }
  } catch (e) {
    reader.cancel().catch(() => {})
    throw e
  }
  const data = new Uint8Array(size)
  let at = 0
  for (const c of chunks) {
    data.set(c, at)
    at += c.byteLength
  }
  return data
}

/**
 * 내용을 통째로 받는다. 2xx가 아니면 HttpError.
 * 본문을 다 받을 때까지 서버 자리와 취소·시간 제한이 이어진다 (timeoutMs 동안 새로 오는 것이 없으면 시간 초과).
 */
export function fetchBytes(url: string, opts: FetchOptions = {}): Promise<{ data: Uint8Array; finalUrl: string; type: string }> {
  return send(url, opts, async (res, alive, aborted) => {
    if (!res.ok) {
      res.body?.cancel().catch(() => {})
      throw new HttpError(res.status, `HTTP ${res.status}`)
    }
    alive()
    const data = await readBody(res, alive, aborted)
    return { data, finalUrl: res.url || url, type: res.headers.get('content-type') ?? '' }
  })
}

/**
 * 응답 본문을 한 겹 싸서, 다 읽거나 읽다 실패하거나 취소·중단되면 `finish`를 한 번 부른다.
 * 이 함수가 abort 리스너를 달고, `finish`가 불리면 뗀다 (서버 자리를 돌려주는 일은 `finish`가 한다).
 */
function guardBody(body: ReadableStream<Uint8Array>, signal: AbortSignal | undefined, finish: () => void): ReadableStream<Uint8Array> {
  const reader = body.getReader()
  let ended = false
  let onAbort: () => void = () => {}
  const end = () => {
    if (ended) return false
    ended = true
    signal?.removeEventListener('abort', onAbort)
    finish()
    return true
  }
  return new ReadableStream<Uint8Array>({
    start(controller) {
      // 가짜 fetch나 멈춘 연결은 abort를 못 알아챌 수 있으므로, 중단되면 읽는 쪽에도 직접 오류를 알린다.
      onAbort = () => {
        if (!end()) return
        controller.error(signal?.reason)
        reader.cancel().catch(() => {})
      }
      if (signal?.aborted) onAbort()
      else signal?.addEventListener('abort', onAbort, { once: true })
    },
    async pull(controller) {
      try {
        const { done, value } = await reader.read()
        if (ended) return
        if (done) {
          end()
          controller.close()
        } else {
          controller.enqueue(value)
        }
      } catch (e) {
        if (end()) controller.error(e)
      }
    },
    cancel(reason) {
      end()
      return reader.cancel(reason)
    },
  })
}

/**
 * 큰 파일을 흘려 받는다 (덤프). Range로 이어받기를 지원한다.
 * 이미지 요청과 같은 규칙을 따른다: 받는 동안 그 서버의 자리 하나를 쥐고(`gate`), 429·503이면 그 서버를 쉬게 한다.
 * 자리는 본문을 다 읽거나 읽다 실패하거나 취소·중단될 때 돌려준다. 그러니 받은 쪽은 끝까지 읽거나 `body.cancel()`을 해야 한다.
 */
export async function fetchStream(url: string, opts: FetchOptions & { from?: number } = {}): Promise<Response> {
  const headers = { ...(opts.headers ?? {}) }
  if (opts.from) headers.Range = `bytes=${opts.from}-`
  const host = new URL(url).hostname
  checkCooling(host)
  const release = await gate.acquire(host)
  try {
    // 자리를 기다리는 동안 취소됐거나 다른 요청이 서버를 쉬게 했을 수 있다 (request()와 같다)
    opts.signal?.throwIfAborted()
    checkCooling(host)
    const res = await fetchImpl(url, { signal: opts.signal, headers, redirect: 'follow' })
    rejectIfThrottled(host, res)
    if (!res.ok) {
      res.body?.cancel().catch(() => {})
      throw new HttpError(res.status, `HTTP ${res.status}`)
    }
    if (!res.body) {
      release()
      return res
    }
    return new Response(guardBody(res.body, opts.signal, release), { status: res.status, statusText: res.statusText, headers: res.headers })
  } catch (e) {
    release()
    throw e
  }
}
