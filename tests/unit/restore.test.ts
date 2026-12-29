// 백업 되살리기 (restore.ts): 예약 → 켤 때 적용. 소유자 기록을 덮어쓰는 길이라 tests/.tmp의 가짜 데이터 폴더로만 본다.
// 막기(끊긴 작업 기록), 옆 보관 확인, 도중 실패 때 원래 파일이 남는지, 남은 임시 파일 정리를 본다.
import fs from 'node:fs'
import path from 'node:path'
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest'
import { dailyBackup, listBackups, deleteBackups } from '../../src/main/backup'
import { DATA } from '../../src/main/dataFiles'
import {
  applyRestore,
  cancelRestore,
  pendingWorkReason,
  protectedRestoreSources,
  readRestoreRequest,
  RESTORE_RETRIES,
  RestoreSafetyError,
  restoreChoices,
  restoreNotice,
  scheduleRestore,
  type RestoreFs,
} from '../../src/main/restore'
import { cleanTmp, tmpDir } from './tmp'
import { makeService } from './videoFixture'

afterAll(() => cleanTmp())
afterEach(() => vi.restoreAllMocks())

const NOW = new Date(2026, 9, 12, 20, 15, 30)
/** 막을 까닭이 없다 (내 영상이 막지 않음) */
const free = () => null
const read = (data: string, f: string) => fs.readFileSync(path.join(data, f), 'utf8')
const write = (data: string, f: string, text: string) => {
  fs.mkdirSync(path.dirname(path.join(data, f)), { recursive: true })
  fs.writeFileSync(path.join(data, f), text)
}

/** 백업(2026-10-10)과 그 뒤에 바뀐 지금 기록이 있는 가짜 데이터 폴더 */
function setup(prefix: string): string {
  const data = tmpDir(prefix)
  write(data, DATA.library, '{"OLD-001":{}}')
  write(data, DATA.settings, '{"titleLang":"ja"}')
  write(data, DATA.videos, '{"roots":[{"id":"a","path":"X:\\\\old"}],"moves":[]}')
  dailyBackup(data, new Date(2026, 9, 10, 9))
  write(data, DATA.library, '{"OLD-001":{},"NEW-002":{}}')
  write(data, DATA.settings, '{"titleLang":"ko"}')
  write(data, DATA.videos, '{"roots":[{"id":"a","path":"X:\\\\new"}],"moves":[{"id":"m1"}]}')
  return data
}

/** 남은 앱의 임시 파일 (제자리 옆 .restore-*, 보관하다 만 .tmp 폴더) */
function leftovers(data: string): string[] {
  const out: string[] = []
  const walk = (dir: string) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name)
      if (/\.restore-.*\.(tmp|back)$/.test(e.name) || (e.isDirectory() && e.name.endsWith('.tmp'))) out.push(path.relative(data, p))
      if (e.isDirectory()) walk(p)
    }
  }
  walk(data)
  return out
}

const asideDir = (data: string) => path.join(data, DATA.beforeRestoreDir, '2026-10-12_201530')

