// 수록 시간 ↔ 파일 길이 검사 (lengthCheck.ts): 읽기만 하는 계산이라 가짜 파일 목록과 수록 시간 표로 본다.
// 수록 시간 조회(검색 워커의 runtimes)는 작은 가짜 작품 DB로 본다.
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterAll, describe, expect, it } from 'vitest'
import type { WorkRuntime } from '@shared/types'
import type { VideoFile } from '@shared/videoTypes'
import { CatalogQueries, openCatalogDb } from '../../src/main/catalog/queries'
import { CREATE_INDEXES, CREATE_TABLES } from '../../src/main/catalog/schema'
import { CONFIRM_WHY, lengthCheck, lengthCodes, lengthSignature, lengthSummary, lengthText, reviewedLengths, SHORT_RATIO } from '../../src/renderer/src/lengthCheck'
import { cleanTmp, tmpDir } from './tmp'
import { file } from './viewFixture'

afterAll(cleanTmp)

const MIN = 60
const rt = (code: string, runtime: number | null, compilation = false): [string, WorkRuntime] => [code, { code, runtime, compilation }]
const runtimes = (...list: [string, WorkRuntime][]) => new Map(list)
const video = (name: string, minutes: number | null, p: Partial<VideoFile> = {}) => file(name, { code: 'SSIS-001', duration: minutes === null ? null : minutes * MIN, ...p })

describe('길이 검사: 정상으로 확인한 예외', () => {
  it('의심·확인 필요에서 빼고, 취소하면 다시 보인다', () => {
    const c = lengthCheck([video('a.mp4', 20), video('dvd', 20, { dvd: true })], runtimes(rt('SSIS-001', 120)))
    const signatures = [...c.short, ...c.confirm].map(lengthSignature)
    expect(reviewedLengths(c, signatures)).toMatchObject({ short: [], confirm: [], normal: [...c.short, ...c.confirm], checked: 2 })
    expect(reviewedLengths(c, [])).toMatchObject({ short: c.short, confirm: c.confirm, normal: [] })
  })

  it('같은 분할 묶음은 순서와 무관하고, 파일 크기·수정 시각·품번·길이·파일 구성이 바뀌면 다시 보인다', () => {
    const files = [video('cd1.mp4', 10, { part: 1 }), video('cd2.mp4', 10, { part: 2 })]
    const times = runtimes(rt('SSIS-001', 120), rt('SSIS-002', 120))
    const signature = lengthSignature(lengthCheck(files, times).short[0])
    expect(reviewedLengths(lengthCheck([...files].reverse(), times), [signature]).normal).toHaveLength(1)
    for (const patch of [{ size: 101 }, { mtime: 2 }, { code: 'SSIS-002' }, { duration: 700 }, { id: 'replaced' }]) {
      const changed = lengthCheck([{ ...files[0], ...patch }, files[1]], times)
      expect(reviewedLengths(changed, [signature]).normal, JSON.stringify(patch)).toEqual([])
    }
    expect(reviewedLengths(lengthCheck(files.slice(0, 1), times), [signature]).normal).toEqual([])
  })
})

