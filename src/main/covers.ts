// 표지 찾기·저장.
//  1. 수동으로 지정한 주소
//  2. 작품 데이터의 표지 주소 (같은 작품의 DVD·렌탈판 표지까지)
//  3. 그래도 없으면 ShowCover 규칙으로 품번에서 주소 후보를 만들어 차례로 확인
// 받은 표지는 디스크에 저장해서(diskCache.ts) 같은 그림을 다시 요청하지 않는다.
import { makeImageURLs, parseCode } from '@shared/codes'
import { errText } from '@shared/errText'
import type { CoverFailure, CoverInfo, Settings } from '@shared/types'
import type { DiskCache } from './diskCache'
import { imageSize, isPlaceholder, type ImageSize } from './imageSize'
import { JobQueue } from './jobQueue'
import type { JsonStore } from './jsonStore'
import { fetchBytes, HttpError } from './net'

export { DiskCache } from './diskCache'

export interface CoverHit extends ImageSize {
  data: Uint8Array
  url: string
  source: CoverInfo['source']
}

export interface CoverCatalog {
  /** 작품 번호 → [번호, 품번, 표지, 다른 판 표지들] */
  cover(id: number): Promise<[number, string, string | null, string[]] | null>
  idByCode(code: string): Promise<number | null>
  /** 같은 계열의 최근 작품 표지 주소 */
  prefixSamples(prefix: string): Promise<{ num: number; urls: string[] }[]>
}

/**
 * 같은 계열 작품의 표지 주소에서 번호만 바꿔 새 품번의 주소를 짐작한다.
 *   SSIS-950: .../ssis00950/ssis00950pl.jpg → SSIS-999: .../ssis00999/ssis00999pl.jpg
 * 덤프 뒤에 나온 새 작품은 대부분 이 첫 후보로 찾는다.
 */
export function learnedURLs(prefix: string, num: number, suffix: string, samples: { num: number; urls: string[] }[]): string[] {
  const p = prefix.toLowerCase()
  const out = new Set<string>()
  for (const s of samples) {
    for (const url of s.urls) {
      for (const pad of [5, 3, 0]) {
        const from = `${p}${String(s.num).padStart(pad, '0')}`
        // 번호 뒤에 숫자가 이어지면 다른 자릿수로 맞춘 것이라 건너뛴다.
        const re = new RegExp(`${from.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?!\\d)`, 'gi')
        if (!re.test(url)) continue
        out.add(url.replace(re, `${p}${String(num).padStart(pad, '0')}${suffix.toLowerCase()}`))
        break
      }
    }
  }
  return [...out]
}

/** 자동으로 찾다 실패한 품번은 6시간 동안 다시 찾지 않는다 ("다시 찾기"는 바로). */
const FAILURE_MS = 6 * 3600_000
const FORCED_FAILURE_MS = 10 * 60_000
/** 자동으로 확인하는 후보 수 한도. 넓은 탐색은 "다시 찾기"를 눌렀을 때만. */
const AUTO_CANDIDATES = 24

export class CoverResolver {
  private failures = new Map<string, CoverFailure & { until: number }>()
  private inflight = new Map<string, Promise<CoverHit>>()
  private codeQueue = new JobQueue(4)
  private requestQueue = new JobQueue(12)

  constructor(
    readonly cache: DiskCache,
    private settings: () => Settings,
    private catalog: CoverCatalog,
    private overrides: JsonStore<Record<string, string>>,
    private found: JsonStore<Record<string, { url: string; at: number }>>,
  ) {}

  /** 주소 하나: 캐시 → 서버. any가 아니면 DMM 안내 그림은 실패로 본다. */
  async load(url: string, opts: { timeoutMs?: number; signal?: AbortSignal; any?: boolean } = {}): Promise<Omit<CoverHit, 'source'>> {
    const cached = await this.cache.read(url)
    if (cached) {
      const size = imageSize(cached)
      if (size) return { data: cached, url, ...size }
      await this.cache.remove(url)
    }
    const { data, finalUrl } = await fetchBytes(url, { timeoutMs: opts.timeoutMs ?? 20_000, signal: opts.signal })
    const size = imageSize(data)
    if (!size) throw new Error('이미지가 아닙니다')
    if (!opts.any && isPlaceholder(size, finalUrl)) throw new Error('표지 대신 안내 그림이 왔습니다')
    await this.cache.write(url, data)
    return { data, url, ...size }
  }

  private once(key: string, work: () => Promise<CoverHit>): Promise<CoverHit> {
    const running = this.inflight.get(key)
    if (running) return running
    const p = work().finally(() => this.inflight.delete(key))
    this.inflight.set(key, p)
    return p
  }

  forWork(id: number, force = false): Promise<CoverHit> {
    return this.once(`w:${id}:${force}`, async () => {
      const row = await this.catalog.cover(id)
      if (!row) throw new Error('작품을 찾을 수 없습니다')
      const [, code, jacket, alt] = row
      const tried = new Set<string>()
      const manual = await this.tryManual(code)
      if (manual) return manual
      let reason = '표지 주소가 없습니다'
      for (const url of [jacket, ...alt]) {
        if (!url || tried.has(url)) continue
        tried.add(url)
        try {
          return { ...(await this.load(url)), source: 'catalog' }
        } catch (e) {
          reason = errText(e)
          if (e instanceof HttpError && e.status === 429) throw e
        }
      }
      // 데이터의 주소가 모두 안 되면 (발매 전이라 그림이 아직 없는 경우가 대부분)
      // 사용자가 "다시 찾기"를 눌렀을 때만 품번 규칙으로 넓게 찾는다. 목록을 볼 때마다 수십 개씩 요청하지 않게.
      if (!force) throw new Error(`표지가 아직 없습니다 (${reason})`)
      try {
        return await this.probe(code, force, tried)
      } catch (e) {
        throw new Error(`${reason} · ${errText(e)}`)
      }
    })
  }

