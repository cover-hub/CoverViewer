// 설정 › 정보 › 백업 되살리기의 글: 기록 이름표, 출처 이름, 확인 글, 예약 글. window.api를 읽지 않는 순수 모듈이라 단위 테스트가 직접 부른다.
// 파일 이름은 main(dataFiles.ts)만 알고, 화면은 main이 붙여 보낸 열쇠(key)로 이름을 붙인다.
import type { BackupFileInfo, RestoreRequest } from '@shared/types'
import { formatBytes } from './util'

/** 기록 이름표 (main의 DATA 열쇠 → 보일 이름) */
export const RECORD_LABELS: Record<string, string> = {
  library: '보관함 (즐겨찾기·확인·메모)',
  history: '본 작품',
  searches: '최근 검색',
  savedSearches: '이름 붙여 저장한 검색',
  searchAlerts: '저장 검색의 새 결과 알림',
  workLists: '내 목록 (이름 붙인 작품 목록)',
  names: '고친 한글 이름',
  terms: '내 용어집 (번역에 바꿔 넣을 말)',
  follows: '팔로우',
  settings: '설정',
  tabState: '탭 상태 (검색·필터·쪽·위치)',
  security: 'PIN',
  coverOverrides: '직접 지정한 표지',
  videos: '내 영상 설정 (폴더·정한 품번·이름 바꾼·정리·옮긴 기록)',
  played: '재생 기록',
  plays: '재생 날짜 기록',
  potplayer: 'PotPlayer에서 바로 연 재생',
  trashed: '휴지통으로 보낸 작품',
  manualTitles: '직접 고친 번역 제목',
  operations: '중요한 작업 결과',
  subtitleHistory: '자막 전달 내역',
}

/** 따로 한 번 더 묻는 기록 (내 영상 설정: 폴더 목록과 되돌리기 기록이 그때로 돌아간다) */
export const VIDEOS_KEY = 'videos'

/** 모르는 열쇠는 파일 경로를 그대로 보인다 */
export function recordLabel(f: Pick<BackupFileInfo, 'key' | 'file'>): string {
  return RECORD_LABELS[f.key] ?? f.file
}

/** '2026-10-10' → '2026-10-10 백업', 'before-restore/2026-10-12_201530' → '되살리기 전 보관 (2026-10-12 20:15:30)' */
export function sourceLabel(from: string): string {
  if (from.startsWith('monthly/')) return `월별 보관 (${from.slice(8)})`
  const stamp = /(\d{4}-\d{2}-\d{2})_(\d{2})(\d{2})(\d{2})(?:-(\d+))?$/.exec(from)
  if (from.includes('/') && stamp)
    return `${from.startsWith('manual/') ? '직접 보관' : '되살리기 전 보관'} (${stamp[1]} ${stamp[2]}:${stamp[3]}:${stamp[4]}${stamp[5] ? ` #${stamp[5]}` : ''})`
  return `${from} 백업`
}

/** "2026-10-10 21:05" (그 컴퓨터 시각) */
function timeText(ms: number): string {
  const d = new Date(ms)
  const p = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`
}

/** 파일 한 줄의 견주기 글: "백업 12 KB (2026-10-10 21:05) · 지금 15 KB (2026-10-12 08:00)" */
export function compareText(backup: BackupFileInfo, current: BackupFileInfo | undefined): string {
  const now = current ? `지금 ${formatBytes(current.bytes)} (${timeText(current.mtime)})` : '지금은 없음'
  return `백업 ${formatBytes(backup.bytes)} (${timeText(backup.mtime)}) · ${now}`
}

const bullets = (files: Pick<BackupFileInfo, 'key' | 'file'>[]) => files.map((f) => `- ${recordLabel(f)}`).join('\n')

/** 예약 전 확인 글 (한 번) */
export function restoreConfirm(from: string, picked: Pick<BackupFileInfo, 'key' | 'file'>[]): string {
  return [
    `${sourceLabel(from)}의 기록 ${picked.length}개를 다음에 앱을 켤 때 되살립니다:`,
    bullets(picked),
    '',
    '그때 지금 파일은 data\\backup\\before-restore에 보관해 두고(그 보관에서 다시 되살릴 수 있습니다), 그 뒤에 바뀐 내용은 되살린 파일에 없습니다.',
    '앱을 다시 켜야 적용됩니다. 그 전에는 여기서 취소할 수 있습니다.',
  ].join('\n')
}

/** 내 영상 설정(videos.json)을 고르면 따로 한 번 더 묻는 글 */
export function videosConfirm(from: string): string {
  return [
    `내 영상 설정도 ${sourceLabel(from)} 때로 되돌립니다.`,
    '',
    '- 등록한 영상 폴더·폴더 규칙·직접 정한 품번·중복 아님으로 둔 묶음이 그때 것으로 돌아갑니다',
    '- 그 뒤의 이름 바꾼 기록·중복 정리 기록·옮긴 기록이 사라져, 그것들은 앱에서 되돌릴 수 없게 됩니다',
    '- 영상 파일은 옮기거나 지우지 않습니다 (그대로 있고 다시 훑으면 목록에 나옵니다)',
    '',
    '내 영상 설정도 되살릴까요?',
  ].join('\n')
}

/** 따로 경고하는 기록: PIN (그때의 PIN으로 돌아가 지금 PIN으로는 잠금이 풀리지 않을 수 있다) */
export const SECURITY_KEY = 'security'

/** PIN(security.json)을 고르면 따로 한 번 더 묻는 글 */
export function pinConfirm(from: string): string {
  return [
    `PIN도 ${sourceLabel(from)} 때로 되돌립니다.`,
    '',
    '- 그 뒤에 PIN을 바꾸거나 켜고 껐다면, 다음에 켤 때부터 그때의 PIN으로 잠금을 풀어야 합니다',
    '- 그때의 PIN이 기억나지 않으면 잠금을 풀 수 없게 됩니다',
    '',
    'PIN도 되살릴까요?',
  ].join('\n')
}

/** 예약해 둔 것의 글 (이름표는 그 출처의 파일 목록에서, 없으면 경로) */
export function requestText(req: RestoreRequest, known: Pick<BackupFileInfo, 'key' | 'file'>[]): string {
  const names = req.files.map((file) => recordLabel(known.find((k) => k.file === file) ?? { key: file, file }))
  return `다음에 앱을 켤 때 ${sourceLabel(req.from)}의 ${names.join(', ')}을(를) 되살립니다`
}
