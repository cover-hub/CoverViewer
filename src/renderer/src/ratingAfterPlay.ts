// 재생 요청·창을 떠났다가 돌아온 순서가 엇갈려도, 성공한 단일 재생만 평점·휴지통 알림을 띄운다.
import { clampRating, splitExt, stripRating } from '@shared/rating'
import type { MoveEntry, RatingResult, TrashRequest, TrashResult, VideoFile, VideoRootInfo } from '@shared/videoTypes'
import { errMsg, formatBytes } from './util'
import { trashSummary, trashTorrentText } from './worksPick'

export interface RatingFeedback {
  ok: boolean
  error?: string
  notice?: string
}

/** 대기를 저장했으면 요청을 받아들인 것이다. 자막 일부 실패와 저장하지 못한 대기는 경고를 남겨 둔다. */
export function ratingFeedback(result: RatingResult): RatingFeedback {
  const feedback: RatingFeedback = result.failed.length
    ? { ok: false, error: `평점을 바꾸지 못했습니다: ${result.failed[0].reason}${result.failed.length > 1 ? ` 외 ${result.failed.length - 1}개` : ''}` }
    : { ok: true }
  if (result.queued) feedback.notice = `평점 변경 ${result.queued}개를 기다립니다. 재생·공유가 끝나 파일이 풀리면 자동으로 바꿉니다. 결과는 로그 탭에서 볼 수 있습니다.`
  return feedback
}

export interface AfterPlayPrompt {
  token: number
  file: VideoFile
  error?: string
}

interface Attempt extends AfterPlayPrompt {
  played: boolean
  left: boolean
  returned: boolean
}

export interface AfterPlayState {
  attempts: Attempt[]
  prompt: AfterPlayPrompt | null
  latestShown: number
}

export const EMPTY_AFTER_PLAY: AfterPlayState = { attempts: [], prompt: null, latestShown: 0 }

export type AfterPlayAction =
  | { type: 'begin'; token: number; file: VideoFile; enabled: boolean }
  | { type: 'played' | 'failed'; token: number }
  | { type: 'blur' | 'focus' | 'disable' | 'playlist' }
  | { type: 'dismiss'; token: number }
  | { type: 'rated' | 'trashed'; token: number; result: RatingFeedback }
  | { type: 'moved'; token: number; entry: MoveEntry }

function showReturned(state: AfterPlayState): AfterPlayState {
  const ready = state.attempts.filter((a) => a.played && a.returned && a.token > state.latestShown)
  const latest = ready.at(-1)
  if (!latest) return state
  return {
    attempts: state.attempts.filter((a) => a.token > latest.token),
    prompt: { token: latest.token, file: latest.file },
    latestShown: latest.token,
  }
}

export function afterPlay(state: AfterPlayState, action: AfterPlayAction): AfterPlayState {
  switch (action.type) {
    case 'begin':
      if (!action.enabled || action.file.dvd) return state
      return { ...state, attempts: [...state.attempts, { token: action.token, file: action.file, played: false, left: false, returned: false }] }
    case 'played':
      return showReturned({ ...state, attempts: state.attempts.map((a) => (a.token === action.token ? { ...a, played: true } : a)) })
    case 'failed':
      return { ...state, attempts: state.attempts.filter((a) => a.token !== action.token) }
    case 'blur':
      return { ...state, attempts: state.attempts.map((a) => ({ ...a, left: true })) }
    case 'focus':
      return showReturned({ ...state, attempts: state.attempts.map((a) => (a.left ? { ...a, returned: true } : a)) })
    case 'disable':
      return EMPTY_AFTER_PLAY
    case 'playlist':
      // 재생목록에서는 실제 본 작품을 모르므로 앞선 단일 재생의 돌아옴도 기다리지 않는다.
      return { ...state, attempts: [] }
    case 'dismiss':
      return state.prompt?.token === action.token ? { ...state, prompt: null } : state
    case 'moved':
      return state.prompt?.token === action.token ? { ...state, prompt: { token: action.token, file: movedFile(state.prompt.file, action.entry) } } : state
    case 'rated':
    case 'trashed':
      if (state.prompt?.token !== action.token) return state
      if (action.result.ok) return { ...state, prompt: null }
      return action.result.error ? { ...state, prompt: { ...state.prompt, error: action.result.error } } : state
  }
}

/** 알림에서 옮긴(되돌렸으면 원래 자리의) 파일. 크기·수정 시각은 옮긴 기록의 것이라 afterPlayFile이 새 목록에서 다시 찾는다 */
function movedFile(file: VideoFile, e: MoveEntry): VideoFile {
  const [root, rel] = e.undone ? e.from : e.to
  const at = Math.max(rel.lastIndexOf('\\'), rel.lastIndexOf('/'))
  return { ...file, root, rel, dir: rel.slice(0, Math.max(0, at)), name: rel.slice(at + 1), size: e.size, mtime: e.mtime }
}

function plainRel(f: VideoFile): string {
  const at = Math.max(f.rel.lastIndexOf('\\'), f.rel.lastIndexOf('/')) + 1
  const [base, ext] = splitExt(f.rel.slice(at))
  return (f.rel.slice(0, at).replaceAll('/', '\\') + stripRating(base) + ext).toLowerCase()
}

