// 중복 정리 계획: 고른 것(남길 파일·둘 자리·남는 이름·평점·자막)으로 무엇을 옮기고 무엇을 휴지통으로 보낼지 글로 만든다.
// 묶음 카드(DupGroupCard)에 보이는 글과 "정리"를 누른 뒤 확인 창의 글이 모두 여기서 나온다. 화면과 상관없는 순수 함수.
import { splitExt } from '@shared/rating'
import { dirOf } from '@shared/videoPaths'
import type { DedupeEntry, DedupeRequest, DedupeResult, PendingDedupe, VideoFile, VideoRootInfo } from '@shared/videoTypes'
import { adoptDefault, finalName, lengthGap, lengthsDiffer, maxRating, needsPick, pickKeep, pickPlace, type DupGroup } from './dups'
import { SEP } from './moveHelpers'
import { formatBytes } from './util'
import { formatDuration, placeOf } from './videoFormat'

const dedupePathsText = (p: PendingDedupe) =>
  `원래 자리: ${typeof p.keep === 'string' ? p.keep : '알 수 없음'}\n임시 파일: ${typeof p.staged === 'string' ? p.staged : '알 수 없음'}${typeof p.target === 'string' ? `\n최종 자리: ${p.target}` : ''}`

/** 해결하지 못한 기록의 재시도와 수동 해제 절차. 파일 작업은 요청하지 않는다. */
export function dedupeRecoveryText(p: PendingDedupe): string {
  return `끝나지 않은 중복 정리 기록이 있습니다. 새 정리와 관련 영상 폴더 빼기를 막았습니다.\n${dedupePathsText(p)}\n파일과 드라이브를 확인한 뒤 앱을 다시 켜면 복구를 다시 시도합니다. 해결되지 않으면 아래 "기록만 버리기"로 파일 위치를 보관하고 차단을 해제할 수 있습니다. 임시 파일은 지우지 마세요.`
}

export function dedupeDiscardConfirmText(p: PendingDedupe): string {
  return `이 중복 정리의 진행 기록만 버릴까요?\n\n${dedupePathsText(p)}\n\n영상·자막은 삭제하거나 이름을 바꾸지 않습니다. 남은 임시 파일은 지금 위치와 이름으로 그대로 둡니다. 하나뿐인 영상일 수 있으니 임시 파일을 지우지 말고 직접 확인하세요.\n\n자동 복구 대상에서 빼고 새 정리·관련 폴더 빼기의 차단을 해제합니다. 기록 원문과 파일 위치는 "보관한 중복 정리 기록"에 남깁니다.`
}

export interface DupChoice {
  /** 남길 파일 (판이 다르면 처음에는 null) */
  keep: string | null
  place: string
  name: 'keep' | 'place'
  rating: number
  adopt: boolean
}

/** 정리 계획: 화면에 보이고 확인 창에도 같은 글을 쓴다 */
export interface DupPlan {
  keep: VideoFile
  place: VideoFile
  finalName: string
  lines: string[]
  /** 토렌트 폴더 파일을 옮기거나 지우거나 이름을 바꿈 */
  torrent: boolean
  /** 남길 파일을 다른 드라이브로 복사하고 끝까지 비교한다 (시간이 걸린다. 확인 글만 정하고 main은 EXDEV로 다시 본다) */
  copies: boolean
  /** 남길 파일이 다른 폴더로 간다 (같은 폴더면 이름만 바꾸거나 그대로) */
  moves: boolean
  /** 자리 파일의 자막을 새 이름으로 데려온다 */
  adopts: boolean
}

/**
 * 묶음의 선택: 사용자가 고른 것(picked) 위에 dups.ts의 기본값을 채운다. 카드(DupGroupCard)와 한꺼번에 정리가 같은 값을 쓴다.
 * 판이나 길이가 크게 다르거나 미리 고르지 않는 묶음(needsPick)은 남길 파일을 고르기 전까지 keep이 null이다.
 */
