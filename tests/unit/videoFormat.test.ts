// 내 영상 표시 도우미 (videoFormat.ts): 해상도 이름·화질 고르기·이어서 재생 목록·평점·길이·위치·알림 글.
import { describe, expect, it } from 'vitest'
import { MAX_SUBTITLE_SEND, type SubtitleSendResult, type SubtitleSkips } from '@shared/videoTypes'
import {
  bestFile,
  emptySummary,
  formatDuration,
  isCardWork,
  isFresh,
  placeLabel,
  placeOf,
  playAllInfo,
  playlistIds,
  renameSummary,
  resLabel,
  subtitleConfirmText,
  subtitleSummary,
  workRating,
  workPlayback,
  playbackInfo,
  type Owned,
} from '../../src/renderer/src/videoFormat'
import { file, root, rootMap } from './viewFixture'

describe('실제로 재생할 사본 안내', () => {
  const online = (f: { root: string }) => f.root !== 'off'

  it('연결 안 된 4K 대신 연결된 720p의 이름과 화질을 보인다', () => {
    const off = file('offline-4k.mp4', { root: 'off', width: 3840, height: 2160 })
    const on = file('online-720p.mp4', { width: 1280, height: 720 })
    const files = workPlayback({ files: [off, on], online: true }, online)
    expect(files).toEqual([on])
    expect(playbackInfo(files)).toMatchObject({ text: '재생 · 720p · online-720p.mp4', title: '재생\n720p · online-720p.mp4' })
    expect(workPlayback({ files: [off], online: false }, online)).toEqual([])
    expect(playbackInfo([]).text).toBe('연결 안 됨')
    expect(workPlayback(undefined, online)).toEqual([])
  })

  it('분할은 1부부터 부별 최선의 사본으로 재생하며 서로 다른 화질과 파일 이름을 모두 안내한다', () => {
    const one = file('part1.mp4', { part: 1, width: 1280, height: 720 })
    const two = file('part2.mp4', { part: 2, width: 1920, height: 1080 })
    const copy = file('part1-copy.mp4', { part: 1, width: 640, height: 360 })
    const off = file('part1-offline.mp4', { part: 1, root: 'off', width: 3840, height: 2160 })
    const files = workPlayback({ files: [two, copy, off, one], online: true }, online)
    expect(files).toEqual([one, two])
    expect(playbackInfo(files)).toMatchObject({ action: '1부부터 이어 재생', quality: '720p / 1080p' })
    expect(playbackInfo(files).title).toContain('720p · part1.mp4\n1080p · part2.mp4')
    expect(playbackInfo(files).title).toContain('작품 재생 횟수·재생 뒤 평점에 넣지 않습니다')
    expect(playbackInfo([two]).action).toBe('2부 재생')
    expect(playbackInfo([two], true).action).toBe('그 파일 재생')
    expect(playbackInfo(files).short).toBe('1부부터 이어 재생 · 720p / 1080p')
    expect(playbackInfo([two], true).short).toBe('그 파일 재생 · 1080p')
  })

  it('카드의 짧은 글은 보통 재생이면 화질만, 화질을 모르면 재생이라고만 쓴다', () => {
    expect(playbackInfo([file('ABC-001.mp4', { width: 1920, height: 1080 })]).short).toBe('1080p')
    expect(playbackInfo([file('ABC-001.mp4')]).short).toBe('재생')
    expect(playbackInfo([file('part2.mp4', { part: 2 })]).short).toBe('2부 재생')
    expect(playbackInfo([]).short).toBe('연결 안 됨')
  })

  it('카드의 짧은 글은 설정에서 고른 것만 정한 순서로 쓴다', () => {
    const one = file('ABC-001.mp4', { width: 1920, height: 1080 })
    const part1 = file('part1.mp4', { part: 1 })
    const part2 = file('part2.mp4', { part: 2 })
    expect(playbackInfo([one], false, ['name']).short).toBe('ABC-001.mp4')
    expect(playbackInfo([one], false, ['name', 'quality', 'action']).short).toBe('재생 · 1080p · ABC-001.mp4')
    expect(playbackInfo([one], false, []).short).toBe('재생')
    // 모르는 화질은 빼고, 부 안내는 고르지 않아도 남긴다
    expect(playbackInfo([part1], false, ['quality', 'name']).short).toBe('1부 재생 · part1.mp4')
    expect(playbackInfo([part1, part2], false, ['name']).short).toBe('1부부터 이어 재생 · part1.mp4 외 1개')
    expect(playbackInfo([], false, ['name']).short).toBe('연결 안 됨')
  })

  it('완본과 분할이 함께 있으면 완본 하나를 열어 같은 내용을 두 번 재생하지 않는다', () => {
    const whole = file('whole.mp4', { width: 1280, height: 720 })
    const part = file('part1.mp4', { part: 1, width: 3840, height: 2160 })
    expect(workPlayback({ files: [part, whole], online: true }, online)).toEqual([whole])
  })

  it('없는 1부를 있다고 안내하지 않으며 중간에 빠진 부도 알린다', () => {
    const two = file('part2.mp4', { part: 2 })
    const four = file('part4.mp4', { part: 4 })
    const info = playbackInfo(workPlayback({ files: [four, two], online: true }, online))
    expect(info.action).toBe('2부부터 이어 재생')
    expect(info.title).toContain('재생 목록에 없는 부: 1, 3부')
    expect(info.quality).toBe('화질 모름')
  })
})

