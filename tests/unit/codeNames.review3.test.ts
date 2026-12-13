// 2차 검토의 재현 시험. 실제 영상 대신 tests/.tmp의 가짜 파일만 바꾼다.
import fs from 'node:fs'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest'
import { JsonStore } from '../../src/main/jsonStore'
import type { RenameEntry } from '@shared/videoTypes'
import { fileMark } from '../../src/main/videos/rename'
import { otherCodes } from '../../src/main/videos/codeName'
import { ls, setup, touch } from './moveFixture'
import { cleanTmp } from './tmp'

afterAll(cleanTmp)
afterEach(() => vi.restoreAllMocks())

const target = { root: 'r1', rel: '' }

const pending = (lib: string, from: string, to: string): RenameEntry => ({
  id: path.dirname(from),
  root: 'r1',
  from,
  to,
  subs: [],
  at: 1,
  undone: false,
  batch: 'interrupted',
  pending: true,
  ...fileMark(path.join(lib, from)),
})

describe('품번 이름으로 바꾸기 2차 검토', () => {
  it('정식 품번의 의미 있는 접미사를 지우지 않고 여러 품번이면 파일을 그대로 둔다', async () => {
    const t = await setup('codename-suffix', (lib) => {
      touch(lib, 'AOZ-301 AOZ-301Z bonus.mp4')
    })
    try {
      const db = new DatabaseSync(path.join(t.dir, 'catalog.db'))
      try {
        db.exec("INSERT INTO work VALUES (101, 'AOZ-301', 'AOZ', 'base', 301, 'aoz301'), (102, 'AOZ-301Z', 'AOZ', 'other', 301, 'aoz301z')")
      } finally {
        db.close()
      }
      await t.svc.scan()
      const plan = t.svc.codeNamePlan(target)
      expect(plan.count).toBe(0)
      expect(plan.skipped).toContainEqual(expect.objectContaining({ reason: 'ambiguous', count: 1 }))
      expect(otherCodes('AOZ-301Z bonus', 'AOZ-301Z')).toBe(false)
      expect(otherCodes('AOZ-301 AOZ-301Z bonus', 'AOZ-301Z')).toBe(true)
    } finally {
      await t.close()
    }
  })
  it('첫 파일에 손대기 전에 묶음 전체 pending을 fsync로 저장한다', async () => {
    const t = await setup('codename-durable', (lib) => {
      touch(lib, 'SSIS-001 bonus.mp4')
      touch(lib, 'SSIS-002 bonus.mp4')
    })
    try {
      const real = fs.linkSync
      let checked = false
      let savedPending = 0
      vi.spyOn(fs, 'linkSync').mockImplementation((a, b) => {
        if (!checked && String(a).endsWith('.mp4')) {
          checked = true
          savedPending = (t.saved().renames ?? []).filter((e: { pending?: boolean }) => e.pending).length
        }
        return real(a, b)
      })
      const plan = t.svc.codeNamePlan(target)
      expect(await t.svc.codeNames({ target, token: plan.token, torrentOk: false })).toMatchObject({ renamed: 2, failed: [] })
      expect(checked).toBe(true)
      expect(savedPending).toBe(2)
    } finally {
      vi.restoreAllMocks()
      await t.close()
    }
  })

  it('pending 저장이 끝내 실패하면 아무 파일도 바꾸지 않고 멈춘다', async () => {
    const t = await setup('codename-save-fail', (lib) => {
      touch(lib, 'SSIS-001 bonus.mp4')
      touch(lib, 'SSIS-002 bonus.mp4')
    })
    try {
      const before = ls(t.lib)
      const real = JsonStore.prototype.flush
      vi.spyOn(JsonStore.prototype, 'flush').mockImplementation(function (this: JsonStore<unknown>) {
        return path.dirname(this.path) === t.videosDir && path.basename(this.path) === 'videos.json' ? false : real.call(this)
      })
      const plan = t.svc.codeNamePlan(target)
      await expect(t.svc.codeNames({ target, token: plan.token, torrentOk: false })).rejects.toThrow('진행 기록')
      expect(ls(t.lib)).toEqual(before)
      expect(t.svc.renames()).toEqual([])
    } finally {
      vi.restoreAllMocks()
      await t.close()
    }
  })

  it('복구는 변경 전 식별 정보가 맞는 파일만 확정하고 나머지 기록을 보존해 알린다', async () => {
    const entries: RenameEntry[] = []
    const t = await setup(
      'codename-recover-identity',
      (lib) => {
        for (const dir of ['different', 'replaced', 'drive', 'occupied', 'missing', 'unchanged', 'legacy']) {
          const from = path.join(dir, 'SSIS-001 bonus.mp4')
          const to = path.join(dir, 'SSIS-001.mp4')
          touch(lib, from)
          entries.push(pending(lib, from, to))
          if (dir === 'unchanged') continue
          fs.renameSync(path.join(lib, from), path.join(lib, to))
          if (dir === 'different') touch(lib, to, 30)
          if (dir === 'replaced') {
            fs.renameSync(path.join(lib, to), path.join(lib, dir, 'original.saved'))
            touch(lib, to)
          }
          if (dir === 'drive') entries.at(-1)!.dev = '-1'
          if (dir === 'occupied') touch(lib, from, 31)
          if (dir === 'missing') fs.unlinkSync(path.join(lib, to))
          if (dir === 'legacy') {
            delete entries.at(-1)!.size
            delete entries.at(-1)!.mtime
          }
        }
      },
      { state: { renames: entries } },
    )
    try {
      const found = Object.fromEntries(t.svc.renames().map((e) => [e.id, e]))
      expect(found.different?.pending).toBe(true)
      expect(found.missing?.pending).toBe(true)
      expect(found.replaced?.pending).toBe(true)
      expect(found.drive?.pending).toBe(true)
      expect(found.legacy?.pending).toBe(true)
      expect(found.occupied?.pending).toBeUndefined()
      expect(found.occupied?.size).toBe(8)
      expect(found.unchanged).toBeUndefined()
      expect(t.svc.takeNotices().join('\n')).toContain('판단하지 못해 기록을 남김')
      expect(() => t.svc.undoRename('different')).toThrow()
    } finally {
      await t.close()
    }
  })

  it.each(['assign', 'rating', 'batch'] as const)('%s: 변경 직후 stat 실패에도 변경 전 표식을 보존하여 다른 파일의 되돌리기를 막는다', async (mode) => {
    const from = mode === 'batch' ? 'SSIS-001 bonus.mp4' : 'ssis001 bonus.mp4'
    const to = mode === 'batch' ? 'SSIS-001.mp4' : mode === 'rating' ? 'ssis001 bonusㅁ.mp4' : 'ssis-001 bonus.mp4'
    const t = await setup('codename-mark-' + mode, (lib) => {
      touch(lib, from)
    })
    try {
      const mark = fileMark(path.join(t.lib, from))
      const real = fs.statSync
      const spy = vi.spyOn(fs, 'statSync').mockImplementation(((file: fs.PathLike, opts?: unknown) => {
        if (String(file) === path.join(t.lib, to)) throw Object.assign(new Error('unreadable'), { code: 'EACCES' })
        return real(file, opts as never)
      }) as typeof fs.statSync)
      if (mode === 'batch') {
        const plan = t.svc.codeNamePlan(target)
        expect(await t.svc.codeNames({ target, token: plan.token, torrentOk: false })).toMatchObject({ renamed: 1 })
      } else if (mode === 'rating') {
        expect(t.svc.setRating([t.at(from).id], 1)).toMatchObject({ changed: 1 })
      } else {
        expect(t.svc.assign([t.at(from).id], 'SSIS-001', true)).toMatchObject({ renamed: 1 })
      }
      spy.mockRestore()
      const entry = t.svc.renames()[0]
      expect(entry).toMatchObject(mark)
      expect(entry.size).toBe(8)
      fs.renameSync(path.join(t.lib, to), path.join(t.lib, 'original.saved'))
      touch(t.lib, to, 30)
      await t.svc.scan()
      expect(() => t.svc.undoRename(entry.id)).toThrow('다른 파일')
      expect(fs.statSync(path.join(t.lib, to)).size).toBe(30)
    } finally {
      vi.restoreAllMocks()
      await t.close()
    }
  })
})
