// 백업 삭제는 tests/.tmp의 가짜 data/backup 안에서만 검증한다. 영상·원래 기록·연결 밖 파일이 남는지도 본다.
import fs from 'node:fs'
import path from 'node:path'
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest'
import { backupCutoff, backupsBefore, type BackupInfo } from '../../src/shared/backup'
import { dailyBackup, deleteBackups, listBackups, manualBackup } from '../../src/main/backup'
import { assertBackupPath } from '../../src/main/backupPaths'
import { DATA } from '../../src/main/dataFiles'
import { applyRestore, cancelRestore, restoreChoices, scheduleRestore } from '../../src/main/restore'
import { backupDeletePlan } from '../../src/renderer/src/backupView'
import { sourceLabel } from '../../src/renderer/src/restoreView'
import { cleanTmp, tmpDir } from './tmp'

afterAll(() => cleanTmp())
afterEach(() => vi.restoreAllMocks())
const NOW = new Date(2026, 9, 15, 12, 30, 45)
const write = (dir: string, file: string, content = '{}') => {
  const target = path.join(dir, file)
  fs.mkdirSync(path.dirname(target), { recursive: true })
  fs.writeFileSync(target, content)
  return target
}
const seed = () => {
  const data = tmpDir('backup-manage-')
  write(data, DATA.library, '{"memo":"지금 기록"}')
  return data
}
const read = (file: string) => fs.readFileSync(file, 'utf8')
const info = (day: string, kind: BackupInfo['kind'] = 'daily', protect = false): BackupInfo => ({
  day,
  kind,
  date: path.posix.basename(day).slice(0, 10),
  files: 1,
  bytes: 12,
  protected: protect,
})

describe('백업 만들기와 되살리기', () => {
  it('보관 중 복사 실패는 임시 복사본만 치우고 원래 기록을 남긴다', () => {
    const data = seed()
    write(data, DATA.settings)
    const copy = fs.copyFileSync.bind(fs)
    vi.spyOn(fs, 'copyFileSync').mockImplementation((from, to, mode) => {
      if (String(from).endsWith(DATA.settings)) throw new Error('복사 실패')
      copy(from, to, mode)
    })
    expect(() => manualBackup(data, NOW)).toThrow('복사 실패')
    expect(listBackups(data)).toEqual([])
    expect(fs.readdirSync(path.join(data, DATA.manualBackupDir))).toEqual([])
    expect(read(path.join(data, DATA.library))).toContain('지금 기록')
  })

  it('월별 보관은 그달 처음 기록을 유지하고 다음 달에 새로 만든다', () => {
    const data = seed()
    dailyBackup(data, NOW)
    write(data, DATA.library, '{"memo":"바뀜"}')
    dailyBackup(data, new Date(2026, 9, 16))
    dailyBackup(data, new Date(2026, 10, 1))
    const root = path.join(data, DATA.monthlyBackupDir)
    expect(read(path.join(root, '2026-10', DATA.library))).toContain('지금 기록')
    expect(read(path.join(root, '2026-11', DATA.library))).toContain('바뀜')
    expect(listBackups(data).filter((b) => b.kind === 'daily')).toHaveLength(3)
    // 일일 백업이 있어도 빠진 월별 보관은 다시 만든다.
    deleteBackups(data, ['monthly/2026-11'])
    expect(dailyBackup(data, new Date(2026, 10, 1))).toBeNull()
    expect(fs.existsSync(path.join(root, '2026-11', DATA.library))).toBe(true)
  })

  it('같은 초에 직접 보관해도 예전 보관을 덮어쓰지 않으며 크기와 모든 보관 종류를 보인다', () => {
    const data = seed()
    const first = manualBackup(data, NOW)!
    write(data, DATA.library, '{"memo":"두 번째"}')
    const second = manualBackup(data, NOW)!
    expect(first).not.toBe(second)
    expect(second).toBe(`${first}-2`)
    expect(read(path.join(first, DATA.library))).toContain('지금 기록')
    expect(read(path.join(second, DATA.library))).toContain('두 번째')
    const list = listBackups(data)
    expect(list).toHaveLength(2)
    expect(list[0]).toMatchObject({ kind: 'manual', files: 1, bytes: Buffer.byteLength('{"memo":"두 번째"}') })
    expect(sourceLabel(list[0].day)).toContain('직접 보관')
  })

  it.each(['monthly/2026-10', 'manual/2026-10-15_123045'])('%s에서도 고른 기록을 되살릴 수 있다', (from) => {
    const data = seed()
    dailyBackup(data, NOW)
    manualBackup(data, NOW)
    write(data, DATA.library, '{"memo":"나중 기록"}')
    expect(restoreChoices(data, null).sources.some((s) => s.from === from)).toBe(true)
    scheduleRestore(data, from, [DATA.library], () => null)
    expect(applyRestore(data, NOW)?.error).toBeNull()
    expect(read(path.join(data, DATA.library))).toContain('지금 기록')
  })
})

