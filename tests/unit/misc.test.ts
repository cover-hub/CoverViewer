import path from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { parseCsv, toCsv, unescapeCell } from '@shared/csv'
import { MAX_MOVE_FAVORITES, SIMILAR_PANEL_WIDTH } from '@shared/types'
import { allowedDumpUrl, dumpDateFromName, dumpDates, dumpUrl } from '../../src/main/catalog/dumpSource'
import { imageSize, isPlaceholder } from '../../src/main/imageSize'
import { learnedURLs } from '../../src/main/covers'
import { dataDirFor } from '../../src/main/dataDir'
import { LibraryStore } from '../../src/main/library'
import { defaultSettings, sanitizeSettings } from '../../src/main/settings'
import { cleanTmp, tmpDir } from './tmp'

afterAll(cleanTmp)

describe('CSV', () => {
  it('따옴표·줄바꿈·수식 보호를 지킨다', () => {
    const text = toCsv([
      ['품번', '메모'],
      ['SSIS-001', '줄1\n"인용", 쉼표'],
      ['ABP-123', '=1+1'],
    ])
    const rows = parseCsv(text)
    expect(rows[1]).toEqual(['SSIS-001', '줄1\n"인용", 쉼표'])
    expect(unescapeCell(rows[2][1])).toBe('=1+1')
  })
})

describe('보관함', () => {
  const tmp = () => tmpDir('lib-')

  it('ShowCover 보관함 CSV를 합친다', () => {
    const dir = tmp()
    const lib = new LibraryStore(path.join(dir, 'lib.json'), path.join(dir, 'hist.json'))
    lib.patch('SSIS-001', { favorite: true, note: '기존 메모' })
    // ShowCover export.js와 같은 형식
    const csv = toCsv([
      ['품번', '즐겨찾기', '확인 완료', '메모', '페이지'],
      ['SSIS-001', '', '예', '새 메모', 'https://www.avdbs.com/menu/dvd.php?dvd_idx=1'],
      ['IPX-100', '예', '', '', 'https://evil.example/'],
      ['아무거나', '예', '', '', ''],
      ['ABP-123', '', '', '', ''],
    ])
    const r = lib.importCsv(csv)
    expect(r).toEqual({ added: 1, updated: 1, skipped: 2 })
    const a = lib.get('SSIS-001')!
    expect(a.favorite && a.checked).toBe(true)
    expect(a.note).toBe('기존 메모\n새 메모')
    expect(a.page).toContain('avdbs.com')
    expect(lib.get('IPX-100')?.page).toBeNull()
    // 다시 가져와도 그대로
    expect(lib.importCsv(csv).updated).toBe(0)
    lib.flush()
  })

  it('모두 비면 지운다', () => {
    const dir = tmp()
    const lib = new LibraryStore(path.join(dir, 'lib.json'), path.join(dir, 'hist.json'))
    lib.patch('ssis001', { favorite: true })
    expect(lib.get('SSIS-001')).not.toBeNull()
    expect(lib.patch('SSIS-001', { favorite: false })).toBeNull()
    expect(lib.list().length).toBe(0)
    lib.flush()
  })

  it('CSV는 화면이 보낸 탭 목록 순서대로, 보관함·표지를 연 기록에 있는 품번만 쓴다', () => {
    const dir = tmpDir('lib-')
    const lib = new LibraryStore(path.join(dir, 'lib.json'), path.join(dir, 'hist.json'))
    lib.patch('SSIS-001', { favorite: true, note: '메모' })
    lib.patch('IPX-100', { checked: true })
    lib.addHistory('ABP-123', '연 표지 제목')
    lib.addHistory('SSIS-001', '기록 제목')
    const rows = (codes?: string[]) => parseCsv(lib.exportCsv(codes)).slice(1)
    // 최근 연 표지 탭: 보관함 전체가 아니라 그 목록. 보관함에 없는 품번은 제목만, 모르는 품번·겹친 품번은 뺀다
    const history = rows(['SSIS-001', 'ABP-123', 'ABP-123', 'NOPE-999', '__proto__'])
    expect(history.map((r) => r[0])).toEqual(['SSIS-001', 'ABP-123'])
    expect(history[0].slice(1, 4)).toEqual(['예', '', '메모'])
    expect(history[0][5]).toBe('기록 제목')
    expect(history[1]).toEqual(['ABP-123', '', '', '', '', '연 표지 제목', ''])
    // 목록이 없으면 예전처럼 보관함 전체
    expect(
      rows()
        .map((r) => r[0])
        .sort(),
    ).toEqual(['IPX-100', 'SSIS-001'])
    expect(rows([])).toEqual([])
    lib.flush()
  })
})

