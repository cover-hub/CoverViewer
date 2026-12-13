// 옮기기 창의 순수 도우미 (moveHelpers.ts): 옮길 곳 비교·이름, 새 폴더 이름, 남은 시간, 확인 창의 글, main에 보낼 요청.
// 원본을 지우는 옮기기는 요청의 cross에 있는 파일만 하므로, cross는 화면이 확인한 옮길 파일 중 다른 드라이브인 것만이어야 한다.
import { describe, expect, it } from 'vitest'
import { MAX_MOVE_FAVORITES } from '@shared/types'
import type { MovePlan, MovePlanItem } from '@shared/videoTypes'
import {
  badName,
  destLabel,
  etaText,
  favoriteBlocked,
  favoriteLabel,
  isFavorite,
  moveConfirmText,
  moveRequest,
  parentDir,
  pinFavorite,
  sameDest,
  undoConfirmText,
  unpinFavorite,
  usableItems,
} from '../../src/renderer/src/moveHelpers'
import { root, rootMap } from './viewFixture'

const GB = 1024 ** 3

const item = (id: string, p: Partial<MovePlanItem> = {}): MovePlanItem => ({
  id,
  name: `${id}.mp4`,
  size: GB,
  subs: 0,
  sharedSubs: 0,
  cross: false,
  torrent: false,
  skip: null,
  ...p,
})

const plan = (items: MovePlanItem[]): MovePlan => ({
  target: 'E:\\배우',
  create: false,
  items,
  count: items.length,
  bytes: 0,
  copyBytes: 0,
  free: null,
  reserve: 10 * GB,
  short: false,
  notes: [],
})

const roots = rootMap(root('r1', { label: 'My Book (E:)' }))

describe('옮길 곳', () => {
  it('위 폴더', () => {
    expect(parentDir('배우\\미카미 유아\\2024')).toBe('배우\\미카미 유아')
    expect(parentDir('배우')).toBe('')
    expect(parentDir('')).toBe('')
    expect(parentDir('a\\')).toBe('a')
  })

  it('같은 옮길 곳: 영상 폴더가 같고 경로는 대소문자 무시', () => {
    expect(sameDest({ root: 'r1', dir: 'Actor\\A' }, { root: 'r1', dir: 'actor\\a' })).toBe(true)
    expect(sameDest({ root: 'r1', dir: '' }, { root: 'r1', dir: '' })).toBe(true)
    expect(sameDest({ root: 'r1', dir: 'a' }, { root: 'r2', dir: 'a' })).toBe(false)
    expect(sameDest({ root: 'r1', dir: 'a' }, { root: 'r1', dir: 'a\\b' })).toBe(false)
    expect(sameDest(null, { root: 'r1', dir: '' })).toBe(false)
    expect(sameDest({ root: 'r1', dir: '' }, null)).toBe(false)
    expect(sameDest(null, null)).toBe(false)
  })

  it('이름: 영상 폴더 이름 › 폴더들', () => {
    expect(destLabel({ root: 'r1', dir: '배우\\미카미 유아' }, roots)).toBe('My Book (E:) › 배우 › 미카미 유아')
    expect(destLabel({ root: 'r1', dir: '' }, roots)).toBe('My Book (E:)')
    expect(destLabel({ root: 'r1', dir: 'a\\\\b\\' }, roots)).toBe('My Book (E:) › a › b')
    expect(destLabel({ root: 'gone', dir: 'x' }, roots)).toBe('? › x')
  })
})

