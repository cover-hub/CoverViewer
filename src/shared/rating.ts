// 내 평점: 영상 파일 이름 끝이나 앞에 붙인 ㅁ(U+3141) 개수, 1~4점. 소유자가 오래 써 온 표시라 파일 이름이 곧 기록이다.
//   SSIS-001ㅁㅁ.mp4 → 2점, ㅁㅁsite800.com@SSIS-001.mp4 → 2점, EBWH-054 ㅁㅁ.mp4 → 2점, site800.com@ADN-714ㅁㅁ_.mp4 → 2점
// 앱에서 바꿀 때는 이름의 ㅁ 부분만 고친다 (나머지 글자는 그대로). 표시가 없던 파일은 끝에 붙인다 (실제 이름 288개 중 258개가 끝).
// (2026-10-11 실제 이름: 끝 258개(1점 66·2점 160·3점 31·4점 1), 앞 30개(2점 28·3점 2), 앞뒤 모두 붙은 것은 없음)

export const RATING_MARK = 'ㅁ'
export const MAX_RATING = 4

/** ㅁ (U+3141). 조합형 ᄆ(U+1106)은 맥에서 온 이름의 첫소리일 수 있어(마돈나) 읽지 않는다 */
const MARK = 'ㅁ'
/** 끝의 표시: 뒤에 _·빈칸만 있어도 끝으로 본다 (ADN-714ㅁㅁ_) */
const END = new RegExp(`${MARK}+(?=[\\s_]*$)`)
const START = new RegExp(`^${MARK}+`)

interface Mark {
  side: 'end' | 'start'
  /** 표시 글자의 자리 [start, end) */
  start: number
  end: number
}

/** 이름(확장자 뺀 것)의 평점 표시. 끝을 먼저 보고, 없으면 앞. */
function findMark(base: string): Mark | null {
  const e = END.exec(base)
  if (e) return { side: 'end', start: e.index, end: e.index + e[0].length }
  const s = START.exec(base)
  if (s) return { side: 'start', start: 0, end: s[0].length }
  return null
}

export function clampRating(n: unknown): number {
  const v = Math.round(Number(n))
  return Number.isFinite(v) ? Math.min(MAX_RATING, Math.max(0, v)) : 0
}

/** 이름(확장자 뺀 것)의 평점 (0 = 없음). 4개가 넘으면 4점. */
export function ratingOf(base: string): number {
  const m = findMark(base)
  return m ? Math.min(MAX_RATING, m.end - m.start) : 0
}

/**
 * 평점을 바꾼 이름(확장자 뺀 것). ㅁ 부분만 고친다.
 * 지울 때(0점)는 이름과 표시 사이의 빈칸 하나도 함께 지운다 (EBWH-054 ㅁㅁ → EBWH-054).
 */
export function withRating(base: string, rating: number): string {
  const r = clampRating(rating)
  const marks = RATING_MARK.repeat(r)
  const m = findMark(base)
  if (!m) return base + marks
  let start = m.start
  let end = m.end
  if (!r) {
    if (m.side === 'end' && base[start - 1] === ' ') start--
    if (m.side === 'start' && base[end] === ' ') end++
  }
  return base.slice(0, start) + marks + base.slice(end)
}

/**
 * 평점 표시의 모양 (이름을 새로 지을 때 같은 자리·같은 띄어쓰기로 다시 붙이려고): 표시 글자 그대로, 앞인지 끝인지,
 * 이름과 표시 사이가 빈칸인지. 표시가 없으면 null. EBWH-054 ㅁㅁ → { marks: 'ㅁㅁ', side: 'end', gap: ' ' }
 */
export function ratingParts(base: string): { marks: string; side: 'end' | 'start'; gap: '' | ' ' } | null {
  const m = findMark(base)
  if (!m) return null
  const next = m.side === 'end' ? base[m.start - 1] : base[m.end]
  return { marks: base.slice(m.start, m.end), side: m.side, gap: next !== undefined && /\s/.test(next) ? ' ' : '' }
}

/** 평점 표시를 뺀 이름(확장자 뺀 것). 품번 찾기와 재생 기록 열쇠에 쓴다 (평점을 바꿔도 같은 파일로 본다). */
export function stripRating(base: string): string {
  return findMark(base) ? withRating(base, 0) : base
}

/** 확장자까지 있는 파일 이름의 평점. DVD 항목은 폴더 이름이라 확장자가 없다. */
export function fileRating(f: { name: string; dvd?: boolean }): number {
  return ratingOf(f.dvd ? f.name : splitExt(f.name)[0])
}

/** "이름.mp4" → ["이름", ".mp4"] */
export function splitExt(name: string): [string, string] {
  const m = /\.[A-Za-z0-9]{1,5}$/.exec(name)
  return m ? [name.slice(0, m.index), m[0]] : [name, '']
}

/** "■■■□" 같은 표시 (화면·목록용) */
export function ratingText(r: number): string {
  return '■'.repeat(r) + '□'.repeat(MAX_RATING - r)
}