describe('백업 되살리기: 예약', () => {
  it('출처는 날짜 백업과 되살리기 전 보관만, 파일은 백업 목록에 있고 그 출처에 있는 것만', () => {
    const data = setup('restore-schedule-')
    expect(() => scheduleRestore(data, '2026-10-10', [DATA.library], () => '파일을 옮기는 중입니다')).toThrow('옮기는 중')
    expect(() => scheduleRestore(data, '2026-10-09', [DATA.library], free)).toThrow('그 백업에 없는 파일')
    expect(() => scheduleRestore(data, '../2026-10-10', [DATA.library], free)).toThrow('찾지 못했습니다')
    expect(() => scheduleRestore(data, '2026-10-10', [DATA.videoIndex, 'x.json'], free)).toThrow('고르세요')
    expect(() => scheduleRestore(data, '2026-10-10', [DATA.follows], free)).toThrow('그 백업에 없는 파일')
    // 백업 목록 순서로 정리해 남긴다
    const req = scheduleRestore(data, '2026-10-10', [DATA.videos, DATA.library], free, 123)
    expect(req).toEqual({ from: '2026-10-10', files: [DATA.library, DATA.videos], at: 123 })
    expect(readRestoreRequest(data)).toEqual(req)
    cancelRestore(data)
    expect(readRestoreRequest(data)).toBeNull()
    // 예약은 아무 파일도 바꾸지 않는다
    expect(read(data, DATA.library)).toBe('{"OLD-001":{},"NEW-002":{}}')
  })

  it('백업의 내 영상 기록에 끊긴 작업 기록이 있으면 그 백업의 videos.json은 예약하지 않는다 (다른 파일은 된다)', () => {
    const data = setup('restore-schedule-pending-')
    write(data, path.join(DATA.backupDir, '2026-10-10', DATA.videos), '{"roots":[],"pendingMove":{"entry":{"from":[]},"subs":[]}}')
    expect(() => scheduleRestore(data, '2026-10-10', [DATA.videos], free)).toThrow('끊긴 옮기기 기록이 있어')
    expect(scheduleRestore(data, '2026-10-10', [DATA.library], free).files).toEqual([DATA.library])
  })

  it('반쯤 바뀐 세션에서 예약을 바꿔도 첫 보관과 실패 횟수를 유지하고 첫 보관은 정리하지 못한다', () => {
    const data = setup('restore-replace-retry-')
    const first = '2026-10-11_090000'
    write(data, path.join(DATA.beforeRestoreDir, first, DATA.library), '{"ORIGINAL":{}}')
    write(data, DATA.restoreRequest, JSON.stringify({ from: '2026-10-10', files: [DATA.library], at: 1, rollbackFailed: 2, firstAside: first }))
    const req = scheduleRestore(data, '2026-10-10', [DATA.settings], free, 123)
    // 화면에 보내는 예약에는 내부 실패 표시를 넣지 않는다.
    expect(req).toEqual({ from: '2026-10-10', files: [DATA.settings], at: 123 })
    expect(readRestoreRequest(data)).toEqual(req)
    expect(JSON.parse(read(data, DATA.restoreRequest))).toEqual({ ...req, rollbackFailed: 2, firstAside: first })
    expect(protectedRestoreSources(data)).toContain(`before-restore/${first}`)
    expect(() => deleteBackups(data, [`before-restore/${first}`])).toThrow('되살리기에 예약된 백업은 지울 수 없습니다')
    expect(read(path.join(data, DATA.beforeRestoreDir, first), DATA.library)).toBe('{"ORIGINAL":{}}')
  })

  it('중단된 바꿔 넣기 예약이 그대로 남았으면 새 예약으로 첫 보관을 덮지 않는다', () => {
    const data = setup('restore-replace-swap-')
    const req = { from: '2026-10-10', files: [DATA.library], at: 1, stage: 'swap', aside: '2026-10-11_090000' }
    write(data, DATA.restoreRequest, JSON.stringify(req))
    expect(() => scheduleRestore(data, '2026-10-10', [DATA.settings], free)).toThrow('중단된 되살리기 예약이 남아')
    expect(JSON.parse(read(data, DATA.restoreRequest))).toEqual(req)
  })

  it('끊긴 작업 기록: 옮기기·중복 정리는 늘 막고, 기록만 버린 옮기기가 남긴 것은 videos.json을 되살릴 때만 막는다', () => {
    expect(pendingWorkReason({ pendingMove: null, pendingDedupe: null, moveLeftovers: [], moveStranded: [] })).toBeNull()
    expect(pendingWorkReason(undefined)).toBeNull()
    for (const withVideos of [true, false]) {
      expect(pendingWorkReason({ pendingMove: { entry: {} } }, withVideos)).toContain('옮기기')
      expect(pendingWorkReason({ pendingDedupe: { staged: 'a', keep: 'b' } }, withVideos)).toContain('중복 정리')
    }
    expect(pendingWorkReason({ moveLeftovers: [['r', 'p']] })).toContain('임시 복사본')
    expect(pendingWorkReason({ moveStranded: [{ root: 'r' }] })).toContain('드라이브가 빠진 채')
    expect(pendingWorkReason({ moveLeftovers: [['r', 'p']], moveStranded: [{ root: 'r' }] }, false)).toBeNull()
  })

  it('기록만 버린 옮기기의 파일이 남아 있으면 videos.json은 예약하지 않고 다른 기록은 된다 (지금 기록과 켤 때 모두)', () => {
    const data = setup('restore-stranded-')
    write(data, DATA.videos, JSON.stringify({ roots: [], moveStranded: [{ root: 'r', dir: '', name: 'a.mp4', temp: 'a.mp4.cv-abc123.tmp', subs: [], at: 1 }] }))
    const block = (withVideos: boolean) => pendingWorkReason(JSON.parse(read(data, DATA.videos)), withVideos)
    expect(() => scheduleRestore(data, '2026-10-10', [DATA.library, DATA.videos], block)).toThrow('내 영상 설정은 되살릴 수 없습니다')
    scheduleRestore(data, '2026-10-10', [DATA.library], block)
    expect(applyRestore(data, NOW)!.error).toBeNull()
    expect(read(data, DATA.library)).toBe('{"OLD-001":{}}')
    // 켤 때도 같다: 예약 뒤에 생겼으면 videos.json은 되살리지 않는다
    write(data, DATA.restoreRequest, JSON.stringify({ from: '2026-10-10', files: [DATA.videos], at: 1 }))
    expect(applyRestore(data, NOW)!.error).toContain('드라이브가 빠진 채')
    expect(read(data, DATA.videos)).toContain('moveStranded')
  })

  it('켜 둔 동안은 내 영상 서비스의 지금 기록으로 막는다 (끊긴 옮기기 기록이 있으면)', async () => {
    const dir = tmpDir('restore-service-')
    write(path.join(dir, 'data'), DATA.videos, JSON.stringify({ roots: [], pendingMove: { entry: { from: ['r', 'a.mp4'] }, subs: [] } }))
    const svc = makeService(dir, { catalog: { isReady: false, busy: false, dbFile: '' } })
    try {
      expect(svc.restoreBlock()).toContain('끊긴 옮기기 기록')
    } finally {
      await svc.close()
    }
    const clean = tmpDir('restore-service-clean-')
    const svc2 = makeService(clean, { catalog: { isReady: false, busy: false, dbFile: '' } })
    try {
      expect(svc2.restoreBlock()).toBeNull()
    } finally {
      await svc2.close()
    }
  })

  it('고를 것: 날짜 백업(최신 먼저) 다음 되살리기 전 보관, 이상한 이름·만들다 만 폴더는 빼고 고른 백업 정리는 다른 보관을 지우지 않는다', () => {
    const data = setup('restore-choices-')
    dailyBackup(data, new Date(2026, 9, 11, 9))
    write(data, path.join(DATA.beforeRestoreDir, '2026-10-11_080000', DATA.library), '{}')
    write(data, path.join(DATA.beforeRestoreDir, '2026-10-11_090000.tmp', DATA.library), '{}')
    write(data, path.join(DATA.beforeRestoreDir, 'note', DATA.library), '{}')
    const c = restoreChoices(data, null)
    expect(c.sources.map((s) => s.from)).toEqual(['2026-10-11', '2026-10-10', 'monthly/2026-10', 'before-restore/2026-10-11_080000'])
    expect(c.sources[1].files.map((f) => [f.file, f.key])).toEqual([
      [DATA.library, 'library'],
      [DATA.settings, 'settings'],
      [DATA.videos, 'videos'],
    ])
    expect(c.current.map((f) => f.file)).toEqual([DATA.library, DATA.settings, DATA.videos])
    expect(c).toMatchObject({ request: null, blocked: null })
    deleteBackups(data, ['2026-10-10'])
    expect(
      listBackups(data)
        .filter((b) => b.kind === 'daily')
        .map((b) => b.day),
    ).toEqual(['2026-10-11'])
    expect(fs.existsSync(path.join(data, DATA.beforeRestoreDir, '2026-10-11_080000', DATA.library))).toBe(true)
  })
})