export function dupChoice(g: DupGroup, picked: Partial<DupChoice>, inActressFolder: (f: VideoFile) => boolean): DupChoice {
  // 고른 파일이 묶음에 없으면(평점을 바꿔 파일 번호가 바뀜 등) 고르지 않은 것으로 본다
  const inGroup = (id: string | null | undefined) => !!id && g.files.some((f) => f.id === id)
  const keepDefault = needsPick(g) ? null : pickKeep(g.files, inActressFolder)
  const keepId = picked.keep !== undefined && (picked.keep === null || inGroup(picked.keep)) ? picked.keep : (keepDefault?.id ?? null)
  const keepFile = g.files.find((f) => f.id === keepId) ?? null
  const placeDefault = keepFile ? pickPlace(g.files, keepFile, inActressFolder) : g.files[0]
  const place = picked.place && inGroup(picked.place) ? picked.place : placeDefault.id
  return {
    keep: keepId,
    place,
    name: picked.name ?? 'place',
    rating: picked.rating ?? maxRating(g.files),
    adopt: picked.adopt ?? (keepFile ? adoptDefault(keepFile, g.files.find((f) => f.id === place) ?? keepFile) : false),
  }
}

/** 영상 폴더의 드라이브: 일련번호(0은 없는 것)와 지금 경로의 드라이브 문자·\\서버\공유 (대소문자 무시) */
const driveOf = (f: VideoFile, roots: Map<string, VideoRootInfo>) => {
  const r = roots.get(f.root)
  const p = (r?.current ?? '').toUpperCase()
  return { volume: r?.volume || null, letter: p.startsWith('\\\\') ? p.split('\\').slice(0, 4).join('\\') : p.slice(0, 2) }
}

/**
 * 같은 드라이브인지 (확인 글만 정한다): 둘 다 일련번호가 있으면 일련번호로 (드라이브 문자가 바뀌어도 같은 하드, 폴더에 붙인 다른 하드는 다름),
 * 한쪽이라도 없으면 지금 경로의 드라이브 문자로. main은 이 판단을 받지 않는다: 언제나 이름 바꾸기를 해 보고
 * 다른 드라이브(EXDEV)면 복사한 뒤 끝까지 비교한다 (fileOps.moveOrCopy). 그래서 여기서 같은 드라이브로 잘못 봐도 복사·비교는 빠지지 않는다
 */
const sameDrive = (a: VideoFile, b: VideoFile, roots: Map<string, VideoRootInfo>) => {
  const x = driveOf(a, roots)
  const y = driveOf(b, roots)
  return x.volume && y.volume ? x.volume === y.volume : x.letter === y.letter
}

/** Windows 경로(드라이브 문자, \\서버)인지: 그러면 폴더 이름의 대소문자를 가리지 않는다 */
const winPath = (p: string) => /^[a-z]:([\\/]|$)/i.test(p) || p.startsWith('\\\\')

/**
 * 같은 폴더인지: 같은 영상 폴더의 같은 안쪽 경로. Windows 경로면 대소문자를 무시한다 (main은 남길 파일이 이미 그 자리인지를
 * fileOps.sameFile로 소문자로 견준다: D:\A와 d:\a는 같은 폴더라 옮기지 않고 이름만 바꾼다). 경로는 지금 경로, 연결 안 됐으면 처음 등록한 경로로 본다.
 * 영상 폴더끼리는 겹칠 수 없으므로 (등록할 때 막는다) 다른 영상 폴더는 다른 폴더다
 */
const sameDir = (a: VideoFile, b: VideoFile, roots: Map<string, VideoRootInfo>) => {
  if (a.root !== b.root) return false
  const r = roots.get(a.root)
  const x = dirOf(a)
  const y = dirOf(b)
  return winPath(r?.current ?? r?.path ?? '') ? x.toLowerCase() === y.toLowerCase() : x === y
}

/**
 * 두 영상이 자막을 나눠 쓰는지: 같은 폴더에 확장자만 다른 같은 이름(대소문자 무시)이면 딸린 자막이 똑같다
 * (ssis-001.mp4·SSIS-001.mkv가 ssis-001.srt를 함께 씀. main의 ownSubtitles가 이름 앞부분으로 찾는다).
 * main은 남길 파일의 자막(과 데려올 자막)을 휴지통 목록에서 빼므로, 이런 사본의 자막은 휴지통으로 가지 않는다
 */
const sharesSubs = (a: VideoFile, b: VideoFile, roots: Map<string, VideoRootInfo>) =>
  sameDir(a, b, roots) && splitExt(a.name)[0].toLowerCase() === splitExt(b.name)[0].toLowerCase()

