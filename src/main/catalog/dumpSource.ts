// r18.dev 공개 덤프 (매주 화요일 갱신, CC0). https://r18.dev/dumps
// 목록 페이지는 2026-12-29부터 앱의 요청에 봇 확인을 주므로 읽지 않는다. 파일 이름이 화요일 날짜라, 저장소(Wasabi S3)에
// 가장 최근 화요일 파일이 있는지 물어 최신을 정하고 거기서 한 번에 받는다 (소유자 결정 2026-12-29).
import fs from 'node:fs'
import type { DumpInfo } from '@shared/types'
import { fetchStream, HttpError, request } from '../net'

const STORAGE = 'https://r18dotdev.s3.eu-west-1.wasabisys.com/dumps'
const DAY = 86_400_000
/** 덤프가 올라오기 시작하는 시각 (화요일 03:00~04:00 UTC) */
const UPLOAD_HOUR = 3 * 3_600_000

export const dumpUrl = (date: string): string => `${STORAGE}/r18dotdev_dump_${date}.sql.gz`

/** 지금 올라와 있을 만한 덤프 날짜: 가장 최근 화요일, 그 전 주 화요일 */
export function dumpDates(now: number): string[] {
  const day = Math.floor((now - UPLOAD_HOUR) / DAY)
  // 1970-01-01(0일째)은 목요일. 5일째가 첫 화요일
  const tuesday = day - ((((day - 5) % 7) + 7) % 7)
  return [tuesday, tuesday - 7].map((d) => new Date(d * DAY).toISOString().slice(0, 10))
}

export function dumpDateFromName(name: string): string | null {
  return /(\d{4}-\d{2}-\d{2})/.exec(name)?.[1] ?? null
}

/** 덤프는 r18.dev나 그 저장소(Wasabi)에서만 받는다. */
export function allowedDumpUrl(url: string): boolean {
  try {
    const u = new URL(url)
    return u.protocol === 'https:' && (u.hostname === 'r18.dev' || u.hostname.endsWith('.wasabisys.com'))
  } catch {
    return false
  }
}

/** 저장소가 앱의 요청을 거부했다. 피해 가지 않고 브라우저로 받게 안내한다. */
export class DumpsBlockedError extends Error {}

/**
 * 최신 덤프 찾기: 가장 최근 화요일 파일이 있는지만 묻는다 (HEAD, 내용은 받지 않음). 아직 없으면(404) 그 전 주까지 한 번 더.
 * 거부하면(403) 바로 멈춘다.
 */
export async function checkLatest(now = Date.now()): Promise<DumpInfo> {
  for (const date of dumpDates(now)) {
    const url = dumpUrl(date)
    const res = await request(url, { method: 'HEAD', timeoutMs: 30_000 })
    res.body?.cancel().catch(() => {})
    if (res.ok) {
      const size = Number(res.headers.get('content-length'))
      return { url, date, sizeText: size > 0 ? `${(size / 1024 / 1024).toFixed(1)} MiB` : null }
    }
    if (res.status === 403) throw new DumpsBlockedError('덤프 저장소가 앱의 요청을 거부했습니다 (HTTP 403)')
    if (res.status !== 404) throw new HttpError(res.status, `HTTP ${res.status}`)
  }
  throw new Error('최근 2주 사이의 덤프 파일을 찾지 못했습니다. r18.dev/dumps를 브라우저로 확인해 주세요')
}

/**
 * 받기. 끊기면 .part 파일에서 이어받는다.
 * onProgress(받은 바이트, 전체 바이트 또는 0)
 */
export async function downloadDump(url: string, dest: string, onProgress: (bytes: number, total: number) => void, signal: AbortSignal): Promise<void> {
  if (!allowedDumpUrl(url)) throw new Error('허용하지 않은 주소입니다')
  const part = `${dest}.part`
  let from = 0
  try {
    from = fs.statSync(part).size
  } catch {
    from = 0
  }
  // 1분 동안 아무것도 오지 않으면 멈춘 것으로 보고 끊는다 (다시 누르면 이어받기).
  const ctrl = new AbortController()
  let stalled = false
  const onAbort = () => ctrl.abort()
  signal.addEventListener('abort', onAbort, { once: true })
  let stallTimer = setTimeout(() => ((stalled = true), ctrl.abort()), 60_000)
  const kick = () => {
    clearTimeout(stallTimer)
    stallTimer = setTimeout(() => ((stalled = true), ctrl.abort()), 60_000)
  }
  let out: fs.WriteStream | null = null
  let reader: ReadableStreamDefaultReader<Uint8Array> | null = null
  let bytes = from
  let total = 0
  try {
    const res = await fetchStream(url, { from, signal: ctrl.signal })
    // 읽기 전에 잡아 둬야 아래에서 어디가 실패해도 finally가 닫아 서버 자리(gate)를 돌려준다
    if (!res.body) throw new Error('받을 내용이 없습니다')
    reader = res.body.getReader()
    // 서버가 이어받기를 받지 않으면 처음부터
    if (from && res.status !== 206) from = bytes = 0
    const length = Number(res.headers.get('content-length') ?? 0)
    total = length ? from + length : 0
    out = fs.createWriteStream(part, { flags: from ? 'a' : 'w' })
    let last = 0
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      kick()
      const stream = out
      if (!stream.write(value)) await new Promise<void>((r) => stream.once('drain', () => r()))
      bytes += value.byteLength
      const now = Date.now()
      if (now - last > 200) {
        last = now
        onProgress(bytes, total)
      }
    }
  } catch (e) {
    if (signal.aborted) throw new Error('취소했습니다')
    if (stalled) throw new Error('서버 응답이 멈췄습니다. 다시 누르면 받은 데까지 이어받습니다')
    throw e
  } finally {
    clearTimeout(stallTimer)
    signal.removeEventListener('abort', onAbort)
    // 다 읽었으면 아무 일도 없고, 도중에 실패했으면 응답을 닫는다
    const body = reader as ReadableStreamDefaultReader<Uint8Array> | null
    body?.cancel().catch(() => {})
    const stream = out as fs.WriteStream | null
    if (stream) await new Promise<void>((r) => stream.end(() => r()))
  }
  if (total && bytes < total) throw new Error('받는 도중 끊겼습니다. 다시 누르면 이어받습니다')
  // gzip 파일인지 확인 (Cloudflare 확인 화면 같은 HTML이 오면 거른다)
  const fd = fs.openSync(part, 'r')
  const head = Buffer.alloc(2)
  fs.readSync(fd, head, 0, 2, 0)
  fs.closeSync(fd)
  if (head[0] !== 0x1f || head[1] !== 0x8b) {
    fs.rmSync(part, { force: true })
    throw new Error('받은 파일이 덤프(gzip)가 아닙니다. 사이트가 요청을 막았을 수 있어 잠시 뒤 다시 시도하세요')
  }
  fs.renameSync(part, dest)
  onProgress(bytes, total || bytes)
}
