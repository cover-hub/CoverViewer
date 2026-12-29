// 내 영상 표시 도우미: 해상도 이름·화질 고르기·이어서 재생 목록·평점·길이·위치·이름 바꾸기와 자막 만들기 알림 글.
// 화면 상태(window.api)와 상관없는 순수 함수라 단위 테스트가 직접 부른다. 부르는 쪽은 지금처럼 '../videos'에서 가져온다 (videos.tsx가 다시 내보낸다).
import { fileRating } from '@shared/rating'
import { isNonDmmCode } from '@shared/videoNames'
import { dirOf } from '@shared/videoPaths'
import type { PlayLabelPart, WorkSummary } from '@shared/types'
import type { PlayEntry, RenameResult, VideoFile, VideoRootInfo } from '@shared/videoTypes'
import { MAX_SUBTITLE_SEND, type SubtitleSendResult } from '@shared/videoTypes'
import { relativeTime } from './util'

export interface Owned {
  files: VideoFile[]
  /** 하나라도 지금 재생할 수 있음 */
  online: boolean
}

/** 해상도 이름: 긴 변·짧은 변으로 정한다 (세로 영상도 같은 이름) */
export function resLabel(w?: number | null, h?: number | null): string | null {
  if (!w || !h) return null
  const long = Math.max(w, h)
  const short = Math.min(w, h)
  if (long >= 3800 || short >= 2100) return '4K'
  if (long >= 2500 || short >= 1400) return '1440p'
  if (long >= 1900 || short >= 1000) return '1080p'
  if (long >= 1260 || short >= 700) return '720p'
  if (short >= 470) return '480p'
  return 'SD'
}

/** 해상도 순서 (통계·정렬) */
export const RES_ORDER = ['4K', '1440p', '1080p', '720p', '480p', 'SD'] as const

/** 여러 파일 중 화질이 가장 좋은 것 (화소 수 → 자막 → 크기 → 최근) */
export function bestFile(files: VideoFile[]): VideoFile | null {
  let best: VideoFile | null = null
  const score = (f: VideoFile) => [(f.width ?? 0) * (f.height ?? 0), f.subs ? 1 : 0, f.size, f.mtime]
  for (const f of files) {
    if (!best) {
      best = f
      continue
    }
    const a = score(f)
    const b = score(best)
    for (let i = 0; i < a.length; i++) {
      if (a[i] === b[i]) continue
      if (a[i] > b[i]) best = f
      break
    }
  }
  return best
}

/** 같은 부의 사본은 하나만 남기고 분할 순서대로 고른다. */
function bestParts(files: VideoFile[]): VideoFile[] {
  const byPart = new Map<number, VideoFile[]>()
  for (const f of files) byPart.set(f.part ?? 0, [...(byPart.get(f.part ?? 0) ?? []), f])
  return [...byPart.keys()].sort((a, b) => a - b).map((part) => bestFile(byPart.get(part)!)!)
}

/** 이어서 재생할 파일: 작품마다 분할 순서대로, 같은 분할이 여럿이면 화질이 가장 좋은 것 (연결된 드라이브의 것만, keep이 있으면 그것만) */
export function playlistIds(codes: string[], owned: Map<string, Owned>, isOnline: (f: VideoFile) => boolean, keep?: (f: VideoFile) => boolean): string[] {
  return codes.flatMap((code) => bestParts((owned.get(code)?.files ?? []).filter((f) => isOnline(f) && (!keep || keep(f)))).map((f) => f.id))
}

/** 목록의 "이어서 재생" 단추: 보낼 파일, 재생할 수 있는 작품 수, 단추 글·설명 (0편이면 끄고 까닭을 보인다) */
export interface PlayAllInfo {
  ids: string[]
  /** 연결된 드라이브에 파일이 있는 작품 수 */
  playable: number
  disabled: boolean
  label: string
  title: string
}

/**
 * 이어서 재생할 목록의 안내. rootLabel은 영상 폴더 이름 (빠진 드라이브 이름을 보이려고).
 * 보낼 파일은 playlistIds와 같다 (연결된 드라이브의 파일만, 같은 작품이 여럿이면 화질이 가장 좋은 것).
 */