/** 평점을 바꾸면 파일 번호도 바뀐다. 같은 폴더·이름(ㅁ 제외)·크기·수정 시각인 파일 하나만 다시 찾는다. */
export function afterPlayFile(before: VideoFile, files: readonly VideoFile[]): VideoFile | null {
  const matches = files.filter((f) => f.root === before.root && !f.dvd && plainRel(f) === plainRel(before) && f.size === before.size && f.mtime === before.mtime)
  return matches.length === 1 ? matches[0] : null
}

export function afterPlayRequest(before: VideoFile, files: readonly VideoFile[], rating: number): { files: VideoFile[]; rating: number } | null {
  const file = afterPlayFile(before, files)
  return file ? { files: [file], rating: clampRating(rating) } : null
}

/** 방금 본 단일 파일과 같은 이름 자막을 휴지통으로 보내기 전에 묻는 글 (영구 삭제 없음). */
export function afterPlayTrashText(file: VideoFile, roots: Map<string, VideoRootInfo>, qbitConfirm = true): string {
  const rootLabel = roots.get(file.root)?.label ?? '?'
  const place = file.dir ? `${rootLabel} (${file.dir})` : rootLabel
  const lines = [
    `"${file.name}" (${formatBytes(file.size)})을(를) 윈도우 휴지통으로 보낼까요?`,
    `영상 폴더: ${place}`,
    '',
    file.subs > 0
      ? `· 같은 이름 자막 ${file.subs.toLocaleString()}개도 함께 보냅니다. 영구 삭제는 하지 않습니다: 되살리려면 윈도우 휴지통에서 복원하세요 (원래 경로는 data\\logs\\videos.log에 남습니다).`
      : '· 같은 이름 자막이 있으면 함께 보냅니다. 영구 삭제는 하지 않습니다: 되살리려면 윈도우 휴지통에서 복원하세요 (원래 경로는 data\\logs\\videos.log에 남습니다).',
    '· 재생·공유 중인 파일은 기다렸다 파일이 풀리면 자동으로 휴지통으로 보냅니다 (앱을 다시 켜도 이어 기다립니다). 기다리는 동안 내 영상 위쪽의 휴지통 예약에서 취소할 수 있고, 앱에서 다시 재생하거나 평점을 주면 취소됩니다.',
    '· 휴지통에 넣지 못하는 파일(휴지통보다 큰 파일, 휴지통이 없는 드라이브)은 지우지 않고 그대로 둡니다.',
  ]
  if (file.torrent && qbitConfirm) lines.push('· qBittorrent 저장 폴더의 파일이라 다음에 한 번 더 묻습니다.')
  return lines.join('\n')
}

/** 휴지통 결과를 알림 닫기/재시도 표시용 피드백으로 바꾼다. 대기를 저장했으면 요청을 받아들인 것이다. */
export function afterPlayTrashFeedback(result: TrashResult): RatingFeedback {
  // 기다리게 된 것은 화면 알림(trashSummary)과 내 영상의 휴지통 예약 목록이 알린다
  return result.failed.length
    ? { ok: false, error: `휴지통으로 보내지 못했습니다: ${result.failed[0].reason}` }
    : result.trashed || result.queued
      ? { ok: true }
      : { ok: false, error: '휴지통으로 보낸 파일이 없습니다' }
}

/**
 * 방금 본 단일 파일과 같은 이름 자막을 윈도우 휴지통으로 보내는 확인·실행 흐름.
 * 확인 전에 현재 목록에서 같은 파일 하나를 다시 찾고, qBittorrent 설정이 켜져 있으면 한 번 더 묻는다.
 */
export async function runAfterPlayTrash(
  before: VideoFile,
  files: readonly VideoFile[],
  roots: Map<string, VideoRootInfo>,
  isOnline: (f: VideoFile) => boolean,
  deps: {
    qbitConfirm?: boolean
    confirm(text: string, file: VideoFile): Promise<boolean>
    trash(req: TrashRequest): Promise<TrashResult>
    toast(text: string): void
  },
): Promise<RatingFeedback> {
  const file = afterPlayFile(before, files)
  if (!file) {
    return { ok: false, error: '재생한 파일을 지금 목록에서 찾을 수 없습니다. 영상 폴더를 다시 연결하거나 훑은 뒤 다시 눌러 주세요.' }
  }
  if (file.dvd) {
    return { ok: false, error: 'DVD 폴더는 휴지통으로 보내지 않습니다 (탐색기에서 폴더째 지우세요)' }
  }
  if (!isOnline(file)) {
    return { ok: false, error: '영상이 있는 드라이브가 연결돼 있지 않습니다' }
  }
  const qbitConfirm = deps.qbitConfirm !== false
  if ((await deps.confirm(afterPlayTrashText(file, roots, qbitConfirm), file)) !== true) return { ok: false }
  const torrentOk = !!file.torrent && qbitConfirm
  if (torrentOk && (await deps.confirm(trashTorrentText(1), file)) !== true) return { ok: false }
  // 설정을 끈 때는 torrentOk를 false로 보낸다. main도 자기 설정을 읽어 추가 확인 생략을 판단한다.
  const req: TrashRequest = { ids: [file.id], torrentOk, queue: true }
  try {
    const res = await deps.trash(req)
    deps.toast(trashSummary(res))
    return afterPlayTrashFeedback(res)
  } catch (e) {
    const error = `휴지통으로 보내지 못했습니다: ${errMsg(e)}`
    deps.toast(error)
    return { ok: false, error }
  }
}
