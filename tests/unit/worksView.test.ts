// 내 영상 › 작품 탭의 거르기·순서·센 수 (worksView.ts).
import { describe, expect, it } from 'vitest'
import type { WorkSummary } from '@shared/types'
import type { PlayEntry, VideoFile } from '@shared/videoTypes'
import type { Owned } from '../../src/renderer/src/videoFormat'
import type { SortDir } from '../../src/renderer/src/sortView'
import {
  cleanShowsKey,
  firstSeenOf,
  folderWorks,
  isLowRes,
  isNew,
  noSubs,
  parseShows,
  rateMatch,
  showsKey,
  toggleShow,
  WORKS_DEFAULT_DIR,
  worksCounts,
  worksView,
  type WorksContext,
  type WorksOptions,
  type WorksSort,
} from '../../src/renderer/src/worksView'
import { file } from './viewFixture'

const DAY = 24 * 3600_000
const now = Date.now()

const owned = (code: string, files: Partial<VideoFile>[], online = true): [string, Owned] => [
  code,
  { files: files.map((p, i) => file(`${code}-${i}.mp4`, { code, ...p })), online },
]
const summary = (code: string, p: Partial<WorkSummary> = {}): WorkSummary => ({
  id: 1,
  code,
  cid: null,
  titleJa: null,
  titleEn: null,
  titleKo: null,
  date: null,
  actresses: [],
  ...p,
})
const play = (at: number): PlayEntry => ({ at, count: 1 })

describe('작품 탭 도우미', () => {
  it('평점 거르기', () => {
    expect([0, 1, 4].map((r) => rateMatch('any', r))).toEqual([true, true, true])
    expect([0, 1, 4].map((r) => rateMatch('rated', r))).toEqual([false, true, true])
    expect([0, 1, 4].map((r) => rateMatch('none', r))).toEqual([true, false, false])
    expect([0, 3, 4].map((r) => rateMatch('3', r))).toEqual([false, true, false])
  })

  it('자막 없음: DVD는 빼고 보고, DVD뿐이면 아니다', () => {
    const o = (files: Partial<VideoFile>[]) => ({ files: files.map((p) => file('a.mp4', p)), online: true })
    expect(noSubs(o([{ subs: 0 }]))).toBe(true)
    expect(noSubs(o([{ subs: 0 }, { subs: 1 }]))).toBe(false)
    expect(noSubs(o([{ subs: 0 }, { dvd: true, subs: 2 }]))).toBe(true)
    expect(noSubs(o([{ dvd: true }]))).toBe(false)
  })

  it('화질 낮음: 가장 좋은 파일도 720p 이하일 때만, 해상도를 모르면 아니다', () => {
    const o = (files: Partial<VideoFile>[]) => ({ files: files.map((p) => file('a.mp4', p)), online: true })
    expect(isLowRes(o([{ width: 1280, height: 720 }]))).toBe(true)
    expect(isLowRes(o([{ width: 640, height: 480 }]))).toBe(true)
    expect(isLowRes(o([{ width: 320, height: 240 }]))).toBe(true)
    expect(isLowRes(o([{ width: 1920, height: 1080 }]))).toBe(false)
    // 같은 작품의 다른 파일이 1080p면 가장 좋은 것이 1080p라 낮지 않다
    expect(
      isLowRes(
        o([
          { width: 1280, height: 720 },
          { width: 1920, height: 1080 },
        ]),
      ),
    ).toBe(false)
    // 읽지 못한 파일이 섞여도 읽은 것 중 가장 좋은 것으로 본다
    expect(isLowRes(o([{ width: 1280, height: 720 }, {}]))).toBe(true)
    expect(isLowRes(o([{}]))).toBe(false)
    // 세로 영상도 같은 이름
    expect(isLowRes(o([{ width: 720, height: 1280 }]))).toBe(true)
  })

  it('새로 들어옴(일주일)과 처음 본 때', () => {
    expect(isNew({ files: [file('a.mp4', { firstSeen: now - DAY })], online: true })).toBe(true)
    expect(isNew({ files: [file('a.mp4', { firstSeen: now - 8 * DAY }), file('b.mp4', { firstSeen: 0 })], online: true })).toBe(false)
    expect(firstSeenOf({ files: [file('a.mp4', { firstSeen: 5 }), file('b.mp4'), file('c.mp4', { firstSeen: 9 })], online: true })).toBe(9)
    expect(firstSeenOf({ files: [file('a.mp4')], online: true })).toBe(0)
  })
})