describe('해상도 이름', () => {
  it('모르면 null', () => {
    expect(resLabel(null, 1080)).toBeNull()
    expect(resLabel(1920, undefined)).toBeNull()
    expect(resLabel(0, 1080)).toBeNull()
    expect(resLabel()).toBeNull()
  })

  it('흔한 크기', () => {
    expect(resLabel(3840, 2160)).toBe('4K')
    expect(resLabel(2560, 1440)).toBe('1440p')
    expect(resLabel(1920, 1080)).toBe('1080p')
    expect(resLabel(1280, 720)).toBe('720p')
    expect(resLabel(854, 480)).toBe('480p')
    expect(resLabel(640, 360)).toBe('SD')
  })

  it('경계: 긴 변 3800·2500·1900·1260, 짧은 변 2100·1400·1000·700·470', () => {
    expect(resLabel(3800, 10)).toBe('4K')
    expect(resLabel(3799, 2099)).toBe('1440p')
    expect(resLabel(2100, 2100)).toBe('4K')
    expect(resLabel(2500, 10)).toBe('1440p')
    expect(resLabel(2499, 1399)).toBe('1080p')
    expect(resLabel(1400, 1400)).toBe('1440p')
    expect(resLabel(1900, 10)).toBe('1080p')
    expect(resLabel(1899, 999)).toBe('720p')
    expect(resLabel(1000, 1000)).toBe('1080p')
    expect(resLabel(1260, 10)).toBe('720p')
    expect(resLabel(1259, 699)).toBe('480p')
    expect(resLabel(700, 700)).toBe('720p')
    expect(resLabel(640, 470)).toBe('480p')
    expect(resLabel(640, 469)).toBe('SD')
  })

  it('세로 영상도 같은 이름', () => {
    expect(resLabel(2160, 3840)).toBe('4K')
    expect(resLabel(1080, 1920)).toBe('1080p')
    expect(resLabel(720, 1280)).toBe('720p')
    expect(resLabel(480, 854)).toBe('480p')
  })
})

describe('화질이 가장 좋은 파일', () => {
  it('없으면 null', () => {
    expect(bestFile([])).toBeNull()
  })

  it('화소 수 → 자막 → 크기 → 최근, 모두 같으면 앞의 것', () => {
    const hd = file('a.mp4', { width: 1920, height: 1080, size: 1 })
    const sd = file('b.mp4', { width: 1280, height: 720, size: 999, subs: 2, mtime: 99 })
    expect(bestFile([sd, hd])).toBe(hd)
    // 해상도를 모르는 파일은 0화소
    expect(bestFile([file('c.mp4', { size: 999 }), sd])).toBe(sd)

    const plain = file('d.mp4', { width: 1920, height: 1080, size: 5 })
    const subbed = file('e.mp4', { width: 1920, height: 1080, size: 1, subs: 1 })
    expect(bestFile([plain, subbed])).toBe(subbed)
    // 자막은 있고 없고만 본다 (1개 = 3개)
    const subbed3 = file('f.mp4', { width: 1920, height: 1080, size: 2, subs: 3 })
    expect(bestFile([subbed3, subbed])).toBe(subbed3)

    const big = file('g.mp4', { size: 10, mtime: 1 })
    const newer = file('h.mp4', { size: 9, mtime: 50 })
    expect(bestFile([newer, big])).toBe(big)
    const sameSizeNewer = file('i.mp4', { size: 10, mtime: 2 })
    expect(bestFile([big, sameSizeNewer])).toBe(sameSizeNewer)

    const twinA = file('j.mp4')
    const twinB = file('k.mp4')
    expect(bestFile([twinA, twinB])).toBe(twinA)
    expect(bestFile([twinB, twinA])).toBe(twinB)
  })
})

