// 화면(렌더러) 오류를 app.log로 보내는 판단. 배포판은 개발자 도구가 꺼져 있어(window.ts) 화면의 console.error가 아무 데도 남지 않는다.
// main이 창의 console-message를 받아 오류 수준만 여기를 거쳐 logError('화면', …)로 남긴다. 처리하지 못한 오류(window error)와
// unhandledrejection은 Chromium이 "Uncaught …"를 오류 수준 콘솔 메시지로 찍으므로 같은 길로 온다 (화면에 따로 코드를 두지 않는다).
// 어떤 글을 얼마나 남길지는 여기서 정한다 (electron을 가져오지 않아 node 테스트가 직접 확인한다). 한 번 터지면 수천 번 되풀이되는 오류가 많아서
// app.log(1MB 상한)가 그 오류로 차지 않게 같은 글은 한 번, 분당·전체 줄 수, 길이를 막는다.
import { IMG_SCHEME } from '@shared/constants'

export interface RendererLogLimits {
  /** 1분에 남길 줄 수 (넘으면 그 1분은 안내 한 줄만 남기고 버린다) */
  perMinute: number
  /** 앱을 켠 동안 남길 줄 수 (이 줄이 마지막 안내 줄이다. 이후는 영영 남기지 않는다) */
  total: number
  /** 글 길이 (스택이 길어도 한 번에 이만큼만) */
  maxLength: number
  /** 같은 글인지 가리려고 기억하는 글의 수 (오래된 글부터 잊는다) */
  remember: number
}

export const RENDERER_LOG_LIMITS: RendererLogLimits = { perMinute: 10, total: 200, maxLength: 2000, remember: 100 }

/** 같은 글인지는 앞 이만큼으로 가린다 (끝이 매번 다른 긴 글이 메모리를 채우지 않게) */
const KEY_LENGTH = 300
const WINDOW_MS = 60_000

/** console-message가 주는 것 중 쓰는 것. Electron 44는 이벤트 객체에 담아 준다 (예전의 인수 4개 모양이 아니다) */
export interface ConsoleDetails {
  level?: unknown
  message?: unknown
  lineNumber?: unknown
  sourceId?: unknown
}

/** 오류 수준인가: Electron 44의 level은 'info'·'warning'·'error'·'debug' 글자다. 예전의 숫자(0~3, 3이 오류)도 받는다 */
export function isErrorLevel(level: unknown): boolean {
  return level === 'error' || level === 3
}

/** "file:///…/assets/index-Dq3.js?v=1" 같은 주소에서 파일 이름만 ("index-Dq3.js") */
function fileName(sourceId: string): string {
  return sourceId.split(/[?#]/)[0].split(/[/\\]/).pop() || ''
}

/**
 * 남길 글. key는 같은 글인지 가리는 열쇠(위치를 뺀 글의 앞부분), text는 app.log에 쓸 글(위치를 덧붙이고, 길면 자름).
 * 오류가 아니거나 글이 없으면 null. 화면 <img>가 쓰는 그림 프로토콜(cimg)의 "Failed to load resource"도 null이다:
 * 표지가 없으면 일부러 404를 돌려주고 화면이 대체 그림을 보이므로 오류가 아니다.
 */
export function describeRendererError(d: ConsoleDetails, maxLength: number): { key: string; text: string } | null {
  if (!isErrorLevel(d.level) || typeof d.message !== 'string') return null
  const message = d.message.trim()
  if (!message) return null
  const source = typeof d.sourceId === 'string' ? d.sourceId : ''
  if (message.startsWith('Failed to load resource') && source.startsWith(`${IMG_SCHEME}:`)) return null
  const body = message.length > maxLength ? `${message.slice(0, maxLength)}…(${message.length - maxLength}자 더 있음)` : message
  const file = fileName(source)
  const line = typeof d.lineNumber === 'number' && d.lineNumber > 0 ? `:${d.lineNumber}` : ''
  return { key: message.slice(0, KEY_LENGTH), text: file ? `${body} (${file}${line})` : body }
}

/** 10·100·1000…번째 (반복이 얼마나 되는지 알 만큼만 남긴다) */
const milestone = (n: number) => n >= 10 && /^10+$/.test(String(n))

/**
 * 화면 오류를 남길지 정하고 남긴다 (write로). 같은 글은 한 번만 남기고 10·100·1000번째 반복에만 "n번째" 한 줄을 더한다.
 * 한도(분당·전체)에 걸려 남기지 못한 새 글은 "본 글"로 치지 않으므로, 한도가 풀린 뒤 다시 오면 그때 남긴다.
 */
export class RendererErrorLog {
  /** 이미 남긴 글(key) → 지금까지 온 횟수. Map의 순서가 최근에 온 순서다 */
  private seen = new Map<string, number>()
  private windowStart = -Infinity
  private inWindow = 0
  private overflowed = false
  private written = 0
  private stopped = false

  constructor(
    private write: (line: string) => void,
    private now: () => number = Date.now,
    private limits: RendererLogLimits = RENDERER_LOG_LIMITS,
  ) {}

  accept(details: ConsoleDetails): void {
    const d = describeRendererError(details, this.limits.maxLength)
    if (!d || this.stopped) return
    const count = this.seen.get(d.key)
    if (count === undefined) {
      if (this.emit(d.text)) this.remember(d.key, 1)
      return
    }
    this.remember(d.key, count + 1)
    if (milestone(count + 1)) this.emit(`같은 화면 오류가 ${count + 1}번째 반복됩니다: ${d.key.split('\n')[0].slice(0, 80)}`)
  }

  /** 글을 최근 순으로 기억한다. remember개를 넘으면 가장 오래된 것부터 잊는다 */
  private remember(key: string, count: number): void {
    this.seen.delete(key)
    this.seen.set(key, count)
    while (this.seen.size > this.limits.remember) this.seen.delete(this.seen.keys().next().value as string)
  }

  /** 분당 한도 안이면 남기고 true. 넘으면 그 1분에 한 번 안내만 남기고 false */
  private emit(line: string): boolean {
    const t = this.now()
    if (t - this.windowStart >= WINDOW_MS) {
      this.windowStart = t
      this.inWindow = 0
      this.overflowed = false
    }
    if (this.inWindow >= this.limits.perMinute) {
      if (!this.overflowed) {
        this.overflowed = true
        this.put(`화면 오류가 1분에 ${this.limits.perMinute}줄을 넘어 이 1분 동안은 더 남기지 않습니다`)
      }
      return false
    }
    this.inWindow++
    this.put(line)
    return true
  }

  /** 전체 한도 안이면 쓴다. 마지막 줄 자리에는 안내를 쓰고 이후는 영영 쓰지 않는다 */
  private put(line: string): void {
    if (this.stopped) return
    this.written++
    if (this.written >= this.limits.total) {
      this.stopped = true
      this.write(`화면 오류 기록이 ${this.limits.total}줄에 이르러 이번에 켠 동안은 더 남기지 않습니다`)
      return
    }
    this.write(line)
  }
}