describe('길이 검사: 70% 미만만 의심', () => {
  it('경계: 70%는 괜찮고 그보다 짧으면 의심 (잘린 파일)', () => {
    expect(SHORT_RATIO).toBe(0.7)
    const ok = lengthCheck([video('a.mp4', 84)], runtimes(rt('SSIS-001', 120)))
    expect(ok.short).toEqual([])
    expect(ok.checked).toBe(1)
    const cut = lengthCheck([video('a.mp4', 83)], runtimes(rt('SSIS-001', 120)))
    expect(cut.short).toHaveLength(1)
    expect(cut.short[0]).toMatchObject({ code: 'SSIS-001', runtime: 120, seconds: 83 * MIN, kind: 'short', why: null })
    expect(Math.round(cut.short[0].ratio * 100)).toBe(69)
    expect(lengthText(cut.short[0])).toBe('수록 120분 · 파일 1:23:00 (69%)')
  })

  it('긴 파일은 의심하지 않는다 (두 작품이 한 파일이어도 이 검사의 일이 아니다)', () => {
    expect(lengthCheck([video('a.mp4', 400)], runtimes(rt('SSIS-001', 120))).short).toEqual([])
  })

  it('분할 파일은 같은 폴더끼리 길이를 합친다', () => {
    const cd1 = video('a-cd1.mp4', 50, { part: 1, root: 'r', dir: 'x' })
    const cd2 = video('a-cd2.mp4', 55, { part: 2, root: 'r', dir: 'x' })
    const c = lengthCheck([cd1, cd2], runtimes(rt('SSIS-001', 120)))
    expect(c.short).toEqual([])
    expect(c.checked).toBe(1)
    // cd2가 없으면 한 장만으로 짧다
    const lone = lengthCheck([cd1], runtimes(rt('SSIS-001', 120)))
    expect(lone.short).toHaveLength(1)
    expect(lone.short[0].files).toEqual([cd1])
  })

  it('폴더가 다른 분할 파일은 따로 견준다 (같은 작품의 복사본 두 벌)', () => {
    const a1 = video('a-cd1.mp4', 60, { part: 1, dir: 'x' })
    const a2 = video('a-cd2.mp4', 60, { part: 2, dir: 'x' })
    const b1 = video('a-cd1.mp4', 60, { part: 1, dir: 'y' })
    const c = lengthCheck([a1, a2, b1], runtimes(rt('SSIS-001', 120)))
    expect(c.checked).toBe(2)
    expect(c.short.map((r) => r.files)).toEqual([[b1]])
  })

  it('같은 작품의 분할 아닌 파일은 파일마다 견준다', () => {
    const full = video('a.mp4', 118)
    const cut = video('a.fhd.mp4', 30)
    const c = lengthCheck([full, cut], runtimes(rt('SSIS-001', 120)))
    expect(c.checked).toBe(2)
    expect(c.short.map((r) => r.files[0].name)).toEqual(['a.fhd.mp4'])
  })
})

describe('길이 검사: 확인 필요와 건너뜀', () => {
  it('총집편·DVD는 의심이 아니라 확인 필요로만 둔다', () => {
    const comp = video('best.mp4', 100, { code: 'ABC-001' })
    const dvd = video('DVD1', 20, { code: 'DEF-002', dvd: true })
    const c = lengthCheck([comp, dvd], runtimes(rt('ABC-001', 480, true), rt('DEF-002', 120)))
    expect(c.short).toEqual([])
    // 확인 필요도 비율이 낮은 것부터 (DVD 17% → 총집편 21%)
    expect(c.confirm.map((r) => [r.code, r.why])).toEqual([
      ['DEF-002', 'dvd'],
      ['ABC-001', 'compilation'],
    ])
    // DVD는 총집편이어도 DVD 까닭이 먼저 (첫 VOB만 읽은 길이라 더 분명한 까닭)
    const both = lengthCheck([video('DVD2', 20, { code: 'ABC-001', dvd: true })], runtimes(rt('ABC-001', 480, true)))
    expect(both.confirm.map((r) => r.why)).toEqual(['dvd'])
    expect(CONFIRM_WHY.compilation).toContain('총집편')
    expect(CONFIRM_WHY.dvd).toContain('DVD')
  })

  it('총집편도 길이가 맞으면 아무것도 보이지 않는다', () => {
    const c = lengthCheck([video('best.mp4', 470, { code: 'ABC-001' })], runtimes(rt('ABC-001', 480, true)))
    expect(c.short).toEqual([])
    expect(c.confirm).toEqual([])
  })

  it('길이를 읽지 않은 파일(영상 정보 대기)은 건너뛰고 센다. 분할 파일은 하나라도 모르면 건너뛴다', () => {
    const c = lengthCheck(
      [video('a.mp4', null), video('b-cd1.mp4', 10, { part: 1, code: 'X-1' }), video('b-cd2.mp4', null, { part: 2, code: 'X-1' })],
      runtimes(rt('SSIS-001', 120), rt('X-1', 120)),
    )
    expect(c).toMatchObject({ short: [], confirm: [], checked: 0, unread: 2, noRuntime: 0 })
  })

  it('수록 시간이 없는 작품·데이터에 없는 품번은 건너뛴다', () => {
    const c = lengthCheck([video('a.mp4', 5), video('b.mp4', 5, { code: 'ZZZ-9' })], runtimes(rt('SSIS-001', null)))
    expect(c).toMatchObject({ short: [], checked: 0, noRuntime: 2 })
  })

  it('작품 데이터에 연결되지 않은 파일(데이터 밖 품번·품번 없음·검수 대기)은 검사하지 않는다', () => {
    const files = [
      video('a.mp4', 5, { kind: 'outside' }),
      video('b.mp4', 5, { kind: 'none', code: null }),
      video('c.mp4', 5, { review: { code: 'SSIS-001', how: 'plain', workId: 1, title: null, actresses: [], actressMatch: false } }),
    ]
    expect(lengthCheck(files, runtimes(rt('SSIS-001', 120)))).toMatchObject({ short: [], checked: 0, unread: 0, noRuntime: 0 })
    // 물을 품번도 같은 규칙 (겹치지 않고 정렬)
    expect(lengthCodes([...files, video('d.mp4', 5, { code: 'B-2' }), video('e.mp4', 5, { code: 'A-1' }), video('f.mp4', 5, { code: 'A-1' })])).toEqual(['A-1', 'B-2'])
  })

  it('한정판처럼 품번이 다른 판은 그 품번의 수록 시간과 견준다 (원래 품번으로 바꿔 보지 않는다)', () => {
    const c = lengthCheck([video('MXGS-1450D.mp4', 100, { code: 'MXGS-1450D' })], runtimes(rt('MXGS-1450', 120), rt('MXGS-1450D', 180)))
    expect(c.short.map((r) => [r.code, r.runtime])).toEqual([['MXGS-1450D', 180]])
  })
})