export function makePlan(g: DupGroup, c: DupChoice, roots: Map<string, VideoRootInfo>): DupPlan | null {
  const keep = g.files.find((f) => f.id === c.keep)
  const place = g.files.find((f) => f.id === c.place) ?? keep
  if (!keep || !place) return null
  const name = finalName(keep, place, keep === place ? 'keep' : c.name, c.rating)
  const others = g.files.filter((f) => f !== keep)
  const lines: string[] = []
  const renamed = name !== keep.name
  // 남길 파일이 다른 폴더로 간다 (같은 폴더면 이름만 바꾸거나 그대로)
  const moves = keep !== place && !sameDir(keep, place, roots)
  if (!moves) lines.push(renamed ? `남길 파일은 그 폴더에서 이름만 "${name}"(으)로 바꿉니다` : '남길 파일은 그대로 둡니다')
  else if (sameDrive(keep, place, roots)) lines.push(`남길 파일을 ${placeOf(place, roots)}(으)로 옮겨 "${name}"(으)로 둡니다`)
  else
    lines.push(
      `다른 드라이브라 ${placeOf(place, roots)}에 복사하고 끝까지 비교한 뒤 "${name}"(으)로 둡니다. 원본은 휴지통으로 보냅니다 (${formatBytes(keep.size)}, 몇 분 걸릴 수 있습니다)`,
    )
  const adopt = c.adopt && keep !== place && !keep.subs && place.subs > 0
  if (keep.subs) lines.push(`남길 파일의 자막 ${keep.subs}개가 함께 갑니다`)
  else if (adopt) lines.push(`자리 파일의 자막 ${place.subs}개를 새 이름으로 데려옵니다`)
  lines.push(
    `휴지통으로 (되살릴 수 있음): ${others
      .map((f) => {
        // 남길 파일의 자막(함께 감)과 데려올 자막은 휴지통으로 가지 않는다 (같은 이름을 쓰는 사본의 것도 같은 파일이다)
        const subs = (adopt && (f === place || sharesSubs(f, place, roots))) || (keep.subs && sharesSubs(f, keep, roots)) ? 0 : f.subs
        return `${f.name} (${formatBytes(f.size)}${subs ? `, 자막 ${subs}개` : ''})`
      })
      .join(', ')}`,
  )
  // qBittorrent 시드가 끊기는 일: 토렌트 폴더 파일이 휴지통으로 가거나, 토렌트 폴더의 남길 파일을 옮기거나 이름을 바꿈
  // (이름도 자리도 그대로면 손대지 않는다. 같은 폴더의 자리 파일은 휴지통으로 가므로 그 파일의 표시로 본다)
  const torrent = others.some((f) => f.torrent) || (!!keep.torrent && (moves || renamed))
  return { keep, place, finalName: name, lines, torrent, copies: moves && !sameDrive(keep, place, roots), moves, adopts: adopt }
}

/** main에 보낼 정리 요청 (카드의 "정리"와 한꺼번에 정리가 같은 모양으로 보낸다) */
export function dedupeRequest(g: DupGroup, c: DupChoice, plan: DupPlan): DedupeRequest {
  return {
    files: g.files.map((f) => f.id),
    keep: plan.keep.id,
    place: plan.place.id,
    name: c.name,
    rating: c.rating,
    adoptSubs: c.adopt,
    ...(g.nocode ? { nocode: true } : {}),
  }
}

/** 남길 파일과 길이가 다른 파일을 휴지통으로 보낼 때의 주의 ('' = 없음). 본편을 버리고 광고·잘린 파일을 남기지 않게 두 길이를 나란히 적는다 */
export function lengthWarning(files: VideoFile[], keep: VideoFile): string {
  const others = files.filter((f) => f !== keep)
  const known = (f: VideoFile): f is VideoFile & { duration: number } => !!f.duration && Number.isFinite(f.duration)
  if (known(keep)) {
    const differ = others.filter(known).filter((f) => Math.abs(f.duration - keep.duration) > BATCH_LENGTH_GAP)
    if (differ.length) {
      const longest = differ.reduce((a, f) => (f.duration > a.duration ? f : a))
      const list = `남길 파일 ${formatDuration(keep.duration)} ↔ 휴지통으로 ${differ.map((f) => formatDuration(f.duration)).join(', ')}`
      return longest.duration > keep.duration
        ? `주의: 남길 파일이 더 짧습니다 (${list}). 광고·예고편이나 잘린 파일을 남기고 본편을 버리는 것은 아닌지 재생해 확인하세요.`
        : `주의: 길이가 다릅니다 (${list}). 같은 영상인지 한 번 더 보세요.`
    }
  }
  const unknown = others.filter((f) => !known(f) || !known(keep))
  if (unknown.length && lengthsDiffer([keep, ...unknown]))
    return '주의: 길이를 모르는 파일이 있고 크기가 크게 다릅니다. 광고·예고편이나 잘린 파일을 남기는 것은 아닌지 재생해 확인하세요.'
  // 기본값은 해상도가 먼저라, 한쪽 정보만 읽혔으면 그쪽(잘린 파일일 수도 있다)이 골라진다
  return unknown.some((f) => known(f) !== known(keep) && f.size !== keep.size)
    ? '주의: 길이를 아직 모르는 파일이 있어 견주지 못했습니다. 잘린 파일을 남기는 것은 아닌지 재생해 확인하세요.'
    : ''
}

