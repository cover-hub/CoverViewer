// 팔로우 하나를 가리키는 글자 열쇠 ("series:77"). 화면과 main(IPC)이 함께 쓴다. 고친 한글 이름의 열쇠("actress:123")와 같은 모양이다.
import { FOLLOW_KINDS, type FollowKind } from './types'

/** 팔로우 하나 (종류와 번호) */
export interface FollowRef {
  kind: FollowKind
  id: number
}

/** 팔로우할 수 있는 종류인지. 종류는 main에서 SQL 조건을 고르므로 화면이 보낸 값은 이것으로 거른다 */
export function isFollowKind(v: unknown): v is FollowKind {
  return FOLLOW_KINDS.includes(v as FollowKind)
}

export function followKey(kind: FollowKind, id: number): string {
  return `${kind}:${id}`
}

/** 열쇠를 푼다. 모르는 종류이거나 번호가 양의 정수가 아니면 null */
export function parseFollowKey(v: unknown): FollowRef | null {
  if (typeof v !== 'string') return null
  const m = /^([a-z]+):(\d{1,15})$/.exec(v)
  const kind = m?.[1]
  if (!m || !isFollowKind(kind)) return null
  const id = Number(m[2])
  return Number.isSafeInteger(id) && id > 0 ? { kind, id } : null
}