describe('자주 쓰는 폴더', () => {
  const list = rootMap(
    root('r1', { label: 'My Book (E:)', rules: { 백업: 'skip', 'Actor/Hidden': 'skip', 서양: 'nocode' } }),
    root('r2', { label: 'Elements (F:)', online: false }),
  )
  const fav = (rootId: string, dir: string, label = '') => ({ root: rootId, dir, label })

  it('고를 수 있는 곳: 연결된 영상 폴더 안 (품번 없는 폴더 규칙은 막지 않는다. 계획이 알린다)', () => {
    expect(favoriteBlocked(fav('r1', '배우\\미카미 유아'), list)).toBeNull()
    expect(favoriteBlocked(fav('r1', ''), list)).toBeNull()
    expect(favoriteBlocked(fav('r1', '서양\\새 폴더'), list)).toBeNull()
  })

  it('고를 수 없는 곳과 그 까닭: 뺀 영상 폴더·빠진 드라이브·훑지 않음 (위 폴더까지, 대소문자 무시)·쓸 수 없는 이름', () => {
    expect(favoriteBlocked(fav('gone', '배우'), list)).toEqual({ tag: '뺀 영상 폴더', why: '등록한 영상 폴더가 아닙니다 (폴더 관리에서 뺐습니다)' })
    expect(favoriteBlocked(fav('r2', '배우'), list)).toEqual({ tag: '연결 안 됨', why: 'Elements (F:)이(가) 연결돼 있지 않습니다' })
    const SKIP = { tag: '훑지 않음', why: '"훑지 않음" 폴더라 옮기면 목록에서 사라집니다' }
    expect(favoriteBlocked(fav('r1', '백업'), list)).toEqual(SKIP)
    expect(favoriteBlocked(fav('r1', '백업\\2024'), list)).toEqual(SKIP)
    expect(favoriteBlocked(fav('r1', 'Actor\\Hidden\\sub'), list)).toEqual(SKIP)
    expect(favoriteBlocked(fav('r1', 'actor\\HIDDEN'), list)).toEqual(SKIP)
    expect(favoriteBlocked(fav('r1', 'Actor\\Hidden2'), list)).toBeNull()
    expect(favoriteBlocked(fav('r1', '배우\\a?b'), list)).toEqual({ tag: '쓸 수 없는 이름', why: '폴더 이름으로 쓸 수 없는 글자가 있습니다' })
    // 영상 폴더 맨 위가 훑지 않음이면 어디든 안 된다
    expect(favoriteBlocked(fav('r3', '배우'), rootMap(root('r3', { rules: { '': 'skip' } })))).toEqual(SKIP)
  })

  it('이름: 영상 폴더가 있으면 지금 이름, 뺐으면 고정할 때의 이름', () => {
    expect(favoriteLabel(fav('r1', '배우\\미카미 유아', '옛 이름'), list)).toBe('My Book (E:) › 배우 › 미카미 유아')
    expect(favoriteLabel(fav('gone', '배우', 'Old (G:)'), list)).toBe('Old (G:) › 배우')
    expect(favoriteLabel(fav('gone', '', ''), list)).toBe('?')
  })

  it('고정·빼기: 같은 곳(경로 대소문자 무시)은 하나만, 꽉 차면 null', () => {
    const one = pinFavorite([], { root: 'r1', dir: '배우' }, 'My Book (E:)')!
    expect(one).toEqual([fav('r1', '배우', 'My Book (E:)')])
    expect(isFavorite(one, { root: 'r1', dir: '배우' })).toBe(true)
    expect(isFavorite(one, null)).toBe(false)
    expect(pinFavorite(one, { root: 'r1', dir: '배우' }, 'x')).toBe(one)
    expect(isFavorite(one, { root: 'r2', dir: '배우' })).toBe(false)
    expect(unpinFavorite(one, { root: 'r1', dir: '배우' })).toEqual([])
    const full = Array.from({ length: MAX_MOVE_FAVORITES }, (_, i) => fav('r1', `f${i}`))
    expect(pinFavorite(full, { root: 'r1', dir: 'new' }, '')).toBeNull()
    expect(pinFavorite(full, { root: 'r1', dir: 'F3' }, '')).toBe(full)
    expect(unpinFavorite(full, { root: 'r1', dir: 'F3' })).toHaveLength(MAX_MOVE_FAVORITES - 1)
  })
})