describe('이어서 재생 단추', () => {
  const online = (f: { root: string }) => f.root === 'on'
  const label = (id: string) => ({ on: '내장 (D:)', off: '외장 (E:)', off2: '백업 (F:)' })[id] ?? '?'
  const m = new Map<string, Owned>([
    ['A', { files: [file('a.mp4', { root: 'on' })], online: true }],
    ['B', { files: [file('b.mp4', { root: 'off' })], online: false }],
    ['C', { files: [file('c.mp4', { root: 'off2' }), file('c2.mp4', { root: 'off' })], online: false }],
  ])

  it('드라이브가 모두 빠졌으면 0편으로 끄고 빠진 드라이브 이름을 보인다', () => {
    const info = playAllInfo(['B', 'C'], m, online, label)
    expect(info).toMatchObject({ ids: [], playable: 0, disabled: true, label: '이어서 재생 (0편)' })
    expect(info.title).toContain('2편의 파일이 모두 빠진 드라이브')
    expect(info.title).toContain('연결 안 됨: 외장 (E:), 백업 (F:)')
  })

  it('재생할 수 있는 편 수를 보이고 빠진 편은 설명에 적는다', () => {
    const info = playAllInfo(['B', 'A', 'C'], m, online, label)
    expect(info).toMatchObject({ ids: [m.get('A')!.files[0].id], playable: 1, disabled: false, label: '이어서 재생 (1편)' })
    expect(info.title).toContain('드라이브가 빠진 2편은 뺍니다 (연결 안 됨: 외장 (E:), 백업 (F:))')
    expect(playAllInfo(['A'], m, online, label).title).not.toContain('뺍니다')
  })

  it('목록이 비면 끈다', () => {
    expect(playAllInfo([], m, online, label)).toMatchObject({ disabled: true, playable: 0, title: '목록에 작품이 없습니다' })
  })
})

describe('이어서 재생 목록', () => {
  const owned = (files: Parameters<typeof file>[1][]): Owned => ({ files: files.map((p, i) => file(`x${i}.mp4`, p)), online: true })

  it('작품 순서대로, 작품 안에서는 분할 순서대로, 같은 분할은 화질이 가장 좋은 것', () => {
    const a = owned([
      { root: 'on', part: 2, size: 1 },
      { root: 'on', part: 1, size: 1 },
      { root: 'on', part: 1, size: 5 },
    ])
    const b = owned([{ root: 'on', part: null }])
    const m = new Map([
      ['A', a],
      ['B', b],
    ])
    const online = (f: { root: string }) => f.root === 'on'
    expect(playlistIds(['B', 'A'], m, online)).toEqual([b.files[0].id, a.files[2].id, a.files[0].id])
    // 없는 품번은 건너뛴다
    expect(playlistIds(['Z', 'B'], m, online)).toEqual([b.files[0].id])
  })

  it('분할 번호가 없으면 0번 (1번보다 앞)', () => {
    const a = owned([
      { root: 'on', part: 1 },
      { root: 'on', part: null },
    ])
    expect(playlistIds(['A'], new Map([['A', a]]), () => true)).toEqual([a.files[1].id, a.files[0].id])
  })

  it('연결된 드라이브의 것만, keep이 있으면 그것만', () => {
    const a = owned([
      { root: 'off', part: 1, size: 9 },
      { root: 'on', part: 1, size: 1 },
      { root: 'off', part: 2 },
    ])
    const m = new Map([['A', a]])
    const online = (f: { root: string }) => f.root === 'on'
    // 더 좋은 파일이 빠진 드라이브에 있으면 연결된 것으로, 분할 2는 모두 빠져 있어 없다
    expect(playlistIds(['A'], m, online)).toEqual([a.files[1].id])
    expect(playlistIds(['A'], m, () => true)).toEqual([a.files[0].id, a.files[2].id])
    expect(
      playlistIds(
        ['A'],
        m,
        () => true,
        (f) => f.size !== 9,
      ),
    ).toEqual([a.files[1].id, a.files[2].id])
    expect(playlistIds(['A'], m, online, (f) => f.size === 9)).toEqual([])
  })
})