describe('작품 탭의 거르기와 순서', () => {
  const m = new Map([
    owned('ABC-2', [{ mtime: 30, size: 5, firstSeen: now - 2 * DAY, subs: 1 }]),
    owned('ABC-10', [{ mtime: 10, size: 50, name: 'ABC-10ㅁㅁ.mp4' }], false),
    owned('XYZ-1', [
      { mtime: 20, size: 7, firstSeen: now - DAY, name: 'XYZ-1ㅁㅁㅁ.mp4' },
      { mtime: 40, size: 1, name: '내 파일 이름.mp4' },
    ]),
    owned('DUP-1', [
      { mtime: 5, size: 9 },
      { mtime: 6, size: 9 },
    ]),
  ])
  const codes = [...m.keys()]
  const ctx: WorksContext = {
    summaries: new Map([
      ['ABC-2', summary('ABC-2', { titleJa: '日本語タイトル', date: '2020-01-01', actresses: [{ id: 1, name: '三上悠亜', ko: '미카미 유아' }] })],
      ['ABC-10', summary('ABC-10', { titleEn: 'English Title', date: '2021-05-05' })],
      ['XYZ-1', summary('XYZ-1', { date: '2020-01-01' })],
    ]),
    koTitles: new Map([['XYZ-1', '번역한 제목']]),
    played: new Map([
      ['ABC-10', play(100)],
      ['DUP-1', play(200)],
    ]),
    isDup: (o) => o.files.length > 1 && o.files[0].code === 'DUP-1',
  }
  const view = (p: Partial<WorksOptions>) => worksView(codes, m, { show: [], rate: 'any', filter: '', sort: 'added', dir: WORKS_DEFAULT_DIR[p.sort ?? 'added'], ...p }, ctx)

  it('센 수', () => {
    const c = worksCounts(codes, m, ctx.played, ctx.isDup)
    expect({ ...c, rating: [...c.rating] }).toEqual({
      all: 4,
      new: 2,
      unplayed: 2,
      unrated: 1,
      nosub: 3,
      lowres: 0,
      online: 3,
      offline: 1,
      dup: 1,
      rating: [
        ['any', 4],
        ['rated', 2],
        ['4', 0],
        ['3', 1],
        ['2', 1],
        ['1', 0],
        ['none', 2],
      ],
      files: 6,
      bytes: 81,
    })
  })

  it('보기마다', () => {
    expect(view({ show: ['new'] })).toEqual(['XYZ-1', 'ABC-2'])
    expect(view({ show: ['unplayed'] })).toEqual(['XYZ-1', 'ABC-2'])
    // 재생했지만 평점이 없는 것 (평점을 매긴 ABC-10, 재생하지 않은 ABC-2는 아니다)
    expect(view({ show: ['unrated'] })).toEqual(['DUP-1'])
    expect(view({ show: ['nosub'] })).toEqual(['XYZ-1', 'ABC-10', 'DUP-1'])
    expect(view({ show: ['online'] })).toEqual(['XYZ-1', 'ABC-2', 'DUP-1'])
    expect(view({ show: ['offline'] })).toEqual(['ABC-10'])
    expect(view({ show: ['dup'] })).toEqual(['DUP-1'])
    expect(view({ rate: 'rated' })).toEqual(['XYZ-1', 'ABC-10'])
    expect(view({ rate: '2' })).toEqual(['ABC-10'])
    expect(view({ show: ['online'], rate: 'none' })).toEqual(['ABC-2', 'DUP-1'])
  })

  it('서로 다른 종류의 보기 조건은 함께(모두 맞는 것만) 걸린다', () => {
    expect(view({ show: ['unplayed', 'online'] })).toEqual(['XYZ-1', 'ABC-2'])
    expect(view({ show: ['nosub', 'online'] })).toEqual(['XYZ-1', 'DUP-1'])
    expect(view({ show: ['unplayed', 'nosub', 'online'] })).toEqual(['XYZ-1'])
    expect(view({ show: ['unplayed', 'online'], rate: 'none' })).toEqual(['ABC-2'])
    expect(view({ show: ['nosub', 'offline'] })).toEqual(['ABC-10'])
  })

  it('보기 단추: 다른 종류는 더하고, 같은 종류(연결됨·드라이브 빠짐)는 바꾸고, 켠 것은 끄고, 전체는 모두 푼다', () => {
    // 연결됨을 고른 뒤 재생 안 한 것만을 눌러도 연결됨이 풀리지 않는다
    const a = toggleShow(['online'], 'unplayed')
    expect(a).toEqual(['unplayed', 'online'])
    expect(toggleShow(a, 'offline')).toEqual(['unplayed', 'offline'])
    expect(toggleShow(a, 'unplayed')).toEqual(['online'])
    // 재생 안 한 것과 평점 밀린 것은 함께 맞을 수 없다
    expect(toggleShow(a, 'unrated')).toEqual(['unrated', 'online'])
    expect(toggleShow(a, 'all')).toEqual([])
    expect(toggleShow([], 'dup')).toEqual(['dup'])
  })

  it('기억한 보기: 예전 판의 한 가지 보기도 읽고, 모르는 조건이면 기본값', () => {
    expect(parseShows('all')).toEqual([])
    expect(parseShows('online')).toEqual(['online'])
    expect(parseShows('online+unplayed')).toEqual(['unplayed', 'online'])
    // 같은 종류가 둘이면 앞의 것 하나만
    expect(parseShows('offline+online')).toEqual(['offline'])
    expect(parseShows('online+bogus')).toBeNull()
    expect(parseShows('')).toBeNull()
    expect(parseShows(3)).toBeNull()
    expect(showsKey([])).toBe('all')
    expect(showsKey(['unplayed', 'online'])).toBe('unplayed+online')
    expect(cleanShowsKey('online+unplayed')).toBe('unplayed+online')
    expect(cleanShowsKey('lowres')).toBe('lowres')
    expect(cleanShowsKey('x')).toBeNull()
  })

  it('고른 것을 주면 단추의 수는 그 단추를 눌렀을 때 보일 수', () => {
    const c = worksCounts(codes, m, ctx.played, ctx.isDup, { show: ['online'], rate: 'any' })
    expect({ all: c.all, new: c.new, unplayed: c.unplayed, nosub: c.nosub, lowres: c.lowres, online: c.online, offline: c.offline, dup: c.dup }).toEqual({
      all: 4,
      new: 2,
      unplayed: 2,
      nosub: 2,
      lowres: 0,
      online: 3,
      // 같은 종류는 바꿔 끼운 수
      offline: 1,
      dup: 1,
    })
    expect([...c.rating]).toEqual([
      ['any', 3],
      ['rated', 1],
      ['4', 0],
      ['3', 1],
      ['2', 0],
      ['1', 0],
      ['none', 2],
    ])
    const none = worksCounts(codes, m, ctx.played, ctx.isDup, { show: ['online'], rate: 'none' })
    expect([none.all, none.unplayed, none.online]).toEqual([2, 1, 2])
  })

  it('찾는 글자: 품번·제목·번역한 제목·배우 이름(한글 포함)·파일 이름, 대소문자·앞뒤 빈칸 무시', () => {
    expect(view({ filter: 'abc' })).toEqual(['ABC-2', 'ABC-10'])
    expect(view({ filter: '  english ' })).toEqual(['ABC-10'])
    expect(view({ filter: 'タイトル' })).toEqual(['ABC-2'])
    expect(view({ filter: '번역한' })).toEqual(['XYZ-1'])
    expect(view({ filter: '三上' })).toEqual(['ABC-2'])
    expect(view({ filter: '미카미' })).toEqual(['ABC-2'])
    expect(view({ filter: '내 파일' })).toEqual(['XYZ-1'])
    expect(view({ filter: '없는 글자' })).toEqual([])
  })

  it('순서', () => {
    // 들어온 순: 가장 최근 파일 수정 시각, "새로 들어온 것"을 볼 때는 처음 본 때
    expect(view({ sort: 'added' })).toEqual(['XYZ-1', 'ABC-2', 'ABC-10', 'DUP-1'])
    expect(view({ sort: 'added', show: ['new'] })).toEqual(['XYZ-1', 'ABC-2'])
    // 최근 재생 (재생한 적 없는 것은 뒤로, 같으면 들어온 순)
    expect(view({ sort: 'played' })).toEqual(['DUP-1', 'ABC-10', 'XYZ-1', 'ABC-2'])
    // 평점 (같으면 들어온 순)
    expect(view({ sort: 'rating' })).toEqual(['XYZ-1', 'ABC-10', 'ABC-2', 'DUP-1'])
    // 발매일 (최근 먼저, 같으면 품번, 모르면 뒤로)
    expect(view({ sort: 'date' })).toEqual(['ABC-10', 'ABC-2', 'XYZ-1', 'DUP-1'])
    // 품번 (숫자는 크기대로)
    expect(view({ sort: 'code' })).toEqual(['ABC-2', 'ABC-10', 'DUP-1', 'XYZ-1'])
    // 크기 (파일 합)
    expect(view({ sort: 'size' })).toEqual(['ABC-10', 'DUP-1', 'XYZ-1', 'ABC-2'])
  })

  it('방향을 뒤집으면 순서가 뒤집히지만 값이 없는 것은 어느 쪽이든 맨 끝', () => {
    const asc = (sort: WorksSort) => view({ sort, dir: 'asc' })
    // 평점: 있는 것(XYZ-1 3점, ABC-10 2점)이 오름이면 2점부터, 없는 것(ABC-2, DUP-1)은 그대로 맨 끝 (같으면 최근 파일 먼저)
    expect(asc('rating')).toEqual(['ABC-10', 'XYZ-1', 'ABC-2', 'DUP-1'])
    // 최근 재생: 재생한 것(DUP-1 200, ABC-10 100)이 오름이면 오래된 재생부터, 안 한 것은 맨 끝
    expect(asc('played')).toEqual(['ABC-10', 'DUP-1', 'XYZ-1', 'ABC-2'])
    // 발매일: 모르는 것(DUP-1)은 맨 끝, 같은 날은 품번 순
    expect(asc('date')).toEqual(['ABC-2', 'XYZ-1', 'ABC-10', 'DUP-1'])
    expect(view({ sort: 'code', dir: 'desc' })).toEqual(['XYZ-1', 'DUP-1', 'ABC-10', 'ABC-2'])
    expect(asc('size')).toEqual(['ABC-2', 'XYZ-1', 'DUP-1', 'ABC-10'])
    expect(asc('added')).toEqual(['DUP-1', 'ABC-10', 'ABC-2', 'XYZ-1'])
    // 새로 들어온 것은 들어온 순서(처음 본 때) 기준
    expect(view({ sort: 'added', show: ['new'], dir: 'asc' })).toEqual(['ABC-2', 'XYZ-1'])
  })

  it('처음 방향: 품번순만 오름, 나머지는 내림', () => {
    const dirs: [WorksSort, SortDir][] = Object.entries(WORKS_DEFAULT_DIR) as [WorksSort, SortDir][]
    expect(dirs.filter(([, d]) => d === 'asc').map(([s]) => s)).toEqual(['code'])
  })

  it('받은 품번 목록은 그대로 둔다', () => {
    const before = [...codes]
    view({ sort: 'size' })
    expect(codes).toEqual(before)
  })
})

