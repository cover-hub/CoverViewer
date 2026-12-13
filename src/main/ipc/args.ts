// 화면이 보낸 IPC 인수를 다시 확인하는 작은 도구 (처리기는 화면이 보낸 값을 믿지 않는다). electron을 쓰지 않는다.
import { fileURLToPath } from 'node:url'
import { isFollowKind, parseFollowKey, type FollowRef } from '@shared/followKey'
import { TERM_KINDS, type FollowKind, type Term, type TermKind } from '@shared/types'

/** 글자로 (없으면 빈 글자) */
export function str(v: unknown): string {
  return String(v ?? '')
}

/** 글자로. 없거나(null·undefined) 빈 글자면 null (= 지우기) */
export function strOrNull(v: unknown): string | null {
  return v === null || v === undefined || v === '' ? null : String(v)
}

/** 참·거짓으로 */
export function flag(v: unknown): boolean {
  return !!v
}

/** 정한 값 중 하나, 아니면 fallback */
export function oneOf<T extends string>(v: unknown, allowed: readonly T[], fallback: T): T {
  return allowed.includes(v as T) ? (v as T) : fallback
}

/** 글자 목록으로, max개까지 (배열이 아니면 빈 목록) */
export function strList(v: unknown, max: number): string[] {
  return (Array.isArray(v) ? v : []).map(String).slice(0, max)
}

/** 글자 목록으로, max개까지. 배열이 아니면 undefined (= 모두) */
export function optStrList(v: unknown, max: number): string[] | undefined {
  return Array.isArray(v) ? strList(v, max) : undefined
}

/** 검색 조건·작품 종류(TERM_KINDS) 중 하나인지. 종류는 SQL 표·열 이름에 들어가므로 화면이 보낸 값은 반드시 이것으로 거른다 */
export function isTermKind(v: unknown): v is TermKind {
  return TERM_KINDS.includes(v as TermKind)
}

/** 검색 조건에서 종류가 정해진 것이 아닌 조건을 뺀다 (배열이 아니면 빈 목록). 남기는 조건은 그대로 둔다 */
export function cleanTerms(v: unknown): Term[] {
  return (Array.isArray(v) ? v : []).filter((t) => isTermKind(t?.kind))
}

/** 숫자 목록으로. 배열이 아니면 undefined (= 모두) */
export function optNumList(v: unknown): number[] | undefined {
  return Array.isArray(v) ? v.map(Number) : undefined
}

/** 팔로우 열쇠("series:77") 목록으로, 풀리지 않는 열쇠는 뺀다. 배열이 아니면 undefined (= 모두) */
export function optFollowRefs(v: unknown, max = 2000): FollowRef[] | undefined {
  if (!Array.isArray(v)) return undefined
  return v
    .slice(0, max)
    .map(parseFollowKey)
    .filter((r): r is FollowRef => !!r)
}

/** 팔로우할 수 있는 종류. 아니면 예외 (종류가 SQL 조건을 고른다) */
export function followKindOf(v: unknown): FollowKind {
  if (!isFollowKind(v)) throw new Error('팔로우할 수 없는 종류입니다')
  return v
}

/** 주소의 출처(http://host:port). 주소가 아니거나 file:처럼 출처가 없으면 null */
function originOf(url: string): string | null {
  try {
    const origin = new URL(url).origin
    return origin === 'null' ? null : origin
  } catch {
    return null
  }
}

/** file: 주소를 (#해시를 떼고) 경로+검색어로. 공백·한글 경로의 인코딩이 달라도 같은 파일이면 같은 값이다 */
function fileKey(url: string, ignoreCase: boolean): string | null {
  try {
    const u = new URL(url)
    if (u.protocol !== 'file:') return null
    const p = fileURLToPath(u)
    return (ignoreCase ? p.toLowerCase() : p) + u.search
  } catch {
    return null
  }
}

/**
 * 앱 화면의 주소만 통과시키는 판별 함수. 창 이동(will-navigate)과 IPC 요청을 보낸 화면(senderFrame.url)에 같이 쓴다.
 * - 개발: 개발 서버(devUrl)와 출처가 같은 주소
 * - 배포: page(index.html의 file: 주소)와 #해시만 다른 주소 (화면 이동이 해시라서). 검색어(?…)가 다르면 다른 주소다.
 * 윈도우의 경로는 대소문자를 구별하지 않는다 (ignoreCase).
 */
export function appUrlMatcher(page: string, devUrl: string | undefined, ignoreCase = process.platform === 'win32'): (url: string) => boolean {
  if (devUrl) {
    const origin = originOf(devUrl)
    return (url) => origin !== null && originOf(url) === origin
  }
  const want = fileKey(page, ignoreCase)
  return (url) => want !== null && fileKey(url, ignoreCase) === want
}
