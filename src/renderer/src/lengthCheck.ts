// 수록 시간 ↔ 파일 길이 검사: 작품 데이터의 수록 시간(분)과 내 영상 파일의 길이를 견줘 잘린 파일·다른 작품이 의심되는 것을 모은다.
// 읽기만 한다 (파일에 손대지 않는다). 화면(LengthCheck)이 쓰고 window.api를 읽지 않는 순수 함수라 단위 테스트가 직접 부른다.
// 파일은 이름의 품번 그대로의 수록 시간과 견준다: 한정판(MXGS-1450D)·렌탈판처럼 품번이 다른 판은 그 판의 수록 시간이고,
// 다른 판으로 바꿔 보지 않는다 (같은 품번의 배포·DVD·렌탈판은 가져올 때 하나로 합쳐 배포판 값이 먼저다).
import { dirOf } from '@shared/videoPaths'
import type { WorkRuntime } from '@shared/types'
import type { VideoFile } from '@shared/videoTypes'
import { formatDuration } from './videoFormat'

/** 파일 길이가 수록 시간의 이 비율 미만이면 의심한다 (소유자가 정함) */
export const SHORT_RATIO = 0.7

/** 견준 한 단위: 파일 하나, 또는 분할 파일(cd1·cd2 …)을 합친 것 */
export interface LengthRow {
  code: string
  /** 작품 데이터의 수록 시간 (분) */
  runtime: number
  /** 파일 길이 (분할 파일은 합, 초) */
  seconds: number
  /** 파일 길이 / 수록 시간 */
  ratio: number
  files: VideoFile[]
  /** short: 잘린 파일·다른 작품 의심 / confirm: 총집편·DVD라 수록 시간이 맞지 않을 수 있어 확인 필요 (의심으로 세지 않는다) */
  kind: 'short' | 'confirm'
  /** confirm의 까닭 */
  why: 'compilation' | 'dvd' | null
}

export interface LengthCheck {
  short: LengthRow[]
  confirm: LengthRow[]
  /** 견준 단위 수 */
  checked: number
  /** 길이를 몰라(영상 정보를 아직 읽지 않음·읽지 못함) 건너뛴 단위 수 */
  unread: number
  /** 작품 데이터에 수록 시간이 없어 건너뛴 단위 수 */
  noRuntime: number
}

/** 검사할 파일: 작품 데이터에 있는 품번이 정해진 것 (검수 대기 중인 후보는 아직 이어지지 않았으니 뺀다) */
const eligible = (f: VideoFile): f is VideoFile & { code: string } => f.kind === 'catalog' && !!f.code && !f.review

/** 수록 시간을 물을 품번 (검사할 파일의 품번, 정렬) */
export function lengthCodes(files: readonly VideoFile[]): string[] {
  return [...new Set(files.filter(eligible).map((f) => f.code))].sort()
}

/**
 * 같은 작품의 파일을 단위로 나눈다: 분할 파일은 같은 폴더끼리 합치고, 나머지는 파일마다.
 * 같은 폴더에 같은 분할 번호가 둘 있으면(형식만 다른 복사본) 길이가 겹쳐 더해져 짧은 것을 놓칠 수 있다 (의심을 덜 내는 쪽이라 두었다).
 */
function unitsOf(files: VideoFile[]): VideoFile[][] {
  const units: VideoFile[][] = []
  const parts = new Map<string, VideoFile[]>()
  for (const f of files) {
    if (f.part === null || f.dvd) {
      units.push([f])
      continue
    }
    const key = `${f.root}|${dirOf(f).toLowerCase()}`
    const list = parts.get(key)
    if (list) list.push(f)
    else {
      const fresh = [f]
      parts.set(key, fresh)
      units.push(fresh)
    }
  }
  return units
}

/** runtimes: 품번 → 작품 데이터의 수록 시간. 목록에 없는 품번은 건너뛴다 */
export function lengthCheck(files: readonly VideoFile[], runtimes: ReadonlyMap<string, WorkRuntime>): LengthCheck {
  const byCode = new Map<string, VideoFile[]>()
  for (const f of files) {
    if (!eligible(f)) continue
    const list = byCode.get(f.code)
    if (list) list.push(f)
    else byCode.set(f.code, [f])
  }
  const out: LengthCheck = { short: [], confirm: [], checked: 0, unread: 0, noRuntime: 0 }
  for (const [code, list] of byCode) {
    const info = runtimes.get(code)
    for (const unit of unitsOf(list)) {
      if (!info?.runtime || info.runtime <= 0) {
        out.noRuntime++
        continue
      }
      if (unit.some((f) => !f.duration || !Number.isFinite(f.duration))) {
        out.unread++
        continue
      }
      out.checked++
      const seconds = unit.reduce((a, f) => a + (f.duration ?? 0), 0)
      const ratio = seconds / 60 / info.runtime
      if (ratio >= SHORT_RATIO) continue
      const why = unit.some((f) => f.dvd) ? 'dvd' : info.compilation ? 'compilation' : null
      const row: LengthRow = { code, runtime: info.runtime, seconds, ratio, files: unit, kind: why ? 'confirm' : 'short', why }
      ;(why ? out.confirm : out.short).push(row)
    }
  }
  const order = (a: LengthRow, b: LengthRow) => a.ratio - b.ratio || a.code.localeCompare(b.code, 'en', { numeric: true })
  out.short.sort(order)
  out.confirm.sort(order)
  return out
}

/** "수록 120분 · 파일 38분 (32%)" */
export function lengthText(r: Pick<LengthRow, 'runtime' | 'seconds' | 'ratio'>): string {
  return `수록 ${r.runtime}분 · 파일 ${formatDuration(r.seconds)} (${Math.round(r.ratio * 100)}%)`
}

/** 확인 필요의 까닭 글 */
export const CONFIRM_WHY: Record<NonNullable<LengthRow['why']>, string> = {
  compilation: '총집편·베스트라 수록 시간과 파일이 다를 수 있습니다',
  // 영상 정보는 DVD의 첫 VOB 파일 하나만 읽는다 (media.ts)
  dvd: 'DVD 폴더는 첫 VOB 파일의 길이만 읽어 짧게 나올 수 있습니다',
}

/** 목록 위의 한 줄 요약 */
export function lengthSummary(c: LengthCheck): string {
  const parts = [`${c.checked.toLocaleString()}개를 견줬습니다`]
  if (c.unread) parts.push(`길이를 모르는 ${c.unread.toLocaleString()}개는 건너뜀`)
  if (c.noRuntime) parts.push(`수록 시간이 없는 ${c.noRuntime.toLocaleString()}개는 건너뜀`)
  return parts.join(' · ')
}

/** 분할 묶음의 순서에는 무관하고, 파일·품번·크기·수정 시각·검사 기준이 달라지면 예외를 다시 확인한다. */
export function lengthSignature(row: LengthRow): string {
  return JSON.stringify([row.code, row.runtime, row.files.map((f) => [f.id, f.size, f.mtime, f.duration]).sort((a, b) => String(a[0]).localeCompare(String(b[0])))])
}

export function reviewedLengths(check: LengthCheck, signatures: readonly string[]): LengthCheck & { normal: LengthRow[] } {
  const known = new Set(signatures)
  const normal = [...check.short, ...check.confirm].filter((r) => known.has(lengthSignature(r)))
  return { ...check, short: check.short.filter((r) => !known.has(lengthSignature(r))), confirm: check.confirm.filter((r) => !known.has(lengthSignature(r))), normal }
}
