// 2차 검토의 5~7번 재현 시험 (A·B 짝 단위, 다른 드라이브 옮기기·되돌리기 뒤 이름 되돌리기, 자막 하드 링크 단계 복구).
// 실제 영상 대신 tests/.tmp의 가짜 파일만 바꾼다.
import fs from 'node:fs'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest'
import { MAX_CODE_NAMES, type RenameEntry } from '@shared/videoTypes'
import { fileMark } from '../../src/main/videos/rename'
import { exdev, holdOpen, ls, setup, touch } from './moveFixture'
import { cleanTmp } from './tmp'

afterAll(cleanTmp)
afterEach(() => vi.restoreAllMocks())

const target = { root: 'r1', rel: '' }

describe('품번 이름으로 바꾸기 2차 검토 5~7', () => {
  it('5. 한 번에 바꾸는 개수 제한은 A·B 짝을 나누지 않는다', async () => {
    const n = MAX_CODE_NAMES - 1
    const t = await setup('codename-pair-cap', (lib) => {
      for (let i = 1; i <= n; i++) touch(lib, `n/ABC-${String(i).padStart(3, '0')} x.mp4`, 8)
      touch(lib, 'z/SSIS-001A.mp4', 8)
      touch(lib, 'z/SSIS-001B.mp4', 9)
    })
    try {
      const db = new DatabaseSync(path.join(t.dir, 'catalog.db'))
      try {
        const add = db.prepare('INSERT INTO work VALUES (?, ?, ?, ?, ?, ?)')
        for (let i = 1; i <= n; i++) add.run(100 + i, `ABC-${String(i).padStart(3, '0')}`, 'ABC', 'x', i, `abc${i}`)
      } finally {
        db.close()
      }
      await t.svc.scan()
      const plan = t.svc.codeNamePlan(target)
      expect(plan.count).toBe(n)
      expect(plan.more).toBe(2)
      expect(plan.rows.filter((r) => r.from.startsWith('SSIS-001')).map((r) => r.later)).toEqual([true, true])
    } finally {
      await t.close()
    }
  }, 60_000)

  it('5. 짝의 한쪽을 다른 프로그램이 쓰면 짝 모두 손대지 않는다', async () => {
    const t = await setup('codename-pair-open', (lib) => {
      touch(lib, 'SSIS-001A.mp4', 8)
      touch(lib, 'SSIS-001B.mp4', 9)
    })
    try {
      const plan = t.svc.codeNamePlan(target)
      expect(plan.count).toBe(2)
      holdOpen(path.join(t.lib, 'SSIS-001B.mp4'))
      await t.svc.trash({ ids: [t.at('SSIS-001B.mp4').id], queue: true }, async () => {})
      expect(t.svc.listing().pendingTrash).toHaveLength(1)
      const r = await t.svc.codeNames({ target, token: plan.token, torrentOk: false })
      expect(r).toMatchObject({ renamed: 0 })
      // 이름을 정리하려 한 파일은 남기려는 것이다: 바꾸지 못했어도 앞서 한 휴지통 예약은 취소한다
      expect(t.svc.listing().pendingTrash).toEqual([])
      expect(r.failed.map((f) => f.name).sort()).toEqual(['SSIS-001A.mp4', 'SSIS-001B.mp4'])
      expect(ls(t.lib)).toEqual(['SSIS-001A.mp4', 'SSIS-001B.mp4'])
      expect(t.svc.renames()).toEqual([])
    } finally {
      await t.close()
    }
  })

  it('5. 짝의 뒤쪽을 못 바꾸면 앞쪽을 되돌린다', async () => {
    const t = await setup('codename-pair-revert', (lib) => {
      touch(lib, 'SSIS-001A.mp4', 8)
      touch(lib, 'SSIS-001B.mp4', 9)
    })
    try {
      const plan = t.svc.codeNamePlan(target)
      const real = fs.linkSync
      vi.spyOn(fs, 'linkSync').mockImplementation((a, b) => {
        if (String(b).endsWith('SSIS-001 cd2.mp4')) throw Object.assign(new Error('busy'), { code: 'EBUSY' })
        return real(a, b)
      })
      const r = await t.svc.codeNames({ target, token: plan.token, torrentOk: false })
      vi.restoreAllMocks()
      expect(r).toMatchObject({ renamed: 0, subs: 0 })
      expect(r.failed.map((f) => f.name).sort()).toEqual(['SSIS-001A.mp4', 'SSIS-001B.mp4'])
      expect(r.failed[0].reason).toContain('짝')
      expect(ls(t.lib)).toEqual(['SSIS-001A.mp4', 'SSIS-001B.mp4'])
      // 앞쪽은 바꿨다가 되돌린 기록, 뒤쪽은 바뀌지 않아 기록을 버림
      expect(t.svc.renames().map((e) => [e.from, e.undone, !!e.pending])).toEqual([['SSIS-001A.mp4', true, false]])
    } finally {
      vi.restoreAllMocks()
      await t.close()
    }
  })

  it('5. 지난번에 한쪽만 바뀐 짝은 바뀐 쪽을 짝으로 세어 남은 쪽을 마저 바꾼다', async () => {
    const t = await setup('codename-pair-finish', (lib) => {
      touch(lib, 'SSIS-001 cd1.mp4', 8)
      touch(lib, 'SSIS-001B.mp4', 9)
      touch(lib, 'y/SSIS-002 cd3.mp4', 8) // 짝 번호가 1부터 이어지지 않으면 하지 않는다
      touch(lib, 'y/SSIS-002B.mp4', 9)
    })
    try {
      const plan = t.svc.codeNamePlan(target)
      expect(plan.examples).toEqual([{ from: 'SSIS-001B.mp4', to: 'SSIS-001 cd2.mp4' }])
      expect(plan.rows.find((r) => r.from === 'SSIS-002B.mp4')?.reason).toBe('letter')
    } finally {
      await t.close()
    }
  })

  it('6. 다른 드라이브로 옮겼다가 되돌린 뒤에도 이름 바꾸기를 되돌린다 (그 자리의 다른 파일은 여전히 막는다)', async () => {
    const t = await setup(
      'codename-cross-undo',
      (lib, lib2) => {
        fs.mkdirSync(lib2, { recursive: true })
        touch(lib, 'SSIS-001 bonus.mp4', 8)
      },
      { moveFs: { sameDrive: () => false, rename: exdev } },
    )
    try {
      const plan = t.svc.codeNamePlan(target)
      expect(await t.svc.codeNames({ target, token: plan.token, torrentOk: false })).toMatchObject({ renamed: 1 })
      const entry = t.svc.renames()[0]
      const id = t.at('SSIS-001.mp4').id
      const moved = await t.svc.move({ ids: [id], root: 'r2', dir: '', cross: [id] })
      expect(moved).toMatchObject({ moved: 1, copied: 1 })
      const back = await t.svc.undoMove(moved.batch!)
      expect(back).toMatchObject({ moved: 1, failed: [] })
      await t.svc.scan()
      const now = fileMark(path.join(t.lib, 'SSIS-001.mp4'))
      expect(t.svc.renames()[0]).toMatchObject({ id: entry.id, size: 8, ino: now.ino, dev: now.dev })
      t.svc.undoRename(entry.id)
      expect(ls(t.lib)).toEqual(['SSIS-001 bonus.mp4'])
    } finally {
      await t.close()
    }
  }, 30_000)

  it('6. 옮긴 뒤 그 자리에 크기가 다른 파일이 오면 번호를 고치지 않는다', async () => {
    const t = await setup(
      'codename-cross-other',
      (lib, lib2) => {
        fs.mkdirSync(lib2, { recursive: true })
        touch(lib, 'SSIS-001 bonus.mp4', 8)
      },
      { moveFs: { sameDrive: () => false, rename: exdev } },
    )
    try {
      const plan = t.svc.codeNamePlan(target)
      await t.svc.codeNames({ target, token: plan.token, torrentOk: false })
      const entry = t.svc.renames()[0]
      const id = t.at('SSIS-001.mp4').id
      const moved = await t.svc.move({ ids: [id], root: 'r2', dir: '', cross: [id] })
      expect(moved).toMatchObject({ moved: 1 })
      // 옮기기를 되돌리지 않고 같은 이름의 다른 파일이 그 자리에 생김
      touch(t.lib, 'SSIS-001.mp4', 30)
      await t.svc.scan()
      expect(() => t.svc.undoRename(entry.id)).toThrow('다른 파일')
      expect(fs.statSync(path.join(t.lib, 'SSIS-001.mp4')).size).toBe(30)
    } finally {
      await t.close()
    }
  }, 30_000)

  it('7. 자막을 하드 링크 단계에서 끊긴 묶음은 옛 자막 이름을 치우고 확정해 되돌리기에 자막도 따라간다', async () => {
    const entries: RenameEntry[] = []
    const t = await setup(
      'codename-sub-link',
      (lib) => {
        for (const dir of ['linked', 'other']) {
          const from = path.join(dir, 'SSIS-001 bonus.mp4')
          const to = path.join(dir, 'SSIS-001.mp4')
          touch(lib, from)
          touch(lib, path.join(dir, 'SSIS-001 bonus.ko.srt'), 3)
          entries.push({
            id: dir,
            root: 'r1',
            from,
            to,
            subs: [['SSIS-001 bonus.ko.srt', 'SSIS-001.ko.srt']],
            at: 1,
            undone: false,
            batch: 'interrupted',
            pending: true,
            ...fileMark(path.join(lib, from)),
          })
          fs.renameSync(path.join(lib, from), path.join(lib, to))
          // linked: 자막의 새 이름 링크만 만들고 끊김 / other: 새 자막 이름에 다른 파일
          if (dir === 'linked') fs.linkSync(path.join(lib, dir, 'SSIS-001 bonus.ko.srt'), path.join(lib, dir, 'SSIS-001.ko.srt'))
          else touch(lib, path.join(dir, 'SSIS-001.ko.srt'), 5)
        }
      },
      { state: { renames: entries } },
    )
    try {
      const found = Object.fromEntries(t.svc.renames().map((e) => [e.id, e]))
      expect(found.linked?.pending).toBeUndefined()
      expect(found.linked?.subs).toEqual([['SSIS-001 bonus.ko.srt', 'SSIS-001.ko.srt']])
      expect(ls(path.join(t.lib, 'linked'))).toEqual(['SSIS-001.ko.srt', 'SSIS-001.mp4'])
      expect(found.other?.pending).toBe(true)
      expect(ls(path.join(t.lib, 'other'))).toEqual(['SSIS-001 bonus.ko.srt', 'SSIS-001.ko.srt', 'SSIS-001.mp4'])
      expect(t.svc.takeNotices().join('\n')).toContain('판단하지 못해 기록을 남김')
      t.svc.undoRename('linked')
      expect(ls(path.join(t.lib, 'linked'))).toEqual(['SSIS-001 bonus.ko.srt', 'SSIS-001 bonus.mp4'])
    } finally {
      await t.close()
    }
  })
})