describe('백업 삭제의 경계', () => {
  it('일일·월별·직접·되살리기 전 보관 중 확인한 폴더만 지우고 현재 기록·영상·이웃 폴더는 그대로 둔다', () => {
    const data = seed()
    const video = write(data, path.join(DATA.videosDir, 'fake-video.mp4'), '가짜 영상')
    const outside = write(tmpDir('backup-outside-'), DATA.library, '밖의 기록')
    const selected = ['2026-10-01', 'monthly/2026-09', 'manual/2026-09-15_123000', 'before-restore/2026-09-01_080000']
    for (const from of [...selected, '2026-10-15']) write(data, path.join(DATA.backupDir, from, DATA.library))
    const rm = vi.spyOn(fs, 'rmSync')
    const unlink = vi.spyOn(fs, 'unlinkSync')
    const rmdir = vi.spyOn(fs, 'rmdirSync')
    expect(deleteBackups(data, selected)).toEqual({ deleted: selected, failed: [] })
    const root = path.join(data, DATA.backupDir) + path.sep
    for (const spy of [unlink, rmdir]) for (const [target] of spy.mock.calls) expect(String(target).startsWith(root)).toBe(true)
    expect(rm).not.toHaveBeenCalled()
    expect(read(path.join(data, DATA.library))).toContain('지금 기록')
    expect(read(video)).toBe('가짜 영상')
    expect(read(outside)).toBe('밖의 기록')
    expect(fs.existsSync(path.join(data, DATA.backupDir, '2026-10-15', DATA.library))).toBe(true)
  })

  it.each(['', '.', '..', '../videos', '2026-10-01/../../videos', '2026-10-01/..', 'monthly/../videos', 'monthly', 'before-restore', '2026-10-01\\..\\videos', '/2026-10-01'])(
    '보낸 경로 %j는 아무것도 지우기 전에 거절한다',
    (bad) => {
      const data = seed()
      const kept = write(data, path.join(DATA.backupDir, '2026-10-01', DATA.library))
      expect(() => deleteBackups(data, ['2026-10-01', bad])).toThrow()
      expect(read(kept)).toBe('{}')
      expect(() => deleteBackups(data, [path.resolve(data)])).toThrow()
    },
  )

  it('백업 바깥 절대 경로·같은 접두사의 이웃 폴더를 경로 검사에서 막는다', () => {
    const data = seed()
    expect(() => assertBackupPath(data, path.join(data, DATA.videosDir))).toThrow('밖')
    expect(() => assertBackupPath(data, path.join(data, `${DATA.backupDir}-other`, '2026-10-01'))).toThrow('밖')
  })

  it.each(['root', 'source', 'nested', 'group'] as const)('연결 폴더가 %s 위치에 있으면 밖을 따라가지 않고 삭제도 막는다', (where) => {
    const data = seed()
    const outside = tmpDir('backup-link-outside-')
    const sentinel = write(outside, DATA.library, '연결 밖')
    const from = where === 'group' ? 'monthly/2026-10' : '2026-10-01'
    const target = path.join(data, DATA.backupDir, from)
    const link =
      where === 'root' ? path.join(data, DATA.backupDir) : where === 'group' ? path.join(data, DATA.monthlyBackupDir) : where === 'source' ? target : path.join(target, 'nested')
    fs.mkdirSync(path.dirname(link), { recursive: true })
    fs.symlinkSync(outside, link, 'junction')
    try {
      expect(() => deleteBackups(data, [from])).toThrow()
      expect(listBackups(data)).toEqual([])
      expect(read(sentinel)).toBe('연결 밖')
    } finally {
      // 연결만 먼저 끊는다. 테스트 정리가 밖의 폴더를 따라가지 않게 한다.
      fs.unlinkSync(link)
    }
  })

  it('목록 뒤에 폴더가 연결로 바뀌어도 실행 직전 다시 보고 거절한다', () => {
    const data = seed()
    const target = write(data, path.join(DATA.backupDir, '2026-10-01', DATA.library))
    const list = listBackups(data)
    const outside = tmpDir('backup-replaced-')
    const sentinel = write(outside, DATA.library, '바깥')
    fs.unlinkSync(target)
    fs.rmdirSync(path.dirname(target))
    fs.symlinkSync(outside, path.dirname(target), 'junction')
    try {
      expect(() =>
        deleteBackups(
          data,
          list.map((b) => b.day),
        ),
      ).toThrow('연결')
      expect(read(sentinel)).toBe('바깥')
    } finally {
      fs.unlinkSync(path.dirname(target))
    }
  })

  it('되살리기 예약 출처·원래 보관을 보호하고 읽지 못한 예약은 전체 삭제를 막는다', () => {
    const data = seed()
    dailyBackup(data, NOW)
    scheduleRestore(data, '2026-10-15', [DATA.library], () => null)
    expect(listBackups(data).find((b) => b.day === '2026-10-15')?.protected).toBe(true)
    expect(() => deleteBackups(data, ['2026-10-15'])).toThrow('예약')
    const aside = '2026-10-14_123000'
    const first = '2026-10-13_123000'
    for (const name of [aside, first]) write(data, path.join(DATA.beforeRestoreDir, name, DATA.library))
    write(data, DATA.restoreRequest, JSON.stringify({ from: '2026-10-15', files: [DATA.library], at: 1, stage: 'swap', aside, firstAside: first }))
    for (const name of [aside, first]) expect(() => deleteBackups(data, [`before-restore/${name}`])).toThrow('예약')
    write(data, DATA.restoreRequest, '{')
    expect(listBackups(data).every((b) => b.protected)).toBe(true)
    expect(() => deleteBackups(data, ['2026-10-15'])).toThrow('읽지 못해')
    cancelRestore(data)
    expect(deleteBackups(data, ['2026-10-15']).deleted).toEqual(['2026-10-15'])
  })

  it('한 백업의 삭제 실패를 알리고 나머지 결과를 빠뜨리지 않는다', () => {
    const data = seed()
    for (const day of ['2026-10-01', '2026-10-02']) write(data, path.join(DATA.backupDir, day, DATA.library))
    const unlink = fs.unlinkSync.bind(fs)
    vi.spyOn(fs, 'unlinkSync').mockImplementation((file) => {
      if (String(file).includes('2026-10-01')) throw new Error('잠겨 있음')
      unlink(file)
    })
    expect(deleteBackups(data, ['2026-10-01', '2026-10-02'])).toEqual({ deleted: ['2026-10-02'], failed: [{ day: '2026-10-01', error: '잠겨 있음' }] })
    expect(fs.existsSync(path.join(data, DATA.backupDir, '2026-10-01', DATA.library))).toBe(true)
  })
})