/** "정리"를 누른 뒤 확인 창의 글: 계획의 글 + 길이 다름·비슷함·연번 이름·토렌트 폴더 주의 */
export function dedupeConfirmText(g: DupGroup, plan: DupPlan): string {
  const text = ['이렇게 정리할까요?', '', `남길 파일: ${plan.keep.name} (${formatBytes(plan.keep.size)})`, ...plan.lines.map((l) => `· ${l}`)]
  const length = lengthWarning(g.files, plan.keep)
  if (length) text.push('', length)
  if (g.nocode === 'similar') text.push('', '주의: 크기가 다른 "비슷한" 영상입니다. 장면과 길이를 비교해 같은 영상인지 확인했는지 한 번 더 보세요.')
  else if (g.series) text.push('', '주의: 이름이 연번입니다 (1편·2편일 수 있음). 같은 영상인지 확인했는지 한 번 더 보세요.')
  if (plan.torrent) text.push('', '주의: qBittorrent 저장 폴더의 파일을 옮기거나 지우거나 이름을 바꿉니다. 공유 중이면 qBittorrent에서 파일 없음 오류가 납니다.')
  return text.join('\n')
}

/** 정리를 마친 알림: 남은 파일 이름, 휴지통으로 보낸 수, 알릴 것이 있으면 첫 번째 */
export function dedupeDoneText(r: Pick<DedupeResult, 'name' | 'trashed' | 'warnings'>): string {
  return `정리했습니다: ${r.name}${r.trashed ? ` · 휴지통 ${r.trashed}개` : ''}${r.warnings.length ? ` · ${r.warnings[0]}` : ''}`
}

/** 정리 기록의 "되돌리기"를 누른 뒤 확인 창의 글. 순서가 거꾸로면 남긴 파일이 사라질 수 있어 순서를 알린다 */
export function undoDedupeConfirmText(e: Pick<DedupeEntry, 'from' | 'to' | 'trashed'>): string {
  return `남긴 파일을 원래 자리로 되돌릴까요?\n\n${e.to[1].split(SEP).pop()} → ${e.from[1]}\n\n순서: 이 되돌리기를 먼저 하고, 그다음에 휴지통으로 보낸 ${e.trashed.length}개를 윈도우 휴지통에서 "복원"하세요.\n(먼저 복원하면 같은 이름 때문에 탐색기가 덮어쓸지 묻습니다. 그때 "바꾸기"를 고르면 남긴 파일이 사라집니다)`
}

/**
 * 이 묶음을 정리할 수 없는 까닭 (정리할 수 있으면 null). 연결 안 된 드라이브 → DVD 폴더 → 남길 파일을 못 고름 순서로 본다.
 * keepFile: 남길 파일 (판·길이가 다르거나 품번 없는 "비슷함"·연번 이름이면 사용자가 고르기 전까지 null)
 */