describe('새 폴더 이름', () => {
  it('윈도우가 받지 않는 이름은 거른다', () => {
    for (const s of ['', '   ', 'a<b', 'a>b', 'a:b', 'a"b', 'a/b', 'a\\b', 'a|b', 'a?b', 'a*b', 'name.', 'name ', '.', '..']) expect(badName(s)).toBe(true)
  })

  it('나머지는 된다 (main이 다시 확인한다)', () => {
    for (const s of ['배우', '미카미 유아', '.hidden', ' 앞 빈칸', 'a.b', '2024-01']) expect(badName(s)).toBe(false)
  })
})

describe('남은 시간', () => {
  // 분으로 반올림한 뒤 시간·분으로 나눈다 (소유자 결정 2026-10-12: 7199초가 "약 1시간 60분"이던 것을 "약 2시간"으로)
  const cases: [number, string][] = [
    [0, '1분 안'],
    [59.9, '1분 안'],
    [60, '약 1분'],
    [89, '약 1분'],
    [90, '약 2분'],
    [149, '약 2분'],
    [150, '약 3분'],
    [3569, '약 59분'],
    [3570, '약 1시간'],
    [3599, '약 1시간'],
    [3600, '약 1시간'],
    [3629, '약 1시간'],
    [3630, '약 1시간 1분'],
    [5400, '약 1시간 30분'],
    [5429, '약 1시간 30분'],
    [7169, '약 1시간 59분'],
    [7170, '약 2시간'],
    [7199, '약 2시간'],
    [7200, '약 2시간'],
    [7229, '약 2시간'],
    [7230, '약 2시간 1분'],
    [86_399, '약 24시간'],
    [90_000, '약 25시간'],
  ]
  it.each(cases)('%s초 → %s', (sec, text) => {
    expect(etaText(sec)).toBe(text)
  })

  it('60분이나 60으로 나머지가 나오는 글이 없다', () => {
    for (let sec = 0; sec <= 40_000; sec += 7) expect(etaText(sec), String(sec)).not.toMatch(/(^|[^0-9])60분|시간 0분/)
  })

  it('길수록 짧아지지 않는다 (분 단위가 줄지 않는다)', () => {
    const minutes = (t: string) => {
      const h = /(\d+)시간/.exec(t)?.[1]
      const m = /(\d+)분/.exec(t)?.[1]
      return t === '1분 안' ? 0 : Number(h ?? 0) * 60 + Number(m ?? 0)
    }
    let last = 0
    for (let sec = 0; sec <= 40_000; sec += 13) {
      const now = minutes(etaText(sec))
      expect(now, String(sec)).toBeGreaterThanOrEqual(last)
      last = now
    }
  })
})

