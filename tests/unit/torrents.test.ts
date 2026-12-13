import fs from 'node:fs'
import path from 'node:path'
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest'
import { scanTorrents } from '../../src/main/torrents'
import { cleanTorrentState, EMPTY_TORRENTS } from '../../src/shared/torrents'
import { cleanTmp, tmpDir } from './tmp'

afterAll(cleanTmp)
afterEach(() => vi.restoreAllMocks())

const T0 = 1_710_000_000_000
const tor = (name: string): Buffer => Buffer.from(`d4:infod4:name${Buffer.byteLength(name)}:${name}ee`)
const write = (dir: string, name: string, content: string | Buffer = '', at = T0): string => {
  const file = path.join(dir, name)
  fs.writeFileSync(file, content)
  fs.utimesSync(file, at / 1000, at / 1000)
  return file
}

describe('받은 토렌트 읽기', () => {
  it('빈 폴더도 성공으로 돌려주며 읽은 시각을 남긴다', async () => {
    const started = Date.now()
    const result = await scanTorrents(tmpDir('torrents-empty-'))
    expect(result).toMatchObject({ files: 0, unmatched: 0, entries: [] })
    expect(result.scannedAt).toBeGreaterThanOrEqual(started)
  })

  it('앞붙이·대소문자·여러 품번을 읽고 같은 품번의 파일 수와 가장 이른 수정 시각을 합친다', async () => {
    const dir = tmpDir('torrents-names-')
    write(dir, '+++ [FHD] 300mium-1307 SSIS-001 ssis-1.TORRENT', '깨진 내용', T0 + 2000)
    write(dir, 'ssis-0001 다른 판.torrent', '읽지 않아도 됨', T0)
    write(dir, 'mium-1307 다시 받음.torrent', '', T0 + 1000)
    const opened = vi.spyOn(fs.promises, 'open')
    expect(await scanTorrents(dir)).toMatchObject({
      files: 3,
      unmatched: 0,
      entries: [
        { code: 'MIUM-1307', at: T0 + 1000, files: 2 },
        { code: 'SSIS-001', at: T0, files: 2 },
      ],
    })
    expect(opened).not.toHaveBeenCalled()
  })

  it('품번 없는 파일명은 info.name만 보조로 읽으며 한글·이모지의 바이트 길이를 지킨다', async () => {
    const dir = tmpDir('torrents-info-')
    write(dir, '모르는 이름.torrent', tor('🌙 한글 SSIS-001 IPX-002 SSIS-1'))
    write(dir, '바깥 이름.torrent', 'd7:comment7:ABP-0034:infod4:name6:영상ee')
    write(dir, '이름 없음.torrent', 'd4:infod6:lengthi1eee')
    write(dir, 'SSIS-009.torrent', tor('ABP-008'))
    expect(await scanTorrents(dir)).toMatchObject({
      files: 4,
      unmatched: 2,
      entries: [
        { code: 'IPX-002', at: T0, files: 1 },
        { code: 'SSIS-001', at: T0, files: 1 },
        { code: 'SSIS-009', at: T0, files: 1 },
      ],
    })
  })

  it('info의 목록·숫자·그림 조각 등 다른 값은 건너뛰고 name만 찾는다', async () => {
    const dir = tmpDir('torrents-skip-')
    write(dir, '그림 조각.torrent', 'd4:infod5:filesld6:lengthi123e4:pathl7:IPX-002eee4:name8:SSIS-0016:pieces7:ABP-00312:piece lengthi16384eee')
    expect(await scanTorrents(dir)).toMatchObject({ files: 1, unmatched: 0, entries: [{ code: 'SSIS-001', at: T0, files: 1 }] })
  })

  it.each([
    '',
    'd4:infod4:name99:SSIS-001ee',
    'd4:infod4:name8:SSIS-001e',
    'd4:infod4:name8:SSIS-001ee덧붙임',
    'd4:infoi1ee',
    'd4:infod4:namei1eee',
    'd4:infod4:name8:SSIS-0014:name8:IPX-002xee',
    'd4:infod4:name8:SSIS-001ee4:infod4:name8:IPX-002xee',
    'd4:infod4:name08:SSIS-001ee',
    'd4:infod4:name8:SSIS-0016:lengthi-0eee',
  ])('깨진 bencode에서 품번을 추측하지 않는다: %s', async (content) => {
    const dir = tmpDir('torrents-broken-')
    write(dir, '알 수 없음.torrent', content)
    expect(await scanTorrents(dir)).toMatchObject({ files: 1, unmatched: 1, entries: [] })
  })

  it('깊이·값 수·파일 크기 제한을 넘기면 내용을 읽지 못한 파일로 센다', async () => {
    const dir = tmpDir('torrents-limits-')
    write(dir, '깊음.torrent', `d4:infod4:name8:SSIS-0011:x${'l'.repeat(40)}i1e${'e'.repeat(40)}ee`)
    write(dir, '값 많음.torrent', `d4:infod4:name8:SSIS-0011:xl${'i1e'.repeat(100_001)}eee`)
    write(dir, '큼.torrent', Buffer.alloc(4 * 1024 * 1024 + 1, 32))
    const opened = vi.spyOn(fs.promises, 'open')
    expect(await scanTorrents(dir)).toMatchObject({ files: 3, unmatched: 3, entries: [] })
    expect(opened.mock.calls.some(([file]) => String(file).endsWith('큼.torrent'))).toBe(false)
  })

  it('하위 폴더·.torrent 이름의 폴더·다른 확장자는 읽지 않는다', async () => {
    const dir = tmpDir('torrents-scope-')
    const sub = path.join(dir, '하위')
    fs.mkdirSync(sub)
    fs.mkdirSync(path.join(dir, 'SSIS-001.torrent'))
    write(sub, 'IPX-002.torrent')
    write(dir, 'ABP-003.txt')
    write(dir, 'SSIS-004.torrent.bak')
    expect(await scanTorrents(dir)).toMatchObject({ files: 0, unmatched: 0, entries: [] })
  })

  it('연결 파일은 확장자가 맞아도 따라가지 않는다 (Windows 권한 없이 흉내)', async () => {
    const dir = tmpDir('torrents-link-')
    const original = fs.promises.readdir
    vi.spyOn(fs.promises, 'readdir').mockImplementation(async (...args) => {
      if (args[0] === dir) return [{ name: 'SSIS-001.torrent', isFile: () => false, isSymbolicLink: () => true }] as never
      return original(...args)
    })
    expect(await scanTorrents(dir)).toMatchObject({ files: 0, entries: [] })
  })

  it('읽기 전 연결 파일로 바뀐 항목도 건너뛴다', async () => {
    const dir = tmpDir('torrents-race-link-')
    const file = write(dir, 'SSIS-001.torrent')
    const original = fs.promises.lstat
    vi.spyOn(fs.promises, 'lstat').mockImplementation(async (...args) => {
      const stat = await original(...args)
      if (args[0] === file) stat.isFile = () => false
      return stat
    })
    expect(await scanTorrents(dir)).toMatchObject({ files: 0, entries: [] })
  })

  it('없는 폴더·폴더 아닌 경로·파일 읽기 실패는 전체 스캔을 실패로 돌린다', async () => {
    const dir = tmpDir('torrents-failure-')
    const file = write(dir, '이름 없음.torrent', tor('SSIS-001'))
    await expect(scanTorrents(path.join(dir, '없음'))).rejects.toThrow()
    await expect(scanTorrents(file)).rejects.toThrow('토렌트 폴더')
    vi.spyOn(fs.promises, 'open').mockRejectedValue(Object.assign(new Error('읽기 거부'), { code: 'EACCES' }))
    await expect(scanTorrents(dir)).rejects.toThrow('읽기 거부')
  })

  it('폴더 목록을 읽지 못하면 빈 결과를 만들지 않고 실패한다', async () => {
    const dir = tmpDir('torrents-readdir-failure-')
    vi.spyOn(fs.promises, 'readdir').mockRejectedValue(Object.assign(new Error('폴더 읽기 거부'), { code: 'EACCES' }))
    await expect(scanTorrents(dir)).rejects.toThrow('폴더 읽기 거부')
  })

  it('다시 읽으면 새 파일을 포함하고 원래 이름·내용·수정 시각을 그대로 둔다', async () => {
    const dir = tmpDir('torrents-readonly-')
    const file = write(dir, '알 수 없음.torrent', tor('SSIS-001'))
    const before = fs.readFileSync(file)
    expect(await scanTorrents(dir)).toMatchObject({ files: 1 })
    write(dir, 'IPX-002.torrent')
    expect(await scanTorrents(dir)).toMatchObject({ files: 2 })
    expect(fs.readdirSync(dir).sort()).toEqual(['IPX-002.torrent', '알 수 없음.torrent'].sort())
    expect(fs.readFileSync(file)).toEqual(before)
    expect(fs.statSync(file).mtimeMs).toBe(T0)
  })
})