export function dedupeBlockedReason(g: DupGroup, keepFile: VideoFile | null, roots: Map<string, VideoRootInfo>, isOnline: (f: VideoFile) => boolean): string | null {
  const offline = g.files.filter((f) => !isOnline(f))
  const dvd = g.files.some((f) => f.dvd)
  return offline.length
    ? `${[...new Set(offline.map((f) => roots.get(f.root)?.label))].join(', ')}을(를) 연결하면 정리할 수 있습니다`
    : dvd
      ? 'DVD 폴더가 든 묶음은 탐색기에서 직접 정리하세요'
      : !keepFile
        ? g.nocode === 'similar'
          ? '크기가 다른 비슷한 영상입니다. 장면·길이·해상도를 비교해 남길 파일을 고르거나 중복 아님으로 두세요'
          : g.nocode
            ? '이름이 연번입니다 (1편·2편일 수 있음). 장면을 비교해 남길 파일을 고르거나 중복 아님으로 두세요'
            : lengthsDiffer(g.files)
              ? `${g.editions ? '판과 길이가' : '길이가'} 크게 다릅니다${lengthText(g.files)}. 짧은 쪽이 광고·예고편이거나 잘린 파일일 수 있으니 재생해 보고 남길 파일을 고르세요`
              : '판이 다릅니다. 남길 파일을 고르거나 중복 아님으로 두세요'
        : null
}

/** 길이 범위 글 (아는 길이끼리는 비슷하면 크기 때문에 걸린 것이다) */
const lengthText = (files: VideoFile[]) => {
  const range = lengthGap(files)
  return range ? ` (${formatDuration(range[0])} ↔ ${formatDuration(range[1])})` : ' (길이를 아직 모르지만 크기가 크게 다름)'
}

// ---------- 바로 정리할 수 있는 것 한꺼번에 (소유자 승인 2026-10-12) ----------
// 판이 같고(미리 고른 묶음) 드라이브가 모두 연결된 묶음만, 요약 확인 한 번 뒤 차례로 하나씩 같은 정리 길(videos:dedupe)로 보낸다.
// 첫 실패에서 멈춘다. 묶음마다 카드에 보이는 선택(사용자가 고른 것 + 기본값)과 같은 계획을 쓴다.

/** 한꺼번에 정리할 묶음 하나 */
export interface BatchItem {
  g: DupGroup
  choice: DupChoice
  plan: DupPlan
}

/** 한꺼번에 정리할 묶음과, 바로 정리할 수 있지만 빼고 하나씩 정리하게 둔 묶음의 수 */
export interface DupBatch {
  items: BatchItem[]
  /** 해상도나 길이를 아직 모르는 파일이 있다 (남길 파일 기본값이 해상도 먼저라 바뀔 수 있고, 잘린 파일인지 알 수 없다) */
  unknownRes: number
  /** 파일 길이가 BATCH_LENGTH_GAP초 넘게 다르다 (해상도가 높은 잘린 파일을 남기고 온전한 파일을 버릴 수 있어 하나씩 확인한다) */
  lengthDiff: number
  /** qBittorrent 저장 폴더의 파일을 옮기거나 지우거나 이름을 바꾼다 (공유가 끊겨 하나씩 확인한다) */
  torrent: number
  /** 이름이 연번이다 (1편·2편일 수 있어 하나씩 확인한다) */
  series: number
}

/**
 * 모두 정리에 넣는 묶음의 파일 길이 차 (초). 같은 영상의 사본은 길이가 거의 같다. 이보다 크게 다르면 잘린 파일이나 다른 편집일 수 있어
 * (남길 파일 기본값은 해상도 먼저라 1080p 잘린 파일을 남기고 720p 온전한 파일을 버릴 수 있다) 하나씩 확인하게 뺀다.
 * 자막 데려오기의 싱크 기준(dups.ts adoptDefault)과 같은 2초로, 비율은 쓰지 않는다 (2시간짜리의 1%는 72초라 너무 느슨하다)
 */
export const BATCH_LENGTH_GAP = 2

/**
 * 한꺼번에 정리할 묶음 (groups의 순서대로): 미리 고르는 묶음(판이 같음, 품번 없는 영상은 크기까지 같음)이고
 * 정리할 수 없는 까닭(연결 안 됨·DVD)이 없으며 계획이 서는 것. 해상도·길이를 모르는 파일, 길이가 크게 다른 파일,
 * 연번 이름, 토렌트 폴더 파일이 든 묶음은 빼고 센다. picks: 묶음(signature)마다 사용자가 카드에서 고른 것
 */