describe('옮길 파일과 요청', () => {
  const items = [
    item('same'),
    item('cross', { cross: true }),
    item('skipCross', { cross: true, skip: '같은 이름이 있습니다' }),
    item('seedCross', { cross: true, torrent: true }),
    item('seed', { torrent: true }),
    item('skip', { skip: 'DVD' }),
  ]

  it('계획이 없으면 없음, 건너뛸 것은 빼고 토렌트 폴더 파일은 고른 때만', () => {
    expect(usableItems(null, true)).toEqual([])
    expect(usableItems(plan(items), false).map((i) => i.id)).toEqual(['same', 'cross'])
    expect(usableItems(plan(items), true).map((i) => i.id)).toEqual(['same', 'cross', 'seedCross', 'seed'])
  })

  it('추가 확인 끔은 토렌트 파일을 포함하되 건너뛸 파일과 원본 지우기 허용 목록은 유지한다', () => {
    const usable = usableItems(plan(items), false, false)
    expect(usable.map((i) => i.id)).toEqual(['same', 'cross', 'seedCross', 'seed'])
    expect(moveRequest(usable, { root: 'r1', dir: '배우' }, false)).toStrictEqual({
      ids: ['same', 'cross', 'seedCross', 'seed'],
      cross: ['cross', 'seedCross'],
      root: 'r1',
      dir: '배우',
      torrentOk: false,
    })
  })

  it('cross는 옮길 파일 중 다른 드라이브인 것만 (건너뛸 것·고르지 않은 토렌트 파일은 넣지 않는다)', () => {
    const dest = { root: 'r1', dir: '배우' }
    expect(moveRequest(usableItems(plan(items), false), dest, false)).toStrictEqual({ ids: ['same', 'cross'], cross: ['cross'], root: 'r1', dir: '배우', torrentOk: false })
    const withSeed = moveRequest(usableItems(plan(items), true), dest, true)
    expect(withSeed).toStrictEqual({ ids: ['same', 'cross', 'seedCross', 'seed'], cross: ['cross', 'seedCross'], root: 'r1', dir: '배우', torrentOk: true })
    // 보내는 열쇠 순서도 그대로
    expect(Object.keys(withSeed)).toEqual(['ids', 'cross', 'root', 'dir', 'torrentOk'])
    expect(moveRequest([], { root: 'r1', dir: '' }, false)).toStrictEqual({ ids: [], cross: [], root: 'r1', dir: '', torrentOk: false })
  })
})

describe('확인 창의 글', () => {
  const dest = { root: 'r1', dir: '배우\\미카미 유아' }
  const CROSS_TAIL = '복사하는 동안 취소하면 원본은 그대로 두고 복사본만 지웁니다.'
  const TORRENT = '주의: qBittorrent 저장 폴더의 파일을 옮깁니다. 공유 중이면 qBittorrent에서 파일 없음 오류가 납니다.'

  it('같은 드라이브만', () => {
    expect(moveConfirmText([item('a'), item('b')], dest, roots)).toBe('2개를 My Book (E:) › 배우 › 미카미 유아(으)로 옮길까요?')
  })

  it('다른 드라이브는 수와 크기(그 파일들만)를 알린다', () => {
    const text = moveConfirmText([item('a', { size: 5 * GB }), item('b', { cross: true, size: 2 * GB }), item('c', { cross: true, size: GB })], dest, roots)
    expect(text).toBe(
      [
        '3개를 My Book (E:) › 배우 › 미카미 유아(으)로 옮길까요?',
        '',
        '다른 드라이브 2개 (3.00 GB): 복사하고 끝까지 비교해 같을 때만 원본을 지웁니다. 원본은 휴지통에 들어가지 않습니다.',
        CROSS_TAIL,
      ].join('\n'),
    )
  })

  it('토렌트 폴더 파일 주의는 맨 뒤', () => {
    expect(moveConfirmText([item('a', { torrent: true })], { root: 'r1', dir: '' }, roots)).toBe(['1개를 My Book (E:)(으)로 옮길까요?', '', TORRENT].join('\n'))
    expect(moveConfirmText([item('a', { torrent: true, cross: true, size: 512 })], { root: 'gone', dir: 'x' }, roots)).toBe(
      [
        '1개를 ? › x(으)로 옮길까요?',
        '',
        '다른 드라이브 1개 (512 B): 복사하고 끝까지 비교해 같을 때만 원본을 지웁니다. 원본은 휴지통에 들어가지 않습니다.',
        CROSS_TAIL,
        '',
        TORRENT,
      ].join('\n'),
    )
  })

  it('되돌리기', () => {
    expect(undoConfirmText(3)).toBe(
      '옮긴 3개를 원래 폴더로 되돌릴까요?\n\n같은 길로 되돌립니다: 같은 드라이브는 이름 바꾸기, 다른 드라이브는 다시 복사해 끝까지 비교한 뒤 지금 자리의 파일을 지웁니다.\n원래 자리에 같은 이름의 파일이 있거나 옮긴 뒤 이름을 바꾼 파일은 되돌리지 않습니다.',
    )
  })
})