describe('이미지 크기', () => {
  it('JPEG·PNG를 읽는다', () => {
    // 최소 JPEG: SOI, APP0(길이 16), SOF0(높이 538, 너비 800)
    // prettier-ignore
    const jpeg = Uint8Array.from([
      0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, ...new Array(14).fill(0), 0xff, 0xc0, 0x00, 0x11, 0x08, 0x02, 0x1a, 0x03, 0x20, 0x03, 0, 0, 0, 0, 0, 0, 0, 0, 0,
    ])
    expect(imageSize(jpeg)).toEqual({ width: 800, height: 538, type: 'jpeg' })
    const png = new Uint8Array(24)
    png.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
    png.set([0, 0, 0, 90], 16)
    png.set([0, 0, 0, 122], 20)
    const size = imageSize(png)!
    expect(size).toEqual({ width: 90, height: 122, type: 'png' })
    expect(isPlaceholder(size, 'https://pics.dmm.co.jp/x.jpg')).toBe(true)
    expect(isPlaceholder({ width: 800, height: 538, type: 'jpeg' }, 'https://pics.dmm.co.jp/mono/movie/adult/now_printing/now_printing.jpg')).toBe(true)
    expect(imageSize(new TextEncoder().encode('<html>blocked</html>'))).toBeNull()
  })
})

describe('데이터 폴더', () => {
  it('CoverViewer 폴더 안에 둔다', () => {
    const root = path.join('C:', 'Users', 'u', 'OneDrive', '바탕 화면', 'CoverViewer')
    expect(dataDirFor(path.join(root, 'dist', 'win-unpacked', 'CoverViewer.exe'), true, '')).toBe(path.join(root, 'data'))
    expect(dataDirFor(path.join('D:', 'Apps', 'CV', 'CoverViewer.exe'), true, '')).toBe(path.join('D:', 'Apps', 'CV', 'data'))
    expect(dataDirFor('electron.exe', false, root)).toBe(path.join(root, 'data-dev'))
  })
})

describe('같은 계열 주소로 새 품번 짐작', () => {
  it('번호만 바꾼다', () => {
    const samples = [
      { num: 950, urls: ['https://pics.dmm.co.jp/digital/video/ssis00950/ssis00950pl.jpg', 'https://pics.dmm.co.jp/mono/movie/adult/ssis950/ssis950pl.jpg'] },
      { num: 1234, urls: ['https://pics.dmm.co.jp/digital/video/1stars01234/1stars01234pl.jpg'] },
    ]
    expect(learnedURLs('SSIS', 999, '', samples.slice(0, 1))).toEqual([
      'https://pics.dmm.co.jp/digital/video/ssis00999/ssis00999pl.jpg',
      'https://pics.dmm.co.jp/mono/movie/adult/ssis999/ssis999pl.jpg',
    ])
    expect(learnedURLs('STARS', 1300, '', samples.slice(1))).toEqual(['https://pics.dmm.co.jp/digital/video/1stars01300/1stars01300pl.jpg'])
    expect(learnedURLs('SSIS', 1, '', [])).toEqual([])
  })
})

describe('덤프 목록', () => {
  it('가장 최근 화요일과 그 전 주. 화요일은 올라오는 03:00 UTC부터', () => {
    expect(dumpDates(Date.UTC(2026, 11, 29, 3))).toEqual(['2026-12-29', '2026-12-22'])
    expect(dumpDates(Date.UTC(2026, 11, 29, 2, 59))).toEqual(['2026-12-22', '2026-12-15'])
    expect(dumpDates(Date.UTC(2027, 0, 4, 23))).toEqual(['2026-12-29', '2026-12-22'])
    expect(dumpDates(Date.UTC(2027, 0, 5, 12))).toEqual(['2027-01-05', '2026-12-29'])
  })

  it('덤프 주소와 이름의 날짜', () => {
    expect(dumpUrl('2026-10-06')).toBe('https://r18dotdev.s3.eu-west-1.wasabisys.com/dumps/r18dotdev_dump_2026-10-06.sql.gz')
    expect(allowedDumpUrl(dumpUrl('2026-10-06'))).toBe(true)
    expect(allowedDumpUrl('http://r18.dev/dumps/latest')).toBe(false)
    expect(dumpDateFromName('r18dotdev_dump_2026-10-06.sql.gz')).toBe('2026-10-06')
  })
})