export function playAllInfo(codes: string[], owned: Map<string, Owned>, isOnline: (f: VideoFile) => boolean, rootLabel: (rootId: string) => string): PlayAllInfo {
  const ids = playlistIds(codes, owned, isOnline)
  let playable = 0
  const offlineRoots = new Set<string>()
  for (const code of codes) {
    const files = owned.get(code)?.files ?? []
    if (files.some(isOnline)) playable++
    else for (const f of files) offlineRoots.add(f.root)
  }
  const missing = codes.length - playable
  const where = offlineRoots.size ? ` (연결 안 됨: ${[...offlineRoots].map(rootLabel).join(', ')})` : ''
  const how = '이 목록 순서대로 재생목록을 만들어 기본 플레이어로 엽니다 (연결된 드라이브의 파일만, 같은 작품이 여럿이면 화질이 가장 좋은 것)'
  if (!codes.length) return { ids, playable, disabled: true, label: '이어서 재생', title: '목록에 작품이 없습니다' }
  if (!ids.length)
    return {
      ids,
      playable,
      disabled: true,
      label: '이어서 재생 (0편)',
      title: `재생할 수 있는 작품이 없습니다: 이 목록 ${codes.length.toLocaleString()}편의 파일이 모두 빠진 드라이브에 있습니다${where}`,
    }
  return {
    ids,
    playable,
    disabled: false,
    label: `이어서 재생 (${playable.toLocaleString()}편)`,
    title: missing ? `${how}\n드라이브가 빠진 ${missing.toLocaleString()}편은 뺍니다${where}` : how,
  }
}

/** 작품 재생 버튼: 완본이 있으면 완본, 분할뿐이면 부마다 연결된 최선의 사본을 고른다. */
export function workPlayback(owned: Owned | undefined, isOnline: (f: VideoFile) => boolean): VideoFile[] {
  const files = owned?.files.filter(isOnline) ?? []
  const whole = bestFile(files.filter((f) => !f.part))
  if (whole) return [whole]
  return bestParts(files)
}

/** 표시와 실행이 같은 파일 목록을 쓴다. 재생목록의 화질이 다르면 각 파일의 화질을 안내한다. short: 카드 ▶ 옆의 짧은 글. 설정 playLabel에서 고른 것(parts)만 쓰고, 모르는 화질은 뺀다. 나머지는 title에 있다 */
export function playbackInfo(
  files: readonly VideoFile[],
  direct = false,
  parts: readonly PlayLabelPart[] = ['quality'],
): { action: string; quality: string; text: string; short: string; title: string } {
  if (!files.length) return { action: '재생 불가', quality: '', text: '연결 안 됨', short: '연결 안 됨', title: '재생할 파일이 있는 드라이브가 연결돼 있지 않습니다' }
  const first = files[0]
  const action = direct ? '그 파일 재생' : files.length > 1 ? `${first.part}부부터 이어 재생` : first.part ? `${first.part}부 재생` : '재생'
  const qualities = [...new Set(files.map((f) => resLabel(f.width, f.height) ?? '화질 모름'))]
  const quality = qualities.join(' / ')
  const name = first.name + (files.length > 1 ? ` 외 ${files.length - 1}개` : '')
  const lines = [action, ...files.map((f) => `${resLabel(f.width, f.height) ?? '화질 모름'} · ${f.rel}`)]
  if (files.length > 1) {
    const missing: number[] = []
    // 부 번호는 파일 이름에서 온 값이라 아주 큰 번호까지 줄을 만들지 않는다.
    const last = Math.min(100, files.at(-1)!.part ?? 0)
    const parts = new Set(files.map((f) => f.part))
    for (let i = 1; i < last; i++) if (!parts.has(i)) missing.push(i)
    if (missing.length) lines.push(`재생 목록에 없는 부: ${missing.join(', ')}부`)
    lines.push('재생목록은 실제 본 파일을 몰라 작품 재생 횟수·재생 뒤 평점에 넣지 않습니다')
  }
  const known = files.some((f) => resLabel(f.width, f.height))
  const short =
    [action !== '재생' || parts.includes('action') ? action : null, known && parts.includes('quality') ? quality : null, parts.includes('name') ? name : null]
      .filter(Boolean)
      .join(' · ') || action
  return { action, quality, short, text: `${action} · ${quality} · ${name}`, title: lines.join('\n') }
}