describe('기간과 확인 대상', () => {
  it.each([
    ['week', '2026-10-09'],
    ['month', '2026-09-15'],
    ['halfYear', '2026-04-15'],
    ['year', '2025-10-15'],
  ] as const)('%s는 달력의 경계를 쓴다', (period, cutoff) => {
    expect(backupCutoff(period, NOW.getTime())).toBe(cutoff)
  })

  it('월말·윤년의 없는 날을 그달 말로 줄인다', () => {
    expect(backupCutoff('month', new Date(2026, 2, 31).getTime())).toBe('2026-02-28')
    expect(backupCutoff('year', new Date(2024, 1, 29).getTime())).toBe('2023-02-28')
  })

  it('기간 정리는 경계 날짜와 월을 남기고 예약을 제외한다. 고른 삭제와 확인 대상도 일치한다', () => {
    const list = [
      info('2026-09-14'),
      info('2026-09-15'),
      info('monthly/2026-09', 'monthly'),
      info('monthly/2026-08', 'monthly'),
      info('manual/2026-09-14_090000', 'manual'),
      info('2026-09-01', 'daily', true),
    ]
    expect(backupsBefore(list, '2026-09-15').map((b) => b.day)).toEqual(['2026-09-14', 'monthly/2026-08', 'manual/2026-09-14_090000'])
    const plan = backupDeletePlan(list, new Set(), 'month', NOW.getTime())
    expect(plan.sources).toEqual(backupsBefore(list, '2026-09-15').map((b) => b.day))
    for (const from of plan.sources) expect(plan.text).toContain(sourceLabel(from))
    expect(plan.text).toContain('data\\backup')
    expect(plan.text).toContain('지운 백업은 되살릴 수 없습니다')
    const picked = backupDeletePlan(list, new Set(['2026-09-15', '2026-09-01']))
    expect(picked.sources).toEqual(['2026-09-15'])
    expect(picked.text).toContain('백업 1개')
  })
})