export function dupBatch(
  groups: DupGroup[],
  picks: ReadonlyMap<string, Partial<DupChoice>>,
  inActressFolder: (f: VideoFile) => boolean,
  roots: Map<string, VideoRootInfo>,
  isOnline: (f: VideoFile) => boolean,
): DupBatch {
  const out: DupBatch = { items: [], unknownRes: 0, lengthDiff: 0, torrent: 0, series: 0 }
  for (const g of groups) {
    if (needsPick(g)) continue
    const choice = dupChoice(g, picks.get(g.signature) ?? {}, inActressFolder)
    const keepFile = g.files.find((f) => f.id === choice.keep) ?? null
    if (dedupeBlockedReason(g, keepFile, roots, isOnline)) continue
    const plan = makePlan(g, choice, roots)
    if (!plan) continue
    // DVD는 dedupeBlockedReason이 이미 뺐다
    const durations = g.files.map((f) => f.duration)
    if (g.files.some((f) => !f.width) || durations.some((d) => !d || !Number.isFinite(d))) out.unknownRes++
    else if (Math.max(...(durations as number[])) - Math.min(...(durations as number[])) > BATCH_LENGTH_GAP) out.lengthDiff++
    else if (g.series) out.series++
    else if (plan.torrent) out.torrent++
    else out.items.push({ g, choice, plan })
  }
  return out
}

const groupLabel = (g: DupGroup) => (g.nocode ? '품번 없는 영상' : g.code) + (g.part ? ` ${g.part}부` : '')

/** 한꺼번에 정리할 묶음을 확인 창에 늘어놓는 수 (나머지는 "외 n개") */
const BATCH_SHOWN = 10

/** "바로 정리할 수 있는 것" 보기 위의 한 줄 ("모두 정리" 버튼 옆) */
export function batchBarText(b: DupBatch): string {
  const skipped = skippedText(b)
  if (!b.items.length) return `지금 한꺼번에 정리할 묶음이 없습니다${skipped ? ` (빼는 것: ${skipped})` : ''}`
  return `판이 같고 연결된 묶음 ${b.items.length}개를 카드에 보이는 계획대로 차례로 정리합니다 (휴지통으로만, 첫 실패에서 멈춤)${skipped ? `. 빼는 것: ${skipped}` : ''}`
}

/** 바로 정리할 수 있지만 한꺼번에 하지 않고 하나씩 정리하게 둔 묶음 ('' = 없음) */
function skippedText(b: DupBatch): string {
  return [
    b.unknownRes ? `해상도·길이를 읽는 중 ${b.unknownRes}개` : '',
    b.lengthDiff ? `길이가 ${BATCH_LENGTH_GAP}초 넘게 다른 것 ${b.lengthDiff}개` : '',
    b.torrent ? `qBittorrent 저장 폴더 파일이 든 것 ${b.torrent}개` : '',
    b.series ? `연번 이름 ${b.series}개` : '',
  ]
    .filter(Boolean)
    .join(' · ')
}

/** 요약 확인 창의 묶음 한 줄: 남길 파일, 그 파일에 무엇을 하는지(다른 폴더로 옮김·이름 바뀜·자막 데려옴), 휴지통으로 갈 영상 수 */
function batchLine(i: BatchItem): string {
  const what = [
    i.plan.copies ? '다른 드라이브로 복사' : i.plan.moves ? '다른 폴더로 옮김' : '',
    i.plan.finalName !== i.plan.keep.name ? '이름 바뀜' : '',
    i.plan.adopts ? '자막 데려옴' : '',
  ].filter(Boolean)
  return `${groupLabel(i.g)}: 남길 파일 ${i.plan.finalName}${what.length ? ` (${what.join('·')})` : ''} · 휴지통으로 영상 ${i.g.files.length - 1}개`
}

/** 두 선택이 같은지 (모두 정리를 시작한 뒤 카드의 선택이 바뀌었는지 본다) */
export function sameChoice(a: DupChoice, b: DupChoice): boolean {
  return a.keep === b.keep && a.place === b.place && a.name === b.name && a.rating === b.rating && a.adopt === b.adopt
}

/** "모두 정리"를 누른 뒤 요약 확인 창의 글 (한 번만 묻는다) */
export function batchConfirmText(b: DupBatch): string {
  const others = b.items.flatMap((i) => i.g.files.filter((f) => f !== i.plan.keep))
  const copies = b.items.filter((i) => i.plan.copies).length
  const skipped = skippedText(b)
  const text = [
    `바로 정리할 수 있는 묶음 ${b.items.length}개를 차례로 정리할까요?`,
    '',
    `· 남길 파일은 묶음마다 카드에 보이는 계획대로 두고, 나머지 영상 ${others.length}개(${formatBytes(others.reduce((a, f) => a + f.size, 0))})는 윈도우 휴지통으로 보냅니다 (되살릴 수 있음)`,
    ...(copies ? [`· 다른 드라이브로 복사하고 끝까지 비교하는 묶음이 ${copies}개 있습니다 (몇 분 걸릴 수 있습니다)`] : []),
    '· 한 묶음이라도 실패하면 거기서 멈춥니다 (이미 정리한 묶음은 정리 기록에서 볼 수 있습니다)',
  ]
  if (skipped) text.push('', `빼고 합니다 (하나씩 정리하세요): ${skipped}`)
  text.push('', ...b.items.slice(0, BATCH_SHOWN).map(batchLine))
  if (b.items.length > BATCH_SHOWN) text.push(`… 외 ${b.items.length - BATCH_SHOWN}개`)
  return text.join('\n')
}