describe('수록 시간 조회 (검색 워커, 읽기만)', () => {
  it('품번마다 수록 시간과 총집편(베스트・総集編 장르) 여부, 데이터에 없는 품번은 빠진다', () => {
    const dir = tmpDir('runtimes-')
    const dbFile = path.join(dir, 'catalog.db')
    const db = new DatabaseSync(dbFile)
    db.exec(CREATE_TABLES)
    const work = db.prepare(`INSERT INTO work (id, code, prefix, num, cid, cids, services, runtime) VALUES (?, ?, 'X', ?, '', '', '', ?)`)
    work.run(1, 'ABC-001', 1, 120)
    work.run(2, 'ABC-002', 2, 480)
    work.run(3, 'ABC-003', 3, null)
    work.run(4, 'ABC-004', 4, 240)
    db.exec(`INSERT INTO genre (id, ja) VALUES (6003, 'ベスト・総集編'), (6608, '女優ベスト・総集編'), (1, '巨乳')`)
    db.exec('INSERT INTO work_genre (work_id, genre_id) VALUES (1, 1), (2, 6003), (2, 1), (4, 6608)')
    for (const [, sql] of CREATE_INDEXES) db.exec(sql)
    db.close()
    const opened = openCatalogDb(dbFile)
    try {
      const q = new CatalogQueries(opened.db, false)
      const got = q.runtimes(['ABC-001', 'ABC-002', 'ABC-003', 'ABC-004', 'NONE-1'])
      expect(got.sort((a, b) => a.code.localeCompare(b.code))).toEqual([
        { code: 'ABC-001', runtime: 120, compilation: false },
        { code: 'ABC-002', runtime: 480, compilation: true },
        { code: 'ABC-003', runtime: null, compilation: false },
        { code: 'ABC-004', runtime: 240, compilation: true },
      ])
      expect(q.runtimes([])).toEqual([])
    } finally {
      opened.db.close()
    }
  })
})

describe('길이 검사: 순서와 글', () => {
  it('비율이 낮은 것부터, 같으면 품번 순', () => {
    const files = [video('a.mp4', 60, { code: 'B-2' }), video('b.mp4', 30, { code: 'A-10' }), video('c.mp4', 30, { code: 'A-9' })]
    const c = lengthCheck(files, runtimes(rt('B-2', 120), rt('A-10', 120), rt('A-9', 120)))
    expect(c.short.map((r) => r.code)).toEqual(['A-9', 'A-10', 'B-2'])
  })

  it('요약 글', () => {
    expect(lengthSummary({ short: [], confirm: [], checked: 1200, unread: 0, noRuntime: 0 })).toBe('1,200개를 견줬습니다')
    expect(lengthSummary({ short: [], confirm: [], checked: 3, unread: 4, noRuntime: 5 })).toBe('3개를 견줬습니다 · 길이를 모르는 4개는 건너뜀 · 수록 시간이 없는 5개는 건너뜀')
  })
})
