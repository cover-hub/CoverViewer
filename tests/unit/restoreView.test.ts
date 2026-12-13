// 백업 되살리기 창의 글 (restoreView.ts): 기록 이름표·출처 이름·확인 글·예약 글.
import { describe, expect, it } from 'vitest'
import { BACKUP_FILES, DATA } from '../../src/main/dataFiles'
import {
  compareText,
  pinConfirm,
  RECORD_LABELS,
  recordLabel,
  requestText,
  restoreConfirm,
  SECURITY_KEY,
  sourceLabel,
  VIDEOS_KEY,
  videosConfirm,
} from '../../src/renderer/src/restoreView'

describe('백업 되살리기 글', () => {
  it('하루 백업에 드는 모든 기록에 이름표가 있다 (열쇠는 main의 DATA 표, 모르는 것은 경로)', () => {
    const keyOf = new Map(Object.entries(DATA).map(([k, v]) => [v as string, k]))
    for (const f of BACKUP_FILES) expect(RECORD_LABELS[keyOf.get(f) ?? ''], f).toBeTruthy()
    expect(keyOf.get(DATA.videos)).toBe(VIDEOS_KEY)
    expect(recordLabel({ key: 'library', file: DATA.library })).toBe('보관함 (즐겨찾기·확인·메모)')
    expect(recordLabel({ key: 'unknown', file: 'x/y.json' })).toBe('x/y.json')
  })

  it('출처 이름: 날짜 백업과 되살리기 전 보관', () => {
    expect(sourceLabel('2026-10-10')).toBe('2026-10-10 백업')
    expect(sourceLabel('before-restore/2026-10-12_201530')).toBe('되살리기 전 보관 (2026-10-12 20:15:30)')
    expect(sourceLabel('before-restore/2026-10-12_201530-2')).toBe('되살리기 전 보관 (2026-10-12 20:15:30 #2)')
  })

  it('PIN을 고르면 따로 묻는다: 그때의 PIN으로 풀어야 하고 기억나지 않으면 풀 수 없다', () => {
    const keyOf = new Map(Object.entries(DATA).map(([k, v]) => [v as string, k]))
    expect(keyOf.get(DATA.security)).toBe(SECURITY_KEY)
    const text = pinConfirm('2026-10-10')
    expect(text).toContain('PIN도 2026-10-10 백업 때로')
    expect(text).toContain('그때의 PIN이 기억나지 않으면 잠금을 풀 수 없게 됩니다')
  })

  it('확인 글: 고른 기록을 늘어놓고, 지금 파일은 보관하며 다시 켜야 적용된다고 알린다', () => {
    const text = restoreConfirm('2026-10-10', [
      { key: 'library', file: DATA.library },
      { key: 'settings', file: DATA.settings },
    ])
    expect(text).toBe(
      [
        '2026-10-10 백업의 기록 2개를 다음에 앱을 켤 때 되살립니다:',
        '- 보관함 (즐겨찾기·확인·메모)',
        '- 설정',
        '',
        '그때 지금 파일은 data\\backup\\before-restore에 보관해 두고(그 보관에서 다시 되살릴 수 있습니다), 그 뒤에 바뀐 내용은 되살린 파일에 없습니다.',
        '앱을 다시 켜야 적용됩니다. 그 전에는 여기서 취소할 수 있습니다.',
      ].join('\n'),
    )
  })

  it('내 영상 설정은 따로 묻는다: 폴더·정한 품번이 그때로, 그 뒤의 되돌리기 기록이 사라지고, 영상 파일은 그대로', () => {
    const text = videosConfirm('2026-10-10')
    expect(text).toContain('2026-10-10 백업 때로')
    expect(text).toContain('등록한 영상 폴더')
    expect(text).toContain('되돌릴 수 없게 됩니다')
    expect(text).toContain('영상 파일은 옮기거나 지우지 않습니다')
  })

  it('예약 글과 파일 견주기 글', () => {
    const known = [{ key: 'library', file: DATA.library }]
    expect(requestText({ from: '2026-10-10', files: [DATA.library, 'z.json'], at: 1 }, known)).toBe(
      '다음에 앱을 켤 때 2026-10-10 백업의 보관함 (즐겨찾기·확인·메모), z.json을(를) 되살립니다',
    )
    const backup = { key: 'library', file: DATA.library, bytes: 2048, mtime: new Date(2026, 9, 10, 21, 5).getTime() }
    expect(compareText(backup, { ...backup, bytes: 5000, mtime: new Date(2026, 9, 12, 8, 0).getTime() })).toBe('백업 2 KB (2026-10-10 21:05) · 지금 5 KB (2026-10-12 08:00)')
    expect(compareText(backup, undefined)).toBe('백업 2 KB (2026-10-10 21:05) · 지금은 없음')
  })
})