describe('품번 이름으로 바꾸기 3차 검토 (N1~N3)', () => {
  it('N1. 파일에 손대기 전의 실패는 진행 기록을 남기지 않는다 (다음 실행이 막히지 않는다)', async () => {
    const t = await setup('codename-n1', (lib) => {
      touch(lib, 'SSIS-001 bonus.mp4', 8)
      touch(lib, 'SSIS-002 bonus.mp4', 8)
    })
    try {
      const plan = t.svc.codeNamePlan(target)
      // 실행 중 다른 프로그램이 그 파일을 열어 쓰는 중 (크기가 바뀜): 손대기 전에 그만둔다
      const busy = path.join(t.lib, 'SSIS-001 bonus.mp4')
      const real = fs.openSync
      vi.spyOn(fs, 'openSync').mockImplementation((p, flags, mode) => {
        if (path.resolve(String(p)) === busy && typeof flags === 'number' && (flags & 0x10000000) !== 0) {
          fs.appendFileSync(busy, 'more')
          throw Object.assign(new Error('EBUSY'), { code: 'EBUSY' })
        }
        return real(p, flags, mode)
      })
      const r = await t.svc.codeNames({ target, token: plan.token, torrentOk: false })
      vi.restoreAllMocks()
      expect(r).toMatchObject({ renamed: 1 })
      expect(r.failed.map((f) => f.name)).toEqual(['SSIS-001 bonus.mp4'])
      expect(r.warnings).toEqual([])
      expect(t.svc.renames().some((e) => e.pending)).toBe(false)
      await t.svc.scan()
      const again = t.svc.codeNamePlan(target)
      expect(await t.svc.codeNames({ target, token: again.token, torrentOk: false })).toMatchObject({ renamed: 1, failed: [] })
    } finally {
      await t.close()
    }
  })

  it('N1. 켤 때 판단하지 못한 진행 기록은 기록만 버릴 수 있다 (파일은 그대로)', async () => {
    const entries: RenameEntry[] = []
    const t = await setup(
      'codename-n1-discard',
      (lib) => {
        touch(lib, 'SSIS-001 bonus.mp4')
        entries.push({
          id: 'gone',
          root: 'r1',
          from: 'SSIS-001 bonus.mp4',
          to: 'SSIS-001.mp4',
          subs: [],
          at: 1,
          undone: false,
          batch: 'b',
          pending: true,
          ...fileMark(path.join(lib, 'SSIS-001 bonus.mp4')),
        })
        fs.unlinkSync(path.join(lib, 'SSIS-001 bonus.mp4'))
        touch(lib, 'SSIS-002.mp4')
      },
      { state: { renames: entries } },
    )
    try {
      expect(t.svc.renames()[0]).toMatchObject({ id: 'gone', pending: true })
      const plan = t.svc.codeNamePlan(target)
      await expect(t.svc.codeNames({ target, token: plan.token, torrentOk: false })).rejects.toThrow('진행 기록')
      t.svc.discardCodeNamePending('gone')
      expect(t.svc.renames()).toEqual([])
      expect(ls(t.lib)).toEqual(['SSIS-002.mp4'])
      expect(() => t.svc.discardCodeNamePending('gone')).toThrow('버릴 진행 기록이 없습니다')
    } finally {
      await t.close()
    }
  })

  it('N2. 판 꼬리표나 확장자가 다른 cd1은 짝으로 세지 않는다', async () => {
    const t = await setup('codename-n2', (lib) => {
      touch(lib, 'a/SSIS-001 cd1 UC.mp4', 8)
      touch(lib, 'a/site800.com@SSIS-001B.mp4', 9)
      touch(lib, 'b/SSIS-002 cd1.wmv', 8)
      touch(lib, 'b/ssis-002b.mp4', 9)
      touch(lib, 'c/SSIS-001 cd1 UC.mp4', 8) // 같은 판이면 마저 바꾼다
      touch(lib, 'c/SSIS-001B UC.mp4', 9)
    })
    try {
      const plan = t.svc.codeNamePlan(target)
      expect(plan.rows.find((r) => r.from === 'site800.com@SSIS-001B.mp4')?.reason).toBe('letter')
      expect(plan.rows.find((r) => r.from === 'ssis-002b.mp4')?.reason).toBe('letter')
      expect(plan.examples).toEqual([{ from: 'SSIS-001B UC.mp4', to: 'SSIS-001 cd2 UC.mp4' }])
    } finally {
      await t.close()
    }
  })

  it('N3. 바꾼 이름에 온 다른 파일을 옮겼다 되돌려도 이름 되돌리기는 막힌다', async () => {
    const t = await setup(
      'codename-n3',
      (lib, lib2) => {
        fs.mkdirSync(lib2, { recursive: true })
        touch(lib, 'SSIS-001 bonus.mp4', 8)
      },
      { moveFs: { sameDrive: () => false, rename: exdev } },
    )
    try {
      const plan = t.svc.codeNamePlan(target)
      await t.svc.codeNames({ target, token: plan.token, torrentOk: false })
      const entry = t.svc.renames()[0]
      // 앱 밖에서 원래 파일을 치우고 크기·시각이 같은 다른 파일을 그 이름에
      fs.renameSync(path.join(t.lib, 'SSIS-001.mp4'), path.join(t.lib, 'original.saved'))
      touch(t.lib, 'SSIS-001.mp4', 8, 7)
      await t.svc.scan()
      const id = t.at('SSIS-001.mp4').id
      const moved = await t.svc.move({ ids: [id], root: 'r2', dir: '', cross: [id] })
      expect(moved).toMatchObject({ moved: 1 })
      expect(await t.svc.undoMove(moved.batch!)).toMatchObject({ moved: 1 })
      await t.svc.scan()
      expect(() => t.svc.undoRename(entry.id)).toThrow('다른 파일')
      expect(ls(t.lib)).toEqual(['SSIS-001.mp4', 'original.saved'])
    } finally {
      await t.close()
    }
  }, 30_000)
})
