// 옮기기 창(MoveDialog)의 순수 도우미: 옮길 곳 비교·이름, 새 폴더 이름 거르기, 자주 쓰는 폴더, 남은 시간, 확인 창의 글, main에 보낼 요청.
// 원본을 지우는 옮기기는 여기서 만든 요청의 cross(화면이 확인한 계획의 다른 드라이브 파일)에 있는 파일만 한다 (main의 videos/move.ts).
import { MAX_MOVE_FAVORITES, type MoveFavorite } from '@shared/types'
import type { MoveJournalInfo, MovePlan, MovePlanItem, MoveRequest, VideoRootInfo } from '@shared/videoTypes'
import { formatBytes } from './util'
import { placeLabel } from './videoFormat'

export const SEP = '\\'

/** 옮길 곳: 영상 폴더 번호와 그 안의 경로 ('' = 맨 위) */
export interface Dest {
  root: string
  dir: string
}

/** 경로의 위 폴더 ('' = 맨 위) */
export const parentDir = (rel: string) => (rel.includes(SEP) ? rel.slice(0, rel.lastIndexOf(SEP)) : '')
/** 같은 옮길 곳인지 (폴더 경로는 대소문자 무시, 윈도우처럼) */
export const sameDest = (a: Dest | null, b: Dest | null) => !!a && !!b && a.root === b.root && a.dir.toLowerCase() === b.dir.toLowerCase()
/** 옮길 곳 이름: "My Book (E:) › 배우 › 폴더" */
export const destLabel = (d: Dest, roots: Map<string, VideoRootInfo>) => placeLabel(roots, d.root, d.dir)
/** 화면에서 먼저 거르는 폴더 이름 (main이 다시 확인한다) */
export const badName = (s: string) => !s.trim() || /[<>:"/\\|?*]/.test(s) || /[. ]$/.test(s) || s === '.' || s === '..'

// ---------- 자주 쓰는 폴더 (설정에 고정해 두는 옮길 곳) ----------

/** 자주 쓰는 폴더를 고를 수 없는 까닭: tag는 칩에 보일 짧은 말, why는 풍선 도움말의 글 */
export interface FavoriteBlock {
  tag: string
  why: string
}

/** 폴더 규칙의 열쇠 (\·/ 모두, 대소문자 무시: main의 move/target.ts와 같다) */
const ruleKey = (rel: string) =>
  rel
    .split(/[\\/]+/)
    .filter(Boolean)
    .join(SEP)
    .toLowerCase()

/**
 * 자주 쓰는 폴더를 지금 고를 수 없는 까닭 (고를 수 있으면 null): 뺀 영상 폴더, 연결 안 된 드라이브, 쓸 수 없는 이름, 그 폴더나 위 폴더의 "훑지 않음" 규칙.
 * 화면에서 먼저 막는 것뿐이다. DVD 폴더·연결(junction) 폴더 등 디스크를 봐야 아는 것은 고르면 main이 계획에서 까닭을 보이고, 옮길 때도 다시 본다.
 */
export function favoriteBlocked(f: Dest, roots: Map<string, VideoRootInfo>): FavoriteBlock | null {
  const r = roots.get(f.root)
  if (!r) return { tag: '뺀 영상 폴더', why: '등록한 영상 폴더가 아닙니다 (폴더 관리에서 뺐습니다)' }
  if (!r.online) return { tag: '연결 안 됨', why: `${r.label}이(가) 연결돼 있지 않습니다` }
  const parts = f.dir.split(SEP).filter(Boolean)
  if (parts.some(badName)) return { tag: '쓸 수 없는 이름', why: '폴더 이름으로 쓸 수 없는 글자가 있습니다' }
  const skip = new Set(
    Object.entries(r.rules)
      .filter(([, rule]) => rule === 'skip')
      .map(([k]) => ruleKey(k)),
  )
  for (let i = 0; i <= parts.length; i++) if (skip.has(ruleKey(parts.slice(0, i).join(SEP)))) return { tag: '훑지 않음', why: '"훑지 않음" 폴더라 옮기면 목록에서 사라집니다' }
  return null
}

/** 자주 쓰는 폴더의 이름: 영상 폴더가 목록에 있으면 지금 이름, 뺐으면 고정할 때의 이름 */
export function favoriteLabel(f: MoveFavorite, roots: Map<string, VideoRootInfo>): string {
  if (roots.has(f.root)) return destLabel(f, roots)
  return [f.label || '?', ...f.dir.split(SEP).filter(Boolean)].join(' › ')
}

/** 옮길 곳 d가 자주 쓰는 폴더에 있는지 */
export const isFavorite = (list: MoveFavorite[], d: Dest | null) => list.some((f) => sameDest(f, d))

/** 자주 쓰는 폴더에 고정한 목록 (이미 있으면 그대로, 꽉 찼으면 null). label: 그 영상 폴더의 지금 이름 */
export function pinFavorite(list: MoveFavorite[], d: Dest, label: string): MoveFavorite[] | null {
  if (isFavorite(list, d)) return list
  if (list.length >= MAX_MOVE_FAVORITES) return null
  return [...list, { root: d.root, dir: d.dir, label }]
}

/** 자주 쓰는 폴더에서 뺀 목록 */
export const unpinFavorite = (list: MoveFavorite[], d: Dest): MoveFavorite[] => list.filter((f) => !sameDest(f, d))

/** 남은 시간 글. 분으로 반올림한 뒤 시간·분으로 나눈다 (초로 나누고 분만 반올림하면 "약 1시간 60분"이 된다) */
export function etaText(sec: number): string {
  if (sec < 60) return '1분 안'
  const min = Math.round(sec / 60)
  if (min < 60) return `약 ${min}분`
  const m = min % 60
  return `약 ${Math.floor(min / 60)}시간${m ? ` ${m}분` : ''}`
}

/** 계획에서 옮길 파일: 건너뛸 것을 빼고, 토렌트 폴더 파일은 옮기기로 했을 때만 */
export function usableItems(plan: MovePlan | null, torrentOk: boolean, qbitConfirm = true): MovePlanItem[] {
  return plan ? plan.items.filter((i) => !i.skip && (!i.torrent || torrentOk || !qbitConfirm)) : []
}

/** "옮기기"를 누른 뒤 확인 창의 글 */
export function moveConfirmText(usable: MovePlanItem[], dest: Dest, roots: Map<string, VideoRootInfo>): string {
  const crossCount = usable.filter((i) => i.cross).length
  const crossBytes = usable.filter((i) => i.cross).reduce((a, i) => a + i.size, 0)
  const text = [`${usable.length}개를 ${destLabel(dest, roots)}(으)로 옮길까요?`]
  if (crossCount)
    text.push(
      '',
      `다른 드라이브 ${crossCount}개 (${formatBytes(crossBytes)}): 복사하고 끝까지 비교해 같을 때만 원본을 지웁니다. 원본은 휴지통에 들어가지 않습니다.`,
      '복사하는 동안 취소하면 원본은 그대로 두고 복사본만 지웁니다.',
    )
  if (usable.some((i) => i.torrent)) text.push('', '주의: qBittorrent 저장 폴더의 파일을 옮깁니다. 공유 중이면 qBittorrent에서 파일 없음 오류가 납니다.')
  return text.join('\n')
}

/**
 * main에 보낼 옮기기 요청. 계획에서 확인한 파일만 보낸다. 다른 드라이브(원본을 지우는) 파일은 따로 알려,
 * main이 그 밖의 파일은 원본을 지우지 않게 한다.
 */
export function moveRequest(usable: MovePlanItem[], dest: Dest, torrentOk: boolean): MoveRequest {
  return { ids: usable.map((i) => i.id), cross: usable.filter((i) => i.cross).map((i) => i.id), root: dest.root, dir: dest.dir, torrentOk }
}

/**
 * "기록만 버리기"를 누른 뒤 차례로 묻는 글 (모두 "예"여야 버린다). 옮길 곳 드라이브가 빠진 원본 지우기 기록(stranded)은
 * 하나뿐인 복사본일 수 있는 파일이 그 드라이브에 남으므로 두 번 묻는다 (소유자 결정 2026-10-11)
 */
export function discardConfirmTexts(j: Pick<MoveJournalInfo, 'from' | 'to' | 'temps' | 'discardNote' | 'stranded'>): string[] {
  const first = `끝나지 않은 옮기기 기록을 버릴까요?\n\n${j.from} → ${j.to}\n\n${j.discardNote}`
  if (!j.stranded) return [first]
  return [
    first,
    [
      '한 번 더 확인합니다.',
      '',
      `옮길 곳 드라이브의 ${j.temps.join(', ')}은(는) 원본을 지운 뒤라면 그 영상의 하나뿐인 복사본입니다. 그 드라이브를 다시 연결할 수 있으면 버리지 말고 연결하세요 (앱이 이름을 붙여 마저 옮깁니다).`,
      '',
      '버려도 그 파일은 지우지 않고 드라이브에 그대로 둡니다. 드라이브가 아주 없어졌다면 그 영상은 다시 찾을 수 없습니다.',
      '',
      '정말 기록을 버릴까요?',
    ].join('\n'),
  ]
}

/** 옮긴 것 되돌리기 전에 묻는 글 */
export function undoConfirmText(count: number): string {
  return `옮긴 ${count}개를 원래 폴더로 되돌릴까요?\n\n같은 길로 되돌립니다: 같은 드라이브는 이름 바꾸기, 다른 드라이브는 다시 복사해 끝까지 비교한 뒤 지금 자리의 파일을 지웁니다.\n원래 자리에 같은 이름의 파일이 있거나 옮긴 뒤 이름을 바꾼 파일은 되돌리지 않습니다.`
}