/**
 * 작품 파일의 길이(초): 재생 버튼이 고르는 것과 같은 파일(완본 하나 또는 부마다 최선의 사본)의 길이를 더한다.
 * 고른 파일 중 하나라도 길이를 아직 모르면 null (짐작하지 않는다). isOnline을 주면 연결된 파일만, 안 주면 모든 파일에서 고른다.
 */
export function workLength(owned: Owned | undefined, isOnline: (f: VideoFile) => boolean = () => true): number | null {
  const files = workPlayback(owned, isOnline)
  if (!files.length || files.some((f) => !f.duration || !Number.isFinite(f.duration))) return null
  return files.reduce((a, f) => a + f.duration!, 0)
}

/** 작품의 내 평점: 파일마다 이름의 ㅁ 개수 중 가장 높은 것 (0 = 없음) */
export function workRating(o: Owned | undefined): number {
  return o ? Math.max(0, ...o.files.map(fileRating)) : 0
}

/** 작품 데이터에 없는(또는 아직 요약을 받지 않은) 품번의 빈 요약: 카드·뷰어가 품번만으로 표지를 찾는다 */
export function emptySummary(code: string): WorkSummary {
  return { id: null, code, cid: null, titleJa: null, titleEn: null, titleKo: null, date: null, actresses: [] }
}

/** 표지 카드로 보일 작품: 작품 데이터에 있거나, DMM 계열이라 표지를 찾을 수 있는 품번 */
export function isCardWork(code: string, o: Owned): boolean {
  return o.files.some((f) => f.kind === 'catalog') || !isNonDmmCode(code)
}

/** "새로 들어옴" 표시는 하루, 작품 탭의 "새로 들어온 것"은 일주일 */
export const NEW_BADGE_MS = 24 * 3600_000
export const NEW_FILTER_MS = 7 * 24 * 3600_000

/** 이 시간 안에 처음 본 파일 (0은 기록 전부터 있던 파일) */
export function isFresh(f: VideoFile, ms: number, now = Date.now()): boolean {
  return !!f.firstSeen && now - f.firstSeen < ms
}

/** "마지막 재생 3일 전 · 2번". at 0은 날짜를 모르는 재생뿐인 것 (PotPlayer 목록을 처음 읽을 때 이미 있던 것): "재생함 (날짜 모름)" */
export function playedLabel(p: PlayEntry): string {
  const count = p.count > 1 ? ` · ${p.count}번` : ''
  return p.at ? `마지막 재생 ${relativeTime(p.at)}${count}` : `재생함 (날짜 모름)${count}`
}

/** 휴지통으로 보내고 지금 없는 작품의 카드 표시: 재생한 적이 있으면 "보고 버림", 없으면 "버림" */
export function trashedBadge(at: number, play: PlayEntry | undefined): { text: string; title: string } {
  return { text: play ? '보고 버림' : '버림', title: `휴지통으로 보냄 ${relativeTime(at)}${play ? ` · ${playedLabel(play)}` : ' · 재생 기록 없음'}` }
}

/** 초 → 1:02:03 */
export function formatDuration(sec: number | null | undefined): string {
  if (!sec || !Number.isFinite(sec)) return ''
  const s = Math.round(sec)
  const h = Math.floor(s / 3600)
  const m = Math.floor((s % 3600) / 60)
  const r = s % 60
  return h ? `${h}:${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}` : `${m}:${String(r).padStart(2, '0')}`
}

