// 재생 요청·창을 떠났다가 돌아온 순서가 엇갈려도, 성공한 단일 재생만 평점을 묻는다.
import { clampRating, splitExt, stripRating } from '@shared/rating'
import type { RatingResult, VideoFile } from '@shared/videoTypes'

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
  | { type: 'rated'; token: number; result: RatingFeedback }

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
    case 'rated':
      if (state.prompt?.token !== action.token) return state
      if (action.result.ok) return { ...state, prompt: null }
      return action.result.error ? { ...state, prompt: { ...state.prompt, error: action.result.error } } : state
  }
}

function plainRel(f: VideoFile): string {
  const at = Math.max(f.rel.lastIndexOf('\\'), f.rel.lastIndexOf('/')) + 1
  const [base, ext] = splitExt(f.rel.slice(at))
  return (f.rel.slice(0, at).replaceAll('/', '\\') + stripRating(base) + ext).toLowerCase()
}

/** 평점을 바꾸면 파일 번호도 바뀐다. 같은 폴더·이름(ㅁ 제외)·크기·수정 시각인 파일 하나만 다시 찾는다. */
export function afterPlayFile(before: VideoFile, files: VideoFile[]): VideoFile | null {
  const matches = files.filter((f) => f.root === before.root && !f.dvd && plainRel(f) === plainRel(before) && f.size === before.size && f.mtime === before.mtime)
  return matches.length === 1 ? matches[0] : null
}

export function afterPlayRequest(before: VideoFile, files: VideoFile[], rating: number): { files: VideoFile[]; rating: number } | null {
  const file = afterPlayFile(before, files)
  return file ? { files: [file], rating: clampRating(rating) } : null
}
