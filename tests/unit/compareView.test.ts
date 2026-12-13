// 보관함 › 비교함의 계산 (compareView.ts): 담기·되살리기, 비교표의 줄과 다른 칸, 내 사본의 길이·해상도·자막·평점·재생.
import { describe, expect, it } from 'vitest'
import type { Named, WorkDetail, WorkSummary } from '@shared/types'
import type { VideoFile } from '@shared/videoTypes'
import { compareRows, MAX_COMPARE, playedText, restoredCompare, toggleCompare, type CompareNames, type CompareWork } from '../../src/renderer/src/compareView'
import { workLength, type Owned } from '../../src/renderer/src/videoFormat'
import { file } from './viewFixture'

const names: CompareNames = { actress: (n) => n.name, director: (n) => n.name, genre: (n) => n.name, series: (n) => n.name }
const named = (id: number, name: string): Named => ({ id, name })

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
const detail = (code: string, p: Partial<WorkDetail> = {}): WorkDetail => ({
  ...summary(code),
  titleEnMachine: false,
  comment: null,
  runtime: null,
  maker: null,
  label: null,
  series: null,
  people: [],
  actors: [],
  directors: [],
  genres: [],
  gallery: [],
  trailer: null,
  services: [],
  cids: [],
  cover: null,
  editionList: [],
  ...p,
})
const owned = (code: string, files: Partial<VideoFile>[], online = true): Owned => ({ files: files.map((p, i) => file(`${code}-${i}.mp4`, { code, ...p })), online })
const work = (code: string, d: Partial<WorkDetail> = {}, o?: Owned, played?: CompareWork['played']): CompareWork => ({
  code,
  summary: summary(code),
  detail: detail(code, d),
  owned: o,
  played,
})
const rowOf = (works: CompareWork[], key: string) => compareRows(works, names).find((r) => r.key === key)

describe('비교함 담기', () => {
  it('담기·빼기, 4편이 넘으면 그대로 두고 알린다', () => {
    let list: string[] = []
    for (const c of ['A-1', 'B-2', 'C-3', 'D-4']) list = toggleCompare(list, c).list
    expect(list).toStrictEqual(['A-1', 'B-2', 'C-3', 'D-4'])
    const full = toggleCompare(list, 'E-5')
    expect(full).toStrictEqual({ list, full: true })
    expect(toggleCompare(list, 'B-2')).toStrictEqual({ list: ['A-1', 'C-3', 'D-4'], full: false })
    expect(MAX_COMPARE).toBe(4)
  })

  it('탭 기록에서 되살리기: 글자 품번만, 같은 것은 한 번, 4편까지', () => {
    expect(restoredCompare(null)).toStrictEqual([])
    expect(restoredCompare('SSIS-001')).toStrictEqual([])
    expect(restoredCompare(['SSIS-001', 3, ' SSIS-001 ', '', 'x'.repeat(65), 'ABP-1', 'IPX-2', 'MIDE-3', 'JUL-4'])).toStrictEqual(['SSIS-001', 'ABP-1', 'IPX-2', 'MIDE-3'])
  })
})