/** 영상 폴더 안의 폴더 이름: "My Book (E:) › 배우 › 폴더" (dir은 \ 구분, 목록에 없는 영상 폴더는 ?) */
export function placeLabel(roots: Map<string, VideoRootInfo>, rootId: string, dir: string): string {
  return [roots.get(rootId)?.label ?? '?', ...dir.split('\\').filter(Boolean)].join(' › ')
}

/** 파일 위치: "My Book (E:) › 배우 › 폴더" */
export function placeOf(f: VideoFile, roots: Map<string, VideoRootInfo>): string {
  return placeLabel(roots, f.root, dirOf(f))
}

export const TORRENT_WARNING =
  'qBittorrent 저장 폴더에 있는 파일이 있습니다. 공유 중인 파일은 이름을 바꾸면 공유가 끊깁니다.\n그 파일들도 이름을 바꿀까요? (취소하면 이번 작업 전체를 중단합니다)'

export const TORRENT_RATING_WARNING =
  'qBittorrent 저장 폴더에 있는 파일입니다. 평점을 바꾸면 파일 이름이 바뀌어 공유(시드)가 끊길 수 있습니다.\n그래도 바꿀까요? (취소하면 이번 작업 전체를 중단합니다)'

export function renameSummary(r: RenameResult): string {
  const parts = [`연결 ${r.linked}개`]
  if (r.renamed) parts.push(`이름 고침 ${r.renamed}개`)
  if (r.kept) parts.push(`이름 그대로 ${r.kept}개`)
  if (r.failed.length) parts.push(`실패 ${r.failed.length}개: ${r.failed[0].reason}`)
  return parts.join(' · ')
}

// ---------- 자막 만들기 ----------

/** 자막 만들기로 보낼 수 있는 파일: 같은 이름 자막이 없고 DVD가 아님 */
export const needsSubtitle = (f: VideoFile): boolean => !f.dvd && !f.subs

/** 여러 파일을 보내기 전에 묻는 글 */
export function subtitleConfirmText(count: number): string {
  const lines = [`자막 없는 영상 ${count.toLocaleString()}개를 AutoSubtitle 대기열로 보낼까요?`]
  if (count > MAX_SUBTITLE_SEND) lines.push(`한 번에 ${MAX_SUBTITLE_SEND}개까지라 지금 목록 순서대로 앞의 ${MAX_SUBTITLE_SEND}개만 보냅니다.`)
  lines.push(
    '',
    '· AutoSubtitle 창이 없으면 켭니다. 쉬고 있으면 바로 작업을 시작하고, 이미 작업 중이면 이어서 합니다. 자막은 AutoSubtitle의 지금 설정(번역 엔진 등)으로 만듭니다.',
    '· 자막을 만드는 동안 CoverViewer의 제목 번역은 쉽니다 (그래픽 메모리가 겹치지 않게). 끝나면 이어서 합니다.',
  )
  return lines.join('\n')
}

/** 자막 만들기 결과 알림 */
export function subtitleSummary(r: SubtitleSendResult): string {
  const s = r.skipped
  const skips = [
    s.hasSubs && `자막 있음 ${s.hasSubs}`,
    s.dvd && `DVD ${s.dvd}`,
    s.offline && `드라이브 빠짐 ${s.offline}`,
    s.missing && `파일 없음 ${s.missing}`,
    s.unsupported && `AutoSubtitle이 받지 않는 형식 ${s.unsupported}`,
    s.overLimit && `한 번에 ${MAX_SUBTITLE_SEND}개 넘음 ${s.overLimit}`,
  ].filter(Boolean)
  const tail = skips.length ? ` (뺀 것: ${skips.join(' · ')})` : ''
  if (r.status === 'none') return `보낼 파일이 없습니다${tail}`
  const head = r.status === 'queued' ? `AutoSubtitle 대기열에 ${r.sent}개를 넣었습니다` : `AutoSubtitle을 켜고 ${r.sent}개를 넣었습니다`
  return `${head}. 쉬고 있었으면 바로 시작하고, 작업 중이면 이어서 합니다${tail}${r.historyWarning ? ` · ${r.historyWarning}` : ''}`
}
