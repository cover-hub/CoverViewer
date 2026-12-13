// 보관함 › 내 목록 화면의 계산 (window.api를 읽지 않는 순수 모듈): 손으로 순서 바꾸기, 줄마다 보유·재생·메모, 지우기 확인 글.
import type { WorkList } from '@shared/workLists'
import type { PlayEntry } from '@shared/videoTypes'
import { playedText } from './compareView'
import type { Owned } from './videoFormat'

/** index의 품번을 delta칸 옮긴 새 순서 (끝을 넘으면 그대로 같은 배열) */
export function moveCode(codes: readonly string[], index: number, delta: number): readonly string[] {
  return moveCodeTo(codes, index, index + delta)
}

/** index의 품번을 to 자리로 옮긴 새 순서 (맨 위로·맨 아래로). 자리를 벗어나거나 그대로면 같은 배열 */
export function moveCodeTo(codes: readonly string[], index: number, to: number): readonly string[] {
  if (index < 0 || index >= codes.length || to < 0 || to >= codes.length || to === index) return codes
  const next = [...codes]
  const [code] = next.splice(index, 1)
  next.splice(to, 0, code)
  return next
}

export interface ListRowFacts {
  /** none: 내 영상에 없음 · offline: 있지만 드라이브가 빠짐 · online: 지금 재생할 수 있음 */
  own: 'none' | 'offline' | 'online'
  ownText: string
  playText: string
  /** 보관함 메모 (없으면 빈 글) */
  note: string
}

/** 줄 하나에 함께 보일 것: 보유(연결 여부·파일 수)·재생 기록·메모 */
export function listRowFacts(code: string, owned: ReadonlyMap<string, Owned>, played: ReadonlyMap<string, PlayEntry>, note: string | undefined): ListRowFacts {
  const o = owned.get(code)
  const own = !o ? 'none' : o.online ? 'online' : 'offline'
  const files = o && o.files.length > 1 ? ` · 파일 ${o.files.length}개` : ''
  return {
    own,
    ownText: own === 'none' ? '없음' : own === 'online' ? `보유${files}` : `보유 · 드라이브 빠짐${files}`,
    playText: playedText(played.get(code)) ?? '안 봄',
    note: (note ?? '').trim(),
  }
}

/** 목록마다 그 품번이 들었는지 (목록에 넣기 창의 체크) */
export function listsWithCode(lists: readonly WorkList[], code: string): Set<string> {
  return new Set(lists.filter((l) => l.codes.includes(code)).map((l) => l.id))
}

/** 목록 지우기 확인 글 */
export function removeListConfirm(list: Pick<WorkList, 'name' | 'codes'>): string {
  return [
    `목록 "${list.name}"을(를) 지울까요?`,
    list.codes.length ? `이 목록에 넣어 둔 ${list.codes.length.toLocaleString()}편의 순서도 함께 사라집니다.` : '빈 목록입니다.',
    '작품·내 영상 파일·즐겨찾기·메모와 다른 목록은 그대로입니다.',
  ].join('\n')
}

/** 이름 초안은 편집을 시작한 목록에만 적용한다. 선택이 바뀌면 표시·요청 모두 버린다. */
export function listNameDraft(draft: { id: string; name: string } | null, selectedId: string | undefined): { id: string; name: string } | null {
  return draft?.id === selectedId ? draft : null
}