describe('백업 되살리기: 켤 때 적용', () => {
  it('예약이 없으면 아무것도 하지 않는다', () => {
    const data = setup('restore-none-')
    expect(applyRestore(data, NOW)).toBeNull()
    expect(fs.existsSync(path.join(data, DATA.beforeRestoreDir))).toBe(false)
  })

  it('되살린 내 영상 기록의 휴지통 예약은 비운다 (취소한 예약이 되살아나지 않게). 백업과 나머지 기록은 그대로', () => {
    const data = setup('restore-trash-queue-')
    const old = { roots: [{ id: 'a', path: 'X:/old' }], moves: [], ratingQueue: [{ id: 'r' }], trashQueue: [{ id: 't' }] }
    const backup = path.join(DATA.backupDir, '2026-10-10', DATA.videos)
    write(data, backup, JSON.stringify(old))
    scheduleRestore(data, '2026-10-10', [DATA.videos], free)
    expect(applyRestore(data, NOW)).toMatchObject({ error: null, files: [DATA.videos] })
    expect(JSON.parse(read(data, DATA.videos))).toEqual({ ...old, trashQueue: [] })
    expect(JSON.parse(read(data, backup))).toEqual(old)
  })

  it('고른 파일만 되살리고, 지금 파일은 before-restore\\시각에 보관하며, 예약은 지운다', () => {
    const data = setup('restore-apply-')
    scheduleRestore(data, '2026-10-10', [DATA.library, DATA.videos], free)
    const r = applyRestore(data, NOW)!
    expect(r).toEqual({ from: '2026-10-10', files: [DATA.library, DATA.videos], aside: asideDir(data), error: null })
    expect(read(data, DATA.library)).toBe('{"OLD-001":{}}')
    expect(read(data, DATA.videos)).toContain('X:\\\\old')
    // 고르지 않은 설정은 그대로
    expect(read(data, DATA.settings)).toBe('{"titleLang":"ko"}')
    // 되살리기 전 파일은 옆에 보관
    expect(read(asideDir(data), DATA.library)).toBe('{"OLD-001":{},"NEW-002":{}}')
    expect(read(asideDir(data), DATA.videos)).toContain('"m1"')
    expect(fs.existsSync(path.join(asideDir(data), DATA.settings))).toBe(false)
    expect(readRestoreRequest(data)).toBeNull()
    expect(fs.existsSync(path.join(data, DATA.restoreRequest))).toBe(false)
    expect(leftovers(data)).toEqual([])
    expect(restoreNotice(r, data)).toBe('백업(2026-10-10)에서 기록 2개를 되살렸습니다. 되살리기 전 파일은 data\\backup\\before-restore\\2026-10-12_201530에 있습니다')
    // 한 번만 적용한다
    expect(applyRestore(data, NOW)).toBeNull()

    // 되살리기 전 보관에서 다시 되살리면 처음 모습으로 돌아간다 (그때도 지금 파일은 새 보관에)
    scheduleRestore(data, 'before-restore/2026-10-12_201530', [DATA.library, DATA.videos], free)
    const back = applyRestore(data, NOW)!
    expect(back.error).toBeNull()
    expect(back.aside).toBe(`${asideDir(data)}-2`)
    expect(read(data, DATA.library)).toBe('{"OLD-001":{},"NEW-002":{}}')
    expect(read(data, DATA.videos)).toContain('"m1"')
    expect(read(`${asideDir(data)}-2`, DATA.library)).toBe('{"OLD-001":{}}')
  })

  it('지금 없는 파일도 되살린다 (보관할 것이 없다)', () => {
    const data = setup('restore-absent-')
    fs.rmSync(path.join(data, DATA.settings))
    scheduleRestore(data, '2026-10-10', [DATA.settings], free)
    const r = applyRestore(data, NOW)!
    expect(r.error).toBeNull()
    expect(read(data, DATA.settings)).toBe('{"titleLang":"ja"}')
    expect(fs.readdirSync(asideDir(data))).toEqual([])
  })

  it('지금 내 영상 기록에 끊긴 작업 기록이 있으면 아무 파일도 되살리지 않는다 (예약은 지우고 알린다)', () => {
    const data = setup('restore-block-now-')
    scheduleRestore(data, '2026-10-10', [DATA.library], free)
    // 예약 뒤에 옮기다 꺼졌다
    write(data, DATA.videos, '{"roots":[],"pendingMove":{"entry":{"from":["a"]},"subs":[]}}')
    const r = applyRestore(data, NOW)!
    expect(r).toMatchObject({ files: [], aside: null })
    expect(r.error).toContain('끊긴 옮기기 기록')
    expect(read(data, DATA.library)).toBe('{"OLD-001":{},"NEW-002":{}}')
    expect(fs.existsSync(path.join(data, DATA.beforeRestoreDir))).toBe(false)
    expect(readRestoreRequest(data)).toBeNull()
    expect(restoreNotice(r, data)).toMatch(/^백업을 되살리지 않았습니다: 끊긴 옮기기 기록.*지금 기록은 그대로입니다$/)
  })

  it('남은 임시 복사본(moveLeftovers)이 있으면 videos.json은 막고(다른 기록은 된다), 깨진 지금 videos.json은 끊긴 기록이 없는 것으로 본다', () => {
    const data = setup('restore-block-leftovers-')
    write(data, DATA.videos, '{"roots":[],"moveLeftovers":[["a","x.cv-1.tmp"]]}')
    scheduleRestore(data, '2026-10-10', [DATA.library, DATA.videos], free)
    expect(applyRestore(data, NOW)!.error).toContain('임시 복사본')
    expect(read(data, DATA.library)).toBe('{"OLD-001":{},"NEW-002":{}}')
    scheduleRestore(data, '2026-10-10', [DATA.library], free)
    expect(applyRestore(data, NOW)!.error).toBeNull()

    write(data, DATA.videos, '{"roots": [')
    scheduleRestore(data, '2026-10-10', [DATA.videos], free)
    const r = applyRestore(data, NOW)!
    expect(r.error).toBeNull()
    expect(read(data, DATA.videos)).toContain('X:\\\\old')
  })

  it('되살릴 백업의 videos.json에 끊긴 작업 기록이 있으면 (예약 뒤에 바뀌었어도) 되살리지 않는다', () => {
    const data = setup('restore-block-backup-')
    scheduleRestore(data, '2026-10-10', [DATA.library, DATA.videos], free)
    write(data, path.join(DATA.backupDir, '2026-10-10', DATA.videos), '{"roots":[],"pendingDedupe":{"staged":"a","keep":"b"}}')
    const r = applyRestore(data, NOW)!
    expect(r.error).toContain('그 백업의 내 영상 기록에 끊긴 중복 정리 기록')
    expect(read(data, DATA.library)).toBe('{"OLD-001":{},"NEW-002":{}}')
  })

  it('깨진 백업 파일은 되살리지 않는다 (기본값으로 시작하게 되므로). 재생 로그(.jsonl)는 읽히기만 하면 된다', () => {
    const data = setup('restore-broken-')
    write(data, path.join(DATA.backupDir, '2026-10-10', DATA.settings), '{"titleLang":')
    write(data, path.join(DATA.backupDir, '2026-10-10', DATA.plays), '{"kind":"play"}\n{"kind":"pl')
    scheduleRestore(data, '2026-10-10', [DATA.library, DATA.settings], free)
    const r = applyRestore(data, NOW)!
    expect(r.error).toContain(`백업 파일을 읽지 못했습니다: ${DATA.settings}`)
    expect(read(data, DATA.library)).toBe('{"OLD-001":{},"NEW-002":{}}')

    scheduleRestore(data, '2026-10-10', [DATA.plays], free)
    expect(applyRestore(data, NOW)!.error).toBeNull()
    expect(read(data, DATA.plays)).toBe('{"kind":"play"}\n{"kind":"pl')
  })
})