/** 한꺼번에 정리의 결과: 정리한 묶음의 결과(순서대로), 실패해 멈춘 묶음과 까닭, 사용자가 멈춤 */
export interface BatchOutcome {
  results: DedupeResult[]
  failed: { g: DupGroup; error: string } | null
  stopped: boolean
}

/** 모두 정리를 시작한 뒤 묶음의 선택이 바뀌어 멈출 때의 글 */
export const BATCH_CHOICE_CHANGED = '모두 정리를 시작한 뒤 이 묶음의 선택이 바뀌어 보내지 않았습니다 (다시 확인한 뒤 정리하세요)'

export interface RunBatchOptions {
  /** 참이면 다음 묶음부터 보내지 않는다 (멈추기) */
  stop: () => boolean
  /** 보내기 직전 그 묶음의 지금 선택 (카드에서 고른 것 + 기본값). 처음 계획의 선택과 다르면 보내지 않고 멈춘다. null이면 묶음이 사라졌다 */
  current?: (item: BatchItem) => DupChoice | null
  /** 몇 번째(0부터)를 보내는지 */
  onAt?: (i: number) => void
  errText?: (e: unknown) => string
}

/**
 * 한꺼번에 정리를 차례로 보낸다 (한 번에 하나: main이 묶음마다 파일·크기·품번을 다시 확인하고 같은 잠금을 거친다).
 * 첫 실패에서 멈추고 나머지는 보내지 않는다. 보내기 직전 선택이 처음 계획과 달라졌으면 그 묶음에서 멈춘다 (옛 계획대로 휴지통에 보내지 않게)
 */
export async function runBatch(items: BatchItem[], send: (req: DedupeRequest) => Promise<DedupeResult>, opts: RunBatchOptions): Promise<BatchOutcome> {
  const errText = opts.errText ?? ((e: unknown) => (e instanceof Error ? e.message : String(e)))
  const results: DedupeResult[] = []
  for (const [i, item] of items.entries()) {
    if (opts.stop()) return { results, failed: null, stopped: true }
    if (opts.current) {
      const now = opts.current(item)
      if (!now || !sameChoice(now, item.choice)) return { results, failed: { g: item.g, error: BATCH_CHOICE_CHANGED }, stopped: false }
    }
    opts.onAt?.(i)
    try {
      results.push(await send(dedupeRequest(item.g, item.choice, item.plan)))
    } catch (e) {
      return { results, failed: { g: item.g, error: errText(e) }, stopped: false }
    }
  }
  return { results, failed: null, stopped: false }
}

/**
 * 한꺼번에 정리를 마친(또는 멈춘) 알림. results: 정리한 묶음의 결과(순서대로), total: 하려던 묶음 수,
 * failed: 멈춘 묶음과 까닭 (끝까지 했으면 null), stopped: 사용자가 멈춤
 */
export function batchDoneText(results: Pick<DedupeResult, 'trashed' | 'warnings'>[], total: number, failed: { g: DupGroup; error: string } | null, stopped = false): string {
  const trashed = results.reduce((a, r) => a + r.trashed, 0)
  const warnings = results.flatMap((r) => r.warnings)
  const done = `${results.length}개를 정리했습니다${trashed ? ` · 휴지통 ${trashed}개` : ''}${warnings.length ? ` · 알릴 것 ${warnings.length}개: ${warnings[0]}` : ''}`
  if (failed) return `묶음 ${total}개 중 ${done}. ${groupLabel(failed.g)}에서 멈췄습니다: ${failed.error}`
  if (stopped) return `묶음 ${total}개 중 ${done}. 나머지는 멈췄습니다`
  return `묶음 ${done}`
}