describe('평점·카드·새로 들어옴', () => {
  it('작품 데이터에 없는 품번의 빈 요약', () => {
    expect(emptySummary('FC2-PPV-1')).toStrictEqual({ id: null, code: 'FC2-PPV-1', cid: null, titleJa: null, titleEn: null, titleKo: null, date: null, actresses: [] })
    // 부를 때마다 새 값
    expect(emptySummary('A')).not.toBe(emptySummary('A'))
  })

  it('작품의 평점은 파일 중 가장 높은 것', () => {
    expect(workRating(undefined)).toBe(0)
    expect(workRating({ files: [file('a.mp4')], online: true })).toBe(0)
    expect(workRating({ files: [file('aㅁㅁ.mp4'), file('ㅁㅁㅁb.mp4'), file('c.mp4')], online: false })).toBe(3)
  })

  it('표지 카드로 보일 작품', () => {
    expect(isCardWork('FC2-PPV-1234567', { files: [file('a.mp4', { kind: 'outside' })], online: true })).toBe(false)
    expect(isCardWork('FC2-PPV-1234567', { files: [file('a.mp4', { kind: 'catalog' })], online: true })).toBe(true)
    expect(isCardWork('SSIS-001', { files: [file('a.mp4', { kind: 'outside' })], online: true })).toBe(true)
  })

  it('처음 본 때가 0이면 새로 들어온 것이 아니다', () => {
    expect(isFresh(file('a.mp4', { firstSeen: 0 }), 1000, 5000)).toBe(false)
    expect(isFresh(file('a.mp4'), 1000, 5000)).toBe(false)
    expect(isFresh(file('a.mp4', { firstSeen: 4001 }), 1000, 5000)).toBe(true)
    expect(isFresh(file('a.mp4', { firstSeen: 4000 }), 1000, 5000)).toBe(false)
  })
})

describe('길이', () => {
  it('초 → m:ss, 한 시간 넘으면 h:mm:ss', () => {
    for (const v of [null, undefined, 0, Number.NaN, Number.POSITIVE_INFINITY]) expect(formatDuration(v)).toBe('')
    expect(formatDuration(5)).toBe('0:05')
    expect(formatDuration(59.4)).toBe('0:59')
    expect(formatDuration(59.5)).toBe('1:00')
    expect(formatDuration(61)).toBe('1:01')
    expect(formatDuration(3599)).toBe('59:59')
    expect(formatDuration(3600)).toBe('1:00:00')
    expect(formatDuration(3723)).toBe('1:02:03')
    expect(formatDuration(36000)).toBe('10:00:00')
  })
})

describe('파일 위치', () => {
  it('영상 폴더 이름 › 폴더들 (DVD는 그 DVD 폴더가 있는 곳)', () => {
    const roots = rootMap(root('r1', { label: 'My Book (E:)' }))
    expect(placeOf(file('a.mp4', { root: 'r1', dir: '배우\\미카미 유아' }), roots)).toBe('My Book (E:) › 배우 › 미카미 유아')
    expect(placeOf(file('a.mp4', { root: 'r1', dir: '' }), roots)).toBe('My Book (E:)')
    expect(placeOf(file('a.mp4', { root: 'r1', dir: 'a\\\\b\\' }), roots)).toBe('My Book (E:) › a › b')
    expect(placeOf(file('DVD1', { root: 'r1', dir: '모음\\DVD1\\VIDEO_TS', dvd: true }), roots)).toBe('My Book (E:) › 모음')
    expect(placeOf(file('a.mp4', { root: 'gone', dir: 'x' }), roots)).toBe('? › x')
  })

  it('영상 폴더 안의 폴더 이름 (옮길 곳·중복 정리 자리·배우 폴더가 함께 쓴다)', () => {
    const roots = rootMap(root('r1', { label: 'My Book (E:)' }))
    expect(placeLabel(roots, 'r1', '배우\\미카미 유아')).toBe('My Book (E:) › 배우 › 미카미 유아')
    expect(placeLabel(roots, 'r1', '')).toBe('My Book (E:)')
    // 빈 조각은 뺀다
    expect(placeLabel(roots, 'r1', '\\a\\\\b\\')).toBe('My Book (E:) › a › b')
    expect(placeLabel(roots, 'nope', 'x\\y')).toBe('? › x › y')
    expect(placeLabel(new Map(), 'r1', '')).toBe('?')
  })
})