  forCode(input: string, force = false): Promise<CoverHit> {
    const parsed = parseCode(input)
    if (!parsed) return Promise.reject(new Error('품번을 확인할 수 없습니다'))
    const code = parsed.code
    return this.once(`c:${code}:${force}`, async () => {
      const id = await this.catalog.idByCode(code).catch(() => null)
      if (id) return this.forWork(id, force)
      const manual = await this.tryManual(code)
      if (manual) return manual
      return this.probe(code, force, new Set())
    })
  }

  private async tryManual(code: string): Promise<CoverHit | null> {
    const url = this.overrides.get()[code]
    if (!url) return null
    try {
      return { ...(await this.load(url, { any: true })), source: 'manual' }
    } catch {
      return null
    }
  }

  /** ShowCover Resolver.search와 같은 방식: 후보 여러 개를 동시에 확인하고, 하나가 되면 나머지를 취소한다. */
  private async probe(code: string, force: boolean, skip: Set<string>): Promise<CoverHit> {
    const failure = this.failures.get(code)
    if (!force && failure && failure.until > Date.now()) throw new Error(failure.reason)
    const remembered = this.found.get()[code]?.url
    if (remembered && !skip.has(remembered)) {
      try {
        return { ...(await this.load(remembered)), source: 'cache' }
      } catch {
        skip.add(remembered)
      }
    }
    const s = this.settings()
    this.codeQueue.limit = s.probeConcurrency
    this.requestQueue.limit = Math.min(12, s.probeConcurrency * s.probeCandidates)
    this.requestQueue.drain()
    const parsed = parseCode(code)
    const samples = parsed ? await this.catalog.prefixSamples(parsed.prefix).catch(() => []) : []
    const learned = parsed ? learnedURLs(parsed.prefix, parsed.num, parsed.suffix, samples) : []
    return this.codeQueue.run(async () => {
      const all = [...new Set([...learned, ...makeImageURLs(code, force)])].filter((u) => !skip.has(u))
      const urls = force ? all : all.slice(0, AUTO_CANDIDATES)
      const started = Date.now()
      const budget = force ? Math.max(s.probeBudget, 30_000) : s.probeBudget
      const attempts: string[] = []
      let reason = '사용할 수 있는 표지를 찾지 못했습니다'
      const ctrl = new AbortController()
      const timer = setTimeout(() => {
        reason = '표지 찾기 시간이 초과되었습니다'
        ctrl.abort()
      }, budget)
      let next = 0
      const worker = async (): Promise<Omit<CoverHit, 'source'>> => {
        while (!ctrl.signal.aborted && next < urls.length) {
          const url = urls[next++]
          try {
            const hit = await this.requestQueue.run(() => {
              if (ctrl.signal.aborted) throw new Error(reason)
              const remaining = budget - (Date.now() - started)
              if (remaining <= 0) throw new Error(reason)
              attempts.push(url)
              return this.load(url, { timeoutMs: Math.min(s.probeTimeout, remaining), signal: ctrl.signal })
            }, force)
            if (ctrl.signal.aborted) break
            ctrl.abort() // 하나가 되면 다른 후보 요청을 멈춘다.
            return hit
          } catch (e) {
            if (e instanceof HttpError && e.status === 429) {
              reason = e.message
              ctrl.abort()
            } else if (!ctrl.signal.aborted && !(e instanceof HttpError && e.status === 404)) {
              reason = errText(e)
            }
          }
        }
        throw new Error(reason)
      }
      try {
        const hit = await Promise.any(Array.from({ length: Math.max(1, Math.min(s.probeCandidates, urls.length)) }, worker))
        this.failures.delete(code)
        this.found.update((all) => ({ ...all, [code]: { url: hit.url, at: Date.now() } }))
        return { ...hit, source: 'probe' as const }
      } catch {
        const record = {
          code,
          reason: urls.length ? reason : '이 품번으로 만들 수 있는 주소가 없습니다',
          attempts: attempts.slice(-20),
          attemptCount: attempts.length,
          at: Date.now(),
          until: Date.now() + (force ? FORCED_FAILURE_MS : FAILURE_MS),
        }
        this.failures.set(code, record)
        throw new Error(record.reason)
      } finally {
        clearTimeout(timer)
      }
    }, force)
  }

  failure(code: string): CoverFailure | null {
    const f = this.failures.get(code)
    if (!f) return null
    const { until: _until, ...rest } = f
    return rest
  }

  clearFailures(): void {
    this.failures.clear()
  }

  override(code: string): string | null {
    return this.overrides.get()[code] ?? null
  }

  /** 수동 주소 지정. 먼저 실제로 불러와 본다. null이면 해제. */
  async setOverride(code: string, url: string | null): Promise<CoverInfo | null> {
    if (url === null) {
      this.overrides.update((all) => {
        const next = { ...all }
        delete next[code]
        return next
      })
      this.failures.delete(code)
      return null
    }
    let u: URL
    try {
      u = new URL(url.trim())
    } catch {
      throw new Error('주소 형식이 아닙니다')
    }
    if (u.protocol !== 'https:' || u.username || u.password) throw new Error('https:// 이미지 주소만 쓸 수 있습니다')
    const hit = await this.load(u.href, { any: true })
    this.overrides.update((all) => ({ ...all, [code]: u.href }))
    this.failures.delete(code)
    return { url: hit.url, width: hit.width, height: hit.height, source: 'manual' }
  }
}