describe('토렌트 캐시 모양 확인', () => {
  const folder = path.resolve('tests/.tmp/torrents')
  const snapshot = { scannedAt: T0, files: 3, unmatched: 1, entries: [{ code: 'SSIS-001', at: T0, files: 2 }] }

  it('빈 기본과 정상 캐시를 읽는다', () => {
    expect(cleanTorrentState(undefined)).toEqual({ folder: '', snapshot: EMPTY_TORRENTS })
    expect(cleanTorrentState({ folder, snapshot })).toEqual({ folder, snapshot })
    expect(cleanTorrentState({ folder, snapshot: EMPTY_TORRENTS })).toEqual({ folder, snapshot: EMPTY_TORRENTS })
  })

  it('유효한 표준 품번·양수 시각·정수 개수만 남기고 중복의 가장 이른 시각을 합친다', () => {
    expect(
      cleanTorrentState({
        folder,
        snapshot: {
          ...snapshot,
          entries: [
            ...snapshot.entries,
            { code: 'SSIS-001', at: T0 - 1000, files: 1 },
            { code: 'ssis-001', at: T0, files: 1 },
            { code: '이상함', at: T0, files: 1 },
            { code: 'IPX-002', at: NaN, files: 1 },
            { code: 'IPX-003', at: 0, files: 1 },
            { code: 'IPX-004', at: T0, files: 0 },
            { code: 'IPX-005', at: T0, files: 1.5 },
            { code: 'IPX-006', at: T0, files: 4 },
            null,
          ],
        },
      }),
    ).toEqual({ folder, snapshot: { ...snapshot, entries: [{ code: 'SSIS-001', at: T0 - 1000, files: 3 }] } })
  })

  it('잘못된 상위 형식·폴더·읽은 시각·파일 수는 빈 기본으로 돌린다', () => {
    for (const raw of [
      null,
      { folder },
      { folder: 'x'.repeat(4097), snapshot },
      { folder: 'a\0b', snapshot },
      { folder, snapshot: { ...snapshot, scannedAt: Infinity } },
      { folder, snapshot: { ...snapshot, scannedAt: null } },
      { folder, snapshot: { ...snapshot, files: -1 } },
      { folder, snapshot: { ...snapshot, unmatched: 4 } },
      { folder, snapshot: { ...snapshot, entries: {} } },
    ])
      expect(cleanTorrentState(raw)).toEqual({ folder: '', snapshot: EMPTY_TORRENTS })
  })
})