describe('이름 바꾸기 알림', () => {
  it('있는 것만 적고, 실패는 첫 까닭만', () => {
    expect(renameSummary({ linked: 3, renamed: 0, kept: 0, failed: [] })).toBe('연결 3개')
    expect(renameSummary({ linked: 0, renamed: 0, kept: 0, failed: [] })).toBe('연결 0개')
    expect(
      renameSummary({
        linked: 4,
        renamed: 2,
        kept: 1,
        failed: [
          { name: 'a', reason: '쓰는 중' },
          { name: 'b', reason: '없음' },
        ],
      }),
    ).toBe('연결 4개 · 이름 고침 2개 · 이름 그대로 1개 · 실패 2개: 쓰는 중')
  })
})

describe('자막 만들기 알림', () => {
  const none: SubtitleSkips = { hasSubs: 0, dvd: 0, offline: 0, missing: 0, unsupported: 0, overLimit: 0 }
  const result = (status: SubtitleSendResult['status'], sent: number, skipped: Partial<SubtitleSkips> = {}): SubtitleSendResult => ({
    status,
    sent,
    skipped: { ...none, ...skipped },
  })

  it('상태마다', () => {
    expect(subtitleSummary(result('none', 0))).toBe('보낼 파일이 없습니다')
    expect(subtitleSummary(result('queued', 3))).toBe('AutoSubtitle 대기열에 3개를 넣었습니다. 쉬고 있었으면 바로 시작하고, 작업 중이면 이어서 합니다')
    expect(subtitleSummary(result('started', 2))).toBe('AutoSubtitle을 켜고 2개를 넣었습니다. 쉬고 있었으면 바로 시작하고, 작업 중이면 이어서 합니다')
    // 띄웠는데 아직 뜨는 중도 같은 글
    expect(subtitleSummary(result('starting', 2))).toBe(subtitleSummary(result('started', 2)))
  })

  it('뺀 것은 있는 것만 정해진 순서로', () => {
    expect(subtitleSummary(result('none', 0, { dvd: 1, hasSubs: 2 }))).toBe('보낼 파일이 없습니다 (뺀 것: 자막 있음 2 · DVD 1)')
    expect(subtitleSummary(result('queued', 1, { overLimit: 5, unsupported: 4, missing: 3, offline: 2, dvd: 1, hasSubs: 6 }))).toBe(
      `AutoSubtitle 대기열에 1개를 넣었습니다. 쉬고 있었으면 바로 시작하고, 작업 중이면 이어서 합니다 (뺀 것: 자막 있음 6 · DVD 1 · 드라이브 빠짐 2 · 파일 없음 3 · AutoSubtitle이 받지 않는 형식 4 · 한 번에 ${MAX_SUBTITLE_SEND}개 넘음 5)`,
    )
  })

  it('보내기 전에 묻는 글: 한 번에 보내는 수를 넘을 때만 앞의 것만 보낸다고 적는다', () => {
    const tail = [
      '',
      '· AutoSubtitle 창이 없으면 켭니다. 쉬고 있으면 바로 작업을 시작하고, 이미 작업 중이면 이어서 합니다. 자막은 AutoSubtitle의 지금 설정(번역 엔진 등)으로 만듭니다.',
      '· 자막을 만드는 동안 CoverViewer의 제목 번역은 쉽니다 (그래픽 메모리가 겹치지 않게). 끝나면 이어서 합니다.',
    ]
    expect(subtitleConfirmText(5)).toBe(['자막 없는 영상 5개를 AutoSubtitle 대기열로 보낼까요?', ...tail].join('\n'))
    expect(subtitleConfirmText(MAX_SUBTITLE_SEND)).toBe([`자막 없는 영상 ${MAX_SUBTITLE_SEND}개를 AutoSubtitle 대기열로 보낼까요?`, ...tail].join('\n'))
    const over = 1234
    expect(subtitleConfirmText(over)).toBe(
      [
        `자막 없는 영상 ${over.toLocaleString()}개를 AutoSubtitle 대기열로 보낼까요?`,
        `한 번에 ${MAX_SUBTITLE_SEND}개까지라 지금 목록 순서대로 앞의 ${MAX_SUBTITLE_SEND}개만 보냅니다.`,
        ...tail,
      ].join('\n'),
    )
    expect(subtitleConfirmText(MAX_SUBTITLE_SEND + 1).split('\n')[1]).toBe(`한 번에 ${MAX_SUBTITLE_SEND}개까지라 지금 목록 순서대로 앞의 ${MAX_SUBTITLE_SEND}개만 보냅니다.`)
  })
})