describe('설정', () => {
  it('비슷한 작품 패널: 열림은 참·거짓만, 너비는 정수로 범위 안에', () => {
    const d = defaultSettings('C:/save')
    expect(d).toMatchObject({ similarPanel: false, similarPanelWidth: SIMILAR_PANEL_WIDTH.default })
    expect(sanitizeSettings({ similarPanel: true, similarPanelWidth: 712.4 }, d)).toMatchObject({ similarPanel: true, similarPanelWidth: 712 })
    expect(sanitizeSettings({ similarPanel: 'yes', similarPanelWidth: 10 }, d)).toMatchObject({ similarPanel: false, similarPanelWidth: SIMILAR_PANEL_WIDTH.min })
    expect(sanitizeSettings({ similarPanelWidth: 1e9 }, d).similarPanelWidth).toBe(SIMILAR_PANEL_WIDTH.max)
    expect(sanitizeSettings({ similarPanelWidth: 'abc' }, d).similarPanelWidth).toBe(d.similarPanelWidth)
    // 예전 설정 파일(값 없음)은 기본값
    expect(sanitizeSettings({ similarMode: 'series' }, d)).toMatchObject({ similarMode: 'series', similarPanel: false, similarPanelWidth: SIMILAR_PANEL_WIDTH.default })
  })

  it('카드 재생 버튼 글: 아는 것만 정한 순서로, 없던 설정은 화질만, 모두 끈 것은 그대로', () => {
    const d = defaultSettings('save')
    expect(sanitizeSettings({}, d).playLabel).toEqual(['quality'])
    expect(sanitizeSettings({ playLabel: 'name' }, d).playLabel).toEqual(['quality'])
    expect(sanitizeSettings({ playLabel: ['name', 'x', 3, 'action', 'name'] }, d).playLabel).toEqual(['action', 'name'])
    expect(sanitizeSettings({ playLabel: [] }, d).playLabel).toEqual([])
  })

  it('옮기기의 자주 쓰는 폴더: 글자만 받고, 경로는 옮길 곳과 같은 이름 규칙(.·..·쓸 수 없는 글자·이름)을 통과한 것만 \\로 다시 잇는다. 같은 곳은 하나, 최대 개수까지', () => {
    const d = defaultSettings('C:/save')
    expect(d.moveFavorites).toEqual([])
    // 예전 설정 파일(값 없음)·배열이 아닌 값은 그대로
    expect(sanitizeSettings({}, d).moveFavorites).toEqual([])
    expect(sanitizeSettings({ moveFavorites: 'E:\\배우' }, { ...d, moveFavorites: [{ root: 'r1', dir: '', label: '' }] }).moveFavorites).toEqual([
      { root: 'r1', dir: '', label: '' },
    ])
    const r = sanitizeSettings(
      {
        moveFavorites: [
          { root: 'r1', dir: '배우/미카미 유아\\', label: 'My Book (E:)' },
          { root: 'r1', dir: '배우\\미카미 유아', label: '같은 곳' },
          { root: 'r1', dir: '배우\\..\\..\\Windows', label: '' },
          { root: 'r1', dir: '.\\배우', label: '' },
          { root: ' r2 ', dir: '', label: 7 },
          { root: '', dir: 'a', label: '' },
          { root: 'x'.repeat(101), dir: 'a', label: '' },
          { root: 'r1', dir: 'a'.repeat(1001), label: '' },
          { root: 'r1', dir: 5, label: '' },
          // 옮기기의 옮길 곳 규칙(cleanDir)과 같다: 윈도우가 받지 않는 글자·이름, 끝의 점·빈칸
          { root: 'r1', dir: 'a:b', label: '' },
          { root: 'r1', dir: '배우\\con', label: '' },
          { root: 'r1', dir: '배우\\x.', label: '' },
          { root: 'r1', dir: 'a|b', label: '' },
          null,
          'r1|배우',
          { root: 'r3', dir: 'Actor', label: 'L'.repeat(300) },
        ],
      },
      d,
    )
    expect(r.moveFavorites).toEqual([
      { root: 'r1', dir: '배우\\미카미 유아', label: 'My Book (E:)' },
      { root: 'r2', dir: '', label: '' },
      { root: 'r3', dir: 'Actor', label: 'L'.repeat(200) },
    ])
    const many = Array.from({ length: MAX_MOVE_FAVORITES + 5 }, (_, i) => ({ root: 'r1', dir: `d${i}`, label: '' }))
    expect(sanitizeSettings({ moveFavorites: many }, d).moveFavorites).toHaveLength(MAX_MOVE_FAVORITES)
  })
})