describe('비교표', () => {
  it('값이 같은 줄은 다르지 않고, 다른 줄은 differs', () => {
    const a = work('A-1', { date: '2024-01-02', runtime: 120, label: named(1, 'L') })
    const b = work('B-2', { date: '2024-01-02', runtime: 150, label: named(1, 'L') })
    expect(rowOf([a, b], 'date')).toMatchObject({ differs: false, cells: [{ text: '2024. 1. 2.' }, { text: '2024. 1. 2.' }] })
    expect(rowOf([a, b], 'runtime')).toMatchObject({ differs: true, cells: [{ text: '120분' }, { text: '150분' }] })
    expect(rowOf([a, b], 'label')?.differs).toBe(false)
    // 한쪽만 값이 있으면 다르다
    expect(rowOf([a, work('C-3')], 'label')).toMatchObject({ differs: true, cells: [{ text: 'L' }, { text: '—' }] })
  })

  it('배우·장르는 낱개마다 모든 작품에 있는지 표시하고, 판매 정보 장르는 뺀다', () => {
    const a = work('A-1', {
      people: [
        { ...named(1, '甲'), kana: null, romaji: null, image: null },
        { ...named(2, '乙'), kana: null, romaji: null, image: null },
      ],
    })
    const b = work('B-2', { people: [{ ...named(2, '乙'), kana: null, romaji: null, image: null }] })
    const r = rowOf([a, b], 'actresses')!
    expect(r.differs).toBe(true)
    expect(r.cells[0].items).toStrictEqual([
      { key: '1', text: '甲', common: false },
      { key: '2', text: '乙', common: true },
    ])
    const g = rowOf(
      [
        work('A-1', {
          genres: [
            { ...named(5, '巨乳'), hidden: false },
            { ...named(9, 'ハイビジョン'), hidden: true },
          ],
        }),
        work('B-2', { genres: [{ ...named(5, '巨乳'), hidden: false }] }),
      ],
      'genres',
    )!
    expect(g.differs).toBe(false)
    expect(g.cells[0].items).toStrictEqual([{ key: '5', text: '巨乳', common: true }])
  })

  it('상세가 아직 없으면 요약의 배우·발매일을 쓴다', () => {
    const w: CompareWork = { code: 'A-1', summary: summary('A-1', { date: '2020-05-01', actresses: [named(3, '丙')] }), detail: null }
    expect(rowOf([w], 'date')?.cells[0].text).toBe('2020. 5. 1.')
    expect(rowOf([w], 'actresses')?.cells[0].text).toBe('丙')
  })

  it('내 영상에 하나도 없으면 내 사본 줄을 넣지 않는다', () => {
    expect(rowOf([work('A-1'), work('B-2')], 'files')).toBeUndefined()
  })

  it('내 사본: 파일 수·길이·해상도·자막·평점·재생', () => {
    const a = work('A-1', {}, owned('A-1', [{ duration: 3600, width: 1920, height: 1080, subs: 1, name: 'A-1ㅁㅁㅁ.mp4' }]), { at: new Date(2026, 9, 1, 12).getTime(), count: 3 })
    const b = work('B-2', {}, owned('B-2', [{ width: 1280, height: 720 }], false))
    const c = work('C-3')
    const works = [a, b, c]
    expect(rowOf(works, 'files')?.cells.map((x) => x.text)).toStrictEqual(['1개', '1개 · 드라이브 빠짐', '없음'])
    expect(rowOf(works, 'length')?.cells.map((x) => x.text)).toStrictEqual(['1:00:00', '길이 모름', '—'])
    expect(rowOf(works, 'resolution')?.cells.map((x) => x.text)).toStrictEqual(['1080p', '720p', '—'])
    expect(rowOf(works, 'subs')?.cells.map((x) => x.text)).toStrictEqual(['있음', '없음', '—'])
    expect(rowOf(works, 'rating')?.cells.map((x) => x.text)).toStrictEqual(['■■■ 3점', '없음', '—'])
    expect(rowOf(works, 'played')?.cells.map((x) => x.text)).toStrictEqual(['3번 · 마지막 2026. 10. 1.', '안 봄', '—'])
  })

  it('재생 글은 지금 시각과 상관없다 (날짜 모르는 재생 포함)', () => {
    expect(playedText(undefined)).toBeNull()
    expect(playedText({ at: 0, count: 2 })).toBe('재생함 (날짜 모름) · 2번')
  })
})

describe('작품 파일 길이 (workLength)', () => {
  it('완본은 그 파일, 분할뿐이면 부마다 최선의 사본을 더하고, 하나라도 모르면 null', () => {
    expect(workLength(undefined)).toBeNull()
    expect(workLength(owned('A', [{ duration: 100 }, { part: 1, duration: 10 }]))).toBe(100)
    expect(
      workLength(
        owned('A', [
          { part: 1, duration: 60 },
          { part: 2, duration: 50 },
        ]),
      ),
    ).toBe(110)
    expect(workLength(owned('A', [{ part: 1, duration: 60 }, { part: 2 }]))).toBeNull()
    // 연결된 파일만 보면 연결 안 된 완본은 빼고 고른다
    const o = owned('A', [
      { root: 'off', duration: 999 },
      { part: 1, duration: 40 },
    ])
    expect(workLength(o, (f) => f.root !== 'off')).toBe(40)
  })
})