describe('폴더별 보기의 작품 순서', () => {
  // A: 폴더 안 파일 2개(합 30), B: 평점 2점, C: 폴더 밖에도 파일이 있는 작품, FC2는 표지 카드가 아니라 뺀다
  const fa = (code: string, p: Partial<VideoFile>) => file(`${code}.mp4`, { code, kind: 'catalog', ...p })
  const inFolder = [
    fa('AAA-1', { mtime: 10, size: 10 }),
    fa('AAA-1', { mtime: 12, size: 20, id: 'x2', name: 'AAA-1b.mp4' }),
    fa('BBB-2', { mtime: 30, size: 5, name: 'BBB-2ㅁㅁ.mp4' }),
    fa('CCC-3', { mtime: 20, size: 100 }),
    file('FC2-PPV-1.mp4', { code: 'FC2-PPV-1', kind: 'outside', mtime: 99 }),
    file('none.mp4', { kind: 'none', mtime: 98 }),
  ]
  const ownedMap = new Map<string, Owned>([
    ['AAA-1', { files: inFolder.slice(0, 2), online: true }],
    ['BBB-2', { files: [inFolder[2]], online: true }],
    // 폴더 밖에 큰 파일이 하나 더 있어도 큰 순은 폴더 안 파일만 센다
    ['CCC-3', { files: [inFolder[3], fa('CCC-3', { mtime: 1, size: 9999, id: 'out' })], online: true }],
    ['FC2-PPV-1', { files: [inFolder[4]], online: true }],
  ])
  const played = new Map<string, PlayEntry>([['CCC-3', play(500)]])
  const sums = new Map([
    ['AAA-1', summary('AAA-1', { date: '2021-01-01' })],
    ['BBB-2', summary('BBB-2', { date: '2019-01-01' })],
  ])
  const order = (sort: WorksSort, dir: SortDir = WORKS_DEFAULT_DIR[sort]) => folderWorks(inFolder, ownedMap, played, sums, sort, dir)

  it('표지로 보일 작품만, 받은 순은 폴더 안 파일의 최근 수정', () => {
    expect(order('added')).toEqual(['BBB-2', 'CCC-3', 'AAA-1'])
    expect(order('added', 'asc')).toEqual(['AAA-1', 'CCC-3', 'BBB-2'])
  })

  it('평점순·최근 재생·발매일순에서 값 없는 작품은 어느 방향이든 맨 끝', () => {
    expect(order('rating')).toEqual(['BBB-2', 'CCC-3', 'AAA-1'])
    expect(order('rating', 'asc')).toEqual(['BBB-2', 'CCC-3', 'AAA-1'])
    expect(order('played')).toEqual(['CCC-3', 'BBB-2', 'AAA-1'])
    expect(order('played', 'asc')).toEqual(['CCC-3', 'BBB-2', 'AAA-1'])
    expect(order('date')).toEqual(['AAA-1', 'BBB-2', 'CCC-3'])
    expect(order('date', 'asc')).toEqual(['BBB-2', 'AAA-1', 'CCC-3'])
  })

  it('품번순·큰 순 (큰 순은 폴더 안 파일만)', () => {
    expect(order('code')).toEqual(['AAA-1', 'BBB-2', 'CCC-3'])
    expect(order('code', 'desc')).toEqual(['CCC-3', 'BBB-2', 'AAA-1'])
    expect(order('size')).toEqual(['CCC-3', 'AAA-1', 'BBB-2'])
    expect(order('size', 'asc')).toEqual(['BBB-2', 'AAA-1', 'CCC-3'])
  })
})