describe('백업 되살리기: 도중 실패하면 원래 파일이 남는다', () => {
  /** 실제 파일 작업에 끼어들어 정해진 때 실패하게 한다 */
  function failing(when: (op: 'copy' | 'rename', from: string, to: string) => boolean): RestoreFs {
    return {
      copy: (from, to) => {
        if (when('copy', from, to)) throw Object.assign(new Error('복사 실패 (시험)'), { code: 'EIO' })
        fs.mkdirSync(path.dirname(to), { recursive: true })
        fs.copyFileSync(from, to)
      },
      rename: (from, to) => {
        if (when('rename', from, to)) throw Object.assign(new Error('이름 바꾸기 실패 (시험)'), { code: 'EPERM' })
        // 방금 만든 폴더를 Windows(색인·백신)가 잠깐 잡아 진짜 EPERM이 날 수 있다: 앱(renameRetry)처럼 몇 번 다시 한다
        for (let i = 1; ; i++) {
          try {
            fs.renameSync(from, to)
            return
          } catch (e) {
            if (i >= 10 || (e as NodeJS.ErrnoException).code !== 'EPERM') throw e
            Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 50 * i)
          }
        }
      },
    }
  }
  const before = (data: string) => [read(data, DATA.library), read(data, DATA.settings), read(data, DATA.videos)]

  it('옆 보관을 못 하면 아무것도 바꾸지 않고 보관하다 만 폴더도 남기지 않는다', () => {
    const data = setup('restore-fail-aside-')
    const was = before(data)
    scheduleRestore(data, '2026-10-10', [DATA.library, DATA.settings], free)
    const r = applyRestore(
      data,
      NOW,
      failing((op, _from, to) => op === 'copy' && to.includes('before-restore') && to.endsWith('settings.json')),
    )!
    expect(r.error).toContain('옆에 보관하지 못해 되살리지 않았습니다')
    expect(before(data)).toEqual(was)
    expect(fs.readdirSync(path.join(data, DATA.beforeRestoreDir))).toEqual([])
    expect(leftovers(data)).toEqual([])
  })

  it('보관한 폴더의 이름을 바꾸지 못해도 아무것도 바꾸지 않는다', () => {
    const data = setup('restore-fail-aside-rename-')
    const was = before(data)
    scheduleRestore(data, '2026-10-10', [DATA.library], free)
    const r = applyRestore(
      data,
      NOW,
      failing((op, from) => op === 'rename' && from.endsWith('.tmp') && from.includes('before-restore')),
    )!
    expect(r.error).toContain('옆에 보관하지 못해')
    expect(before(data)).toEqual(was)
    expect(leftovers(data)).toEqual([])
  })

  it('백업 파일을 제자리 옆에 복사하지 못하면 임시 파일과 보관 폴더를 지우고 그만둔다', () => {
    const data = setup('restore-fail-stage-')
    const was = before(data)
    scheduleRestore(data, '2026-10-10', [DATA.library, DATA.videos], free)
    const r = applyRestore(
      data,
      NOW,
      failing((op, from) => op === 'copy' && from.includes(`${path.sep}2026-10-10${path.sep}videos`)),
    )!
    expect(r.error).toContain('백업 파일을 복사하지 못해 되살리지 않았습니다')
    expect(before(data)).toEqual(was)
    expect(fs.existsSync(asideDir(data))).toBe(false)
    expect(leftovers(data)).toEqual([])
  })

  it('바꿔 넣다가 두 번째 파일에서 실패하면 첫 파일을 보관한 것으로 되돌린다', () => {
    const data = setup('restore-fail-swap-')
    const was = before(data)
    scheduleRestore(data, '2026-10-10', [DATA.library, DATA.settings, DATA.videos], free)
    const r = applyRestore(
      data,
      NOW,
      failing((op, from) => op === 'rename' && from.includes('settings.json.restore-')),
    )!
    expect(r.error).toContain('되살리다 실패했습니다')
    expect(r.failedRollback).toBeUndefined()
    expect(before(data)).toEqual(was)
    // 보관한 폴더는 남는다 (원래 파일의 사본)
    expect(read(asideDir(data), DATA.library)).toBe(was[0])
    expect(leftovers(data)).toEqual([])
    expect(readRestoreRequest(data)).toBeNull()
  })

  it('되돌리기마저 실패하면 원래 파일이 있는 곳을 알린다', () => {
    const data = setup('restore-fail-rollback-')
    scheduleRestore(data, '2026-10-10', [DATA.library, DATA.settings], free)
    const r = applyRestore(
      data,
      NOW,
      failing((op, from) => (op === 'rename' && from.includes('settings.json.restore-')) || (op === 'copy' && from.includes('before-restore'))),
    )!
    expect(r.failedRollback).toBe(true)
    expect(restoreNotice(r, data)).toContain('원래 파일은 data\\backup\\before-restore\\2026-10-12_201530에 있습니다')
    expect(read(asideDir(data), DATA.library)).toBe('{"OLD-001":{},"NEW-002":{}}')
    expect(leftovers(data)).toEqual([])
  })

  it('지난번 되살리기가 도중에 꺼져 남은 앱의 임시 파일은 다음 적용 때 지운다', () => {
    const data = setup('restore-leftovers-')
    write(data, `${DATA.library}.restore-2026-10-11_000000.tmp`, 'x')
    write(data, `${DATA.videos}.restore-2026-10-11_000000.back`, 'x')
    write(data, path.join(DATA.beforeRestoreDir, '2026-10-11_000000.tmp', DATA.library), 'x')
    scheduleRestore(data, '2026-10-10', [DATA.settings], free)
    expect(applyRestore(data, NOW)!.error).toBeNull()
    expect(leftovers(data)).toEqual([])
    expect(read(data, DATA.library)).toBe('{"OLD-001":{},"NEW-002":{}}')
  })

  it('바꿔 넣기 직전 예약 파일에 단계와 처음 보관한 폴더를 적어 둔다', () => {
    const data = setup('restore-stage-')
    scheduleRestore(data, '2026-10-10', [DATA.library], free)
    let seen: unknown = null
    const r = applyRestore(
      data,
      NOW,
      failing((op, from) => {
        if (op === 'rename' && from.includes('.restore-') && !seen) seen = JSON.parse(read(data, DATA.restoreRequest))
        return false
      }),
    )!
    expect(r.error).toBeNull()
    expect(seen).toMatchObject({ from: '2026-10-10', files: [DATA.library], stage: 'swap', aside: '2026-10-12_201530' })
    // 화면에는 단계를 보이지 않는다
    expect(fs.existsSync(path.join(data, DATA.restoreRequest))).toBe(false)
  })

  /** 바꿔 넣다 꺼진 모습: 처음 보관에 원래 파일, library만 백업 것으로 바뀜, 예약 파일에 단계, 남은 임시 파일 */
  function crashedMidSwap(prefix: string) {
    const data = setup(prefix)
    const was = before(data)
    const first = '2026-10-11_090000'
    write(data, path.join(DATA.beforeRestoreDir, first, DATA.library), read(data, DATA.library))
    write(data, path.join(DATA.beforeRestoreDir, first, DATA.videos), read(data, DATA.videos))
    write(data, DATA.library, read(data, path.join(DATA.backupDir, '2026-10-10', DATA.library)))
    write(data, `${DATA.videos}.restore-${first}.tmp`, 'half')
    write(data, DATA.restoreRequest, JSON.stringify({ from: '2026-10-10', files: [DATA.library, DATA.videos], at: 1, stage: 'swap', aside: first }))
    return { data, was, first }
  }

  /** 실패 횟수만 남기는 예약 저장과 그 뒤의 삭제·격리·무효화를 각각 막는다. 진짜 파일은 이 시험 폴더에만 있다. */
  function blockRetryRequest(data: string, remove = false, quarantine = false, invalidate = false): void {
    const reqFile = path.join(data, DATA.restoreRequest)
    const rename = fs.renameSync.bind(fs)
    const rm = fs.rmSync.bind(fs)
    const open = fs.openSync.bind(fs)
    const blocked = () => Object.assign(new Error('예약 작업 실패 (시험)'), { code: 'EIO' })
    vi.spyOn(fs, 'renameSync').mockImplementation((from, to) => {
      if (String(from) === `${reqFile}.tmp` || (quarantine && String(from) === reqFile)) throw blocked()
      return rename(from, to)
    })
    vi.spyOn(fs, 'rmSync').mockImplementation((file, options) => {
      if (remove && String(file) === reqFile) throw blocked()
      return rm(file, options)
    })
    vi.spyOn(fs, 'openSync').mockImplementation((file, flags, mode) => {
      if (invalidate && String(file) === reqFile && flags === 'w') throw blocked()
      return open(file, flags, mode)
    })
  }

  it('바꿔 넣다 꺼졌으면 다시 켤 때 새로 보관하지 않고 처음 보관(원래 파일)으로 이어서 마친다', () => {
    const { data, was, first } = crashedMidSwap('restore-resume-')
    const r = applyRestore(data, NOW)!
    expect(r).toMatchObject({ error: null, resumed: true, aside: path.join(data, DATA.beforeRestoreDir, first), files: [DATA.library, DATA.videos] })
    expect(read(data, DATA.library)).toBe('{"OLD-001":{}}')
    expect(read(data, DATA.videos)).toContain('X:\\\\old')
    // 반쯤 바뀐 파일을 새로 보관하지 않는다. 처음 보관에는 원래 파일이 그대로
    expect(fs.readdirSync(path.join(data, DATA.beforeRestoreDir))).toEqual([first])
    expect(read(path.join(data, DATA.beforeRestoreDir, first), DATA.library)).toBe(was[0])
    expect(leftovers(data)).toEqual([])
    expect(restoreNotice(r, data)).toBe(
      `지난번에 도중에 꺼진 되살리기를 이어서 마쳤습니다. 백업(2026-10-10)에서 기록 2개를 되살렸습니다. 되살리기 전 파일은 data\\backup\\before-restore\\${first}에 있습니다`,
    )
  })

  it('이어서 하다 실패하면 지난번에 바꾼 것까지 처음 보관한 원래 파일로 모두 되돌린다', () => {
    const { data, was } = crashedMidSwap('restore-resume-fail-')
    const r = applyRestore(
      data,
      NOW,
      failing((op, from) => op === 'copy' && from.includes(`${path.sep}2026-10-10${path.sep}videos`)),
    )!
    expect(r).toMatchObject({ resumed: true })
    expect(r.error).toContain('되살리다 실패했습니다')
    expect(r.failedRollback).toBeUndefined()
    expect(before(data)).toEqual(was)
    expect(leftovers(data)).toEqual([])
    expect(fs.existsSync(path.join(data, DATA.restoreRequest))).toBe(false)
  })

  it('이어 하다 백업을 읽지 못하면(잡혀 있음·깨짐) 반쯤 바뀐 채 두지 않고 처음 보관한 원래 파일로 되돌리고 그 폴더를 알린다', () => {
    const { data, was, first } = crashedMidSwap('restore-resume-badbackup-')
    write(data, path.join(DATA.backupDir, '2026-10-10', DATA.videos), '{"roots":')
    const r = applyRestore(data, NOW)!
    expect(r).toMatchObject({ resumed: true, aside: path.join(data, DATA.beforeRestoreDir, first), files: [] })
    expect(r.failedRollback).toBeUndefined()
    expect(before(data)).toEqual(was)
    expect(fs.existsSync(path.join(data, DATA.restoreRequest))).toBe(false)
    expect(leftovers(data)).toEqual([])
    expect(restoreNotice(r, data)).toBe(
      `지난번에 도중에 꺼진 되살리기를 마치지 못해 원래 기록으로 되돌렸습니다: 백업 파일을 읽지 못했습니다: ${DATA.videos} (${r.error!.split(`${DATA.videos} (`)[1].slice(0, -1)}). 원래 파일은 data\\backup\\before-restore\\${first}에도 있습니다`,
    )
  })

  it('이어 하다 백업 출처가 사라졌어도 원래 파일로 되돌린다', () => {
    const { data, was } = crashedMidSwap('restore-resume-nosource-')
    fs.rmSync(path.join(data, DATA.backupDir, '2026-10-10'), { recursive: true })
    const r = applyRestore(data, NOW)!
    expect(r).toMatchObject({ resumed: true })
    expect(r.error).toContain('백업 파일을 읽지 못했습니다')
    expect(before(data)).toEqual(was)
  })

  it('이어 하다 되돌리기마저 못 하면 바꿔 넣기 단계를 지우고 실패 표시만 남긴다: 다음에 켤 때는 지금 파일을 새로 보관하고 검사한 뒤 다시 한다', () => {
    const { data, was, first } = crashedMidSwap('restore-resume-stuck-')
    const backupVideos = read(data, path.join(DATA.backupDir, '2026-10-10', DATA.videos))
    write(data, path.join(DATA.backupDir, '2026-10-10', DATA.videos), '{"roots":')
    const r = applyRestore(
      data,
      NOW,
      failing((op, from) => op === 'copy' && from.includes('before-restore')),
    )!
    expect(r).toMatchObject({ resumed: true, failedRollback: true, rollbackFailed: 1 })
    expect(restoreNotice(r, data)).toContain(
      `원래 파일은 data\\backup\\before-restore\\${first}에 있습니다. 다음에 켤 때 지금 파일을 먼저 보관하고 다시 합니다 (1/${RESTORE_RETRIES})`,
    )
    const req = JSON.parse(read(data, DATA.restoreRequest))
    expect(req).toMatchObject({ rollbackFailed: 1, firstAside: first })
    expect(req.stage).toBeUndefined()
    // 그 세션에 쓰인 기록: 반쯤 바뀐 library를 고쳤다
    write(data, DATA.library, '{"SESSION":{}}')
    // 다음에 켤 때: 이어 하기가 아니라 처음부터 (지금 파일을 새로 보관한 뒤 바꾼다)
    write(data, path.join(DATA.backupDir, '2026-10-10', DATA.videos), backupVideos)
    const again = applyRestore(data, NOW)!
    expect(again).toMatchObject({ error: null, firstAside: path.join(data, DATA.beforeRestoreDir, first) })
    expect(again.resumed).toBeUndefined()
    expect(again.aside).toBe(asideDir(data))
    expect(read(asideDir(data), DATA.library)).toBe('{"SESSION":{}}')
    expect(read(data, DATA.library)).toBe('{"OLD-001":{}}')
    expect(read(path.join(data, DATA.beforeRestoreDir, first), DATA.library)).toBe(was[0])
    expect(restoreNotice(again, data)).toContain(`처음 되살리기 전의 원래 파일은 data\\backup\\before-restore\\${first}에 있습니다`)
    expect(fs.existsSync(path.join(data, DATA.restoreRequest))).toBe(false)
  })

  it('되돌리기에 실패한 뒤 다시 할 때도 끊긴 작업 검사를 한다 (그 세션에 생긴 옮기기 진행 기록을 덮지 않는다)', () => {
    const data = setup('restore-retry-pending-')
    write(data, DATA.restoreRequest, JSON.stringify({ from: '2026-10-10', files: [DATA.library, DATA.videos], at: 1, rollbackFailed: 1, firstAside: '2026-10-11_090000' }))
    write(data, DATA.videos, '{"roots":[],"pendingMove":{"entry":{"from":["a"]},"subs":[]}}')
    const r = applyRestore(data, NOW)!
    expect(r.error).toContain('끊긴 옮기기 기록')
    expect(read(data, DATA.videos)).toContain('pendingMove')
    expect(restoreNotice(r, data)).toContain('처음 되살리기 전의 원래 파일은 data\\backup\\before-restore\\2026-10-11_090000에 있습니다')
    expect(restoreNotice(r, data)).toContain('지금 기록은 일부만 바뀌었을 수 있습니다')
    expect(restoreNotice(r, data)).not.toContain('지금 기록은 그대로입니다')
  })

  it('반쯤 바뀐 기록을 다시 바꾸다 실패해 이번 시도를 되돌렸어도 전체가 원래대로라고 알리지 않는다', () => {
    const data = setup('restore-retry-rollback-ok-')
    const was = before(data)
    const first = '2026-10-11_090000'
    write(data, path.join(DATA.beforeRestoreDir, first, DATA.library), '{"ORIGINAL":{}}')
    write(data, DATA.restoreRequest, JSON.stringify({ from: '2026-10-10', files: [DATA.library, DATA.settings], at: 1, rollbackFailed: 1, firstAside: first }))
    const r = applyRestore(
      data,
      NOW,
      failing((op, from) => op === 'rename' && from.includes('settings.json.restore-')),
    )!
    expect(r).toMatchObject({ rollbackFailed: 1, firstAside: path.join(data, DATA.beforeRestoreDir, first) })
    expect(r.failedRollback).toBeUndefined()
    expect(before(data)).toEqual(was)
    expect(restoreNotice(r, data)).toContain('지금 기록은 일부만 바뀌었을 수 있습니다')
    expect(restoreNotice(r, data)).not.toContain('지금 기록은 그대로입니다')
  })

  it('다시 할 예약도 못 쓰면 옛 바꿔 넣기 예약을 지워 다음 실행에서 그 세션 기록을 덮지 않는다', () => {
    const { data, was, first } = crashedMidSwap('restore-retry-request-write-fail-')
    write(data, path.join(DATA.backupDir, '2026-10-10', DATA.videos), '{"roots":')
    blockRetryRequest(data)
    const r = applyRestore(
      data,
      NOW,
      failing((op, from) => op === 'copy' && from.includes('before-restore')),
    )!
    expect(r).toMatchObject({ failedRollback: true, rollbackFailed: 1, retrySaveFailed: true })
    expect(readRestoreRequest(data)).toBeNull()
    expect(fs.existsSync(path.join(data, DATA.restoreRequest))).toBe(false)
    expect(read(path.join(data, DATA.beforeRestoreDir, first), DATA.library)).toBe(was[0])
    const notice = restoreNotice(r, data)!
    expect(notice).toContain('다시 할 예약을 저장하지 못했습니다')
    expect(notice).toContain(`원래 파일은 data\\backup\\before-restore\\${first}에 있습니다`)
    expect(notice).not.toContain('다음에 켤 때 지금 파일을 먼저 보관하고 다시 합니다')
    write(data, DATA.library, '{"SESSION":{}}')
    expect(applyRestore(data, NOW)).toBeNull()
    expect(read(data, DATA.library)).toBe('{"SESSION":{}}')
  })

  it('재시도의 바꿔 넣기를 이어 하다 되돌렸을 때 첫 원본 보관과 이번 시도 전 보관을 구별해 알린다', () => {
    const { data, first } = crashedMidSwap('restore-retry-resume-rollback-ok-')
    const original = '2026-10-09_080000'
    const req = JSON.parse(read(data, DATA.restoreRequest))
    write(data, DATA.restoreRequest, JSON.stringify({ ...req, rollbackFailed: 1, firstAside: original }))
    write(data, path.join(DATA.backupDir, '2026-10-10', DATA.videos), '{"roots":')
    const r = applyRestore(data, NOW)!
    expect(r).toMatchObject({ resumed: true, rollbackFailed: 1 })
    expect(r.failedRollback).toBeUndefined()
    const notice = restoreNotice(r, data)!
    expect(notice).toContain('이번에 바꾸기 전 기록으로 되돌렸습니다')
    expect(notice).toContain(`이번에 바꾸기 전 파일은 data\\backup\\before-restore\\${first}에 있습니다`)
    expect(notice).toContain(`처음 되살리기 전의 원래 파일은 data\\backup\\before-restore\\${original}에 있습니다`)
    expect(notice).not.toContain(`원래 파일은 data\\backup\\before-restore\\${first}`)
  })

  it('다시 할 예약 쓰기와 삭제가 모두 실패하면 옛 예약을 보관 폴더로 격리해 자동 재개를 막는다', () => {
    const { data, first } = crashedMidSwap('restore-retry-request-quarantine-')
    write(data, path.join(DATA.backupDir, '2026-10-10', DATA.videos), '{"roots":')
    blockRetryRequest(data, true)
    const r = applyRestore(
      data,
      NOW,
      failing((op, from) => op === 'copy' && from.includes('before-restore')),
    )!
    expect(r).toMatchObject({ retrySaveFailed: true })
    expect(fs.existsSync(path.join(data, DATA.restoreRequest))).toBe(false)
    expect(JSON.parse(read(path.join(data, DATA.beforeRestoreDir, first), path.basename(DATA.restoreRequest)))).toMatchObject({ stage: 'swap', aside: first })
    write(data, DATA.library, '{"SESSION":{}}')
    expect(applyRestore(data, NOW)).toBeNull()
    expect(read(data, DATA.library)).toBe('{"SESSION":{}}')
  })

  it('옛 예약을 지우거나 격리하지 못해도 직접 무효화하면 다음 실행에서 바꿔 넣기를 이어 하지 않는다', () => {
    const { data } = crashedMidSwap('restore-retry-request-invalidate-')
    write(data, path.join(DATA.backupDir, '2026-10-10', DATA.videos), '{"roots":')
    blockRetryRequest(data, true, true)
    expect(
      applyRestore(
        data,
        NOW,
        failing((op, from) => op === 'copy' && from.includes('before-restore')),
      ),
    ).toMatchObject({ retrySaveFailed: true })
    expect(read(data, DATA.restoreRequest)).toBe('null')
    vi.restoreAllMocks()
    write(data, DATA.library, '{"SESSION":{}}')
    expect(applyRestore(data, NOW)!.error).toContain('예약 파일을 읽지 못했습니다')
    expect(read(data, DATA.library)).toBe('{"SESSION":{}}')
  })

  it('격리할 이름에 이미 보관한 예약이 있으면 덮어쓰지 않고 현재 예약만 무효화한다', () => {
    const { data, first } = crashedMidSwap('restore-retry-request-saved-')
    const saved = path.join(DATA.beforeRestoreDir, first, path.basename(DATA.restoreRequest))
    write(data, saved, '{"SAVED":true}')
    write(data, path.join(DATA.backupDir, '2026-10-10', DATA.videos), '{"roots":')
    blockRetryRequest(data, true)
    expect(
      applyRestore(
        data,
        NOW,
        failing((op, from) => op === 'copy' && from.includes('before-restore')),
      ),
    ).toMatchObject({ retrySaveFailed: true })
    expect(read(data, saved)).toBe('{"SAVED":true}')
    expect(read(data, DATA.restoreRequest)).toBe('null')
  })

  it('예약 쓰기·삭제·격리·무효화가 모두 불가능하면 첫 보관 위치를 알리는 시작 중단 오류를 던진다', () => {
    const { data, first } = crashedMidSwap('restore-retry-request-unsafe-')
    write(data, path.join(DATA.backupDir, '2026-10-10', DATA.videos), '{"roots":')
    blockRetryRequest(data, true, true, true)
    let error: unknown
    try {
      applyRestore(
        data,
        NOW,
        failing((op, from) => op === 'copy' && from.includes('before-restore')),
      )
    } catch (e) {
      error = e
    }
    expect(error).toBeInstanceOf(RestoreSafetyError)
    expect((error as Error).message).toContain(`처음 되살리기 전의 원래 파일은 ${path.join(data, DATA.beforeRestoreDir, first)}에 있습니다`)
    expect(JSON.parse(read(data, DATA.restoreRequest))).toMatchObject({ stage: 'swap', aside: first })
  })

  it('재시도 한도를 넘긴 예약도 삭제가 막혔으면 격리해 다음 실행에서 이어 하지 않는다', () => {
    const { data, first } = crashedMidSwap('restore-giveup-request-quarantine-')
    const req = JSON.parse(read(data, DATA.restoreRequest))
    write(data, DATA.restoreRequest, JSON.stringify({ ...req, rollbackFailed: RESTORE_RETRIES - 1, firstAside: first }))
    write(data, path.join(DATA.backupDir, '2026-10-10', DATA.videos), '{"roots":')
    blockRetryRequest(data, true)
    expect(
      applyRestore(
        data,
        NOW,
        failing((op, from) => op === 'copy' && from.includes('before-restore')),
      ),
    ).toMatchObject({ gaveUp: true, rollbackFailed: RESTORE_RETRIES })
    expect(applyRestore(data, NOW)).toBeNull()
  })

  it(`되돌리기 실패가 ${RESTORE_RETRIES}번이 되면 예약을 지우고 두 보관 폴더를 알린다`, () => {
    const { data, first } = crashedMidSwap('restore-giveup-')
    const req = JSON.parse(read(data, DATA.restoreRequest))
    write(data, DATA.restoreRequest, JSON.stringify({ ...req, rollbackFailed: RESTORE_RETRIES - 1, firstAside: '2026-10-09_080000' }))
    write(data, path.join(DATA.backupDir, '2026-10-10', DATA.videos), '{"roots":')
    const r = applyRestore(
      data,
      NOW,
      failing((op, from) => op === 'copy' && from.includes('before-restore')),
    )!
    expect(r).toMatchObject({ gaveUp: true, rollbackFailed: RESTORE_RETRIES })
    expect(fs.existsSync(path.join(data, DATA.restoreRequest))).toBe(false)
    const text = restoreNotice(r, data)!
    expect(text).toContain(`${RESTORE_RETRIES}번 해서 되지 않아 그만두었습니다`)
    expect(text).toContain('원래 파일은 data\\backup\\before-restore\\2026-10-09_080000에')
    expect(text).toContain(`이번에 바꾸기 전 파일은 data\\backup\\before-restore\\${first}에 있습니다`)
  })

  it('되돌릴 때 "없던 파일"은 바꿔 넣기 전에 적은 목록으로만 판단한다 (보관에 없다는 것만으로 지우지 않는다)', () => {
    const { data, first } = crashedMidSwap('restore-absent-list-')
    const req = JSON.parse(read(data, DATA.restoreRequest))
    write(data, DATA.restoreRequest, JSON.stringify({ ...req, absent: [] }))
    // 보관에서 library가 사라졌다 (그래도 원래 있던 파일이라 지우지 않는다)
    fs.rmSync(path.join(data, DATA.beforeRestoreDir, first, DATA.library))
    write(data, path.join(DATA.backupDir, '2026-10-10', DATA.videos), '{"roots":')
    const r = applyRestore(data, NOW)!
    expect(r).toMatchObject({ failedRollback: true })
    expect(fs.existsSync(path.join(data, DATA.library))).toBe(true)
  })

  it('예약 파일이 깨졌으면 아무것도 하지 않고 지운다', () => {
    const data = setup('restore-bad-request-')
    write(data, DATA.restoreRequest, '{"from":')
    const r = applyRestore(data, NOW)!
    expect(r.error).toContain('예약 파일을 읽지 못했습니다')
    expect(fs.existsSync(path.join(data, DATA.restoreRequest))).toBe(false)
  })
})
