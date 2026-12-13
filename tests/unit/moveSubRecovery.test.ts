import fs from 'node:fs'
import path from 'node:path'
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest'
import { copyVerifiedWatched } from '../../src/main/videos/fileOps'
import { exdev, reopen, setup, touch } from './moveFixture'
import { cleanTmp } from './tmp'

afterAll(cleanTmp)
afterEach(() => vi.restoreAllMocks())

describe('옮기기의 자막별 복구 기록', () => {
  it('영상은 기록하고 실패한 자막만 진행 기록에 남겨 재시작에서 마저 이름을 붙인다', async () => {
    let t = await setup(
      'sub-final-failure',
      (a, b) => {
        touch(a, 'SSIS-001.mp4')
        touch(a, 'SSIS-001.ko.srt')
        touch(a, 'SSIS-001.en.srt')
        fs.mkdirSync(b)
      },
      { moveFs: { sameDrive: () => false, rename: exdev } },
    )
    try {
      const real = fs.linkSync
      const spy = vi.spyOn(fs, 'linkSync').mockImplementation((a, b) => {
        if (String(a).endsWith('.tmp') && String(b).endsWith('.ko.srt')) throw Object.assign(new Error('자막 이름 충돌'), { code: 'EEXIST' })
        return real(a, b)
      })
      const id = t.at('SSIS-001.mp4').id
      const r = await t.svc.move({ ids: [id], root: 'r2', dir: '', cross: [id], torrentOk: false })
      expect(r.moved).toBe(1)
      expect(t.svc.moves()).toHaveLength(1)
      expect(t.svc.moves()[0].subs).toEqual(['SSIS-001.en.srt'])
      expect(t.svc.moveJournal()?.temps.some((n) => n.includes('.ko.srt'))).toBe(true)
      await t.close()
      expect(t.saved().pendingMove).not.toBeNull()
      expect(t.saved().pendingMove.subStates['SSIS-001.ko.srt'].step).toBe('finish')
      expect(t.saved().pendingMove.subStates['SSIS-001.en.srt'].step).toBe('done')
      // 이미 끝난 자막의 원래 자리에 생긴 다른 파일은 복구가 건드리지 않는다
      touch(t.lib, 'SSIS-001.en.srt', 12, 9)
      touch(t.lib, 'SSIS-001.ko.srt', 13, 9)
      spy.mockRestore()
      t = await reopen(t)
      expect(fs.existsSync(path.join(t.lib2, 'SSIS-001.ko.srt'))).toBe(true)
      expect(fs.statSync(path.join(t.lib, 'SSIS-001.en.srt')).size).toBe(12)
      expect(fs.statSync(path.join(t.lib, 'SSIS-001.ko.srt')).size).toBe(13)
      expect(t.svc.moveJournal()).toBeNull()
      expect(t.svc.moves()).toHaveLength(1)
      expect(t.svc.moves()[0].subs.slice().sort()).toEqual(['SSIS-001.en.srt', 'SSIS-001.ko.srt'])
    } finally {
      await t.close()
    }
  })

  it('자막 최종 이름 실패가 재시작에서도 계속되면 기록과 임시 자막을 보존한다', async () => {
    let t = await setup(
      'sub-repeated-failure',
      (a, b) => {
        touch(a, 'SSIS-001.mp4')
        touch(a, 'SSIS-001.ko.srt')
        fs.mkdirSync(b)
      },
      { moveFs: { sameDrive: () => false, rename: exdev } },
    )
    try {
      const real = fs.linkSync
      vi.spyOn(fs, 'linkSync').mockImplementation((a, b) => {
        if (String(a).includes('.srt.cv-')) throw Object.assign(new Error('읽기 전용'), { code: 'EBUSY' })
        return real(a, b)
      })
      const id = t.at('SSIS-001.mp4').id
      await t.svc.move({ ids: [id], root: 'r2', dir: '', cross: [id], torrentOk: false })
      await t.close()
      t = await reopen(t)
      expect(t.svc.moveJournal()).not.toBeNull()
      expect(fs.readdirSync(t.lib2).some((n) => n.includes('.srt.cv-'))).toBe(true)
      await t.close()
      expect(t.saved().pendingMove).not.toBeNull()
    } finally {
      await t.close()
    }
  })

  it('복사 뒤 바뀐 자막 원본은 지우지 않고 영상도 원래 자리에 둔다', async () => {
    let sub = ''
    const t = await setup(
      'sub-source-changed',
      (a, b) => {
        touch(a, 'SSIS-001.mp4')
        sub = touch(a, 'SSIS-001.ko.srt')
        fs.mkdirSync(b)
      },
      {
        moveFs: {
          sameDrive: () => false,
          rename: exdev,
          copy: async (src, dest, watch) => {
            await copyVerifiedWatched(src, dest, watch)
            if (src.endsWith('.srt')) fs.utimesSync(sub, new Date(), new Date())
          },
        },
      },
    )
    try {
      const id = t.at('SSIS-001.mp4').id
      await t.svc.move({ ids: [id], root: 'r2', dir: '', cross: [id], torrentOk: false })
      expect(fs.existsSync(sub)).toBe(true)
      expect(fs.existsSync(path.join(t.lib, 'SSIS-001.mp4'))).toBe(true)
    } finally {
      await t.close()
    }
  })

  it('영상 삭제 뒤 바뀐 자막은 손대지 않고 재시작에서도 진행 기록을 유지한다', async () => {
    let sub = ''
    let t = await setup(
      'sub-changed-after-video',
      (a, b) => {
        touch(a, 'SSIS-001.mp4')
        sub = touch(a, 'SSIS-001.ko.srt')
        fs.mkdirSync(b)
      },
      {
        moveFs: {
          sameDrive: () => false,
          rename: exdev,
          remove: (src) => {
            fs.unlinkSync(src)
            if (src.endsWith('.mp4')) fs.utimesSync(sub, new Date(), new Date())
          },
        },
      },
    )
    try {
      const id = t.at('SSIS-001.mp4').id
      await t.svc.move({ ids: [id], root: 'r2', dir: '', cross: [id], torrentOk: false })
      expect(fs.existsSync(sub)).toBe(true)
      await t.close()
      expect(t.saved().pendingMove.subStates['SSIS-001.ko.srt'].step).toBe('delete')
      t = await reopen(t)
      expect(t.svc.moveJournal()).not.toBeNull()
      expect(fs.existsSync(sub)).toBe(true)
    } finally {
      await t.close()
    }
  })

  it('원본에 남긴 자막의 새 자리에 생긴 다른 자막은 복구 완료 기록에 넣지 않는다', async () => {
    let t = await setup(
      'sub-kept-foreign-dest',
      (a, b) => {
        touch(a, 'SSIS-001.mp4')
        touch(a, 'SSIS-001.en.srt')
        touch(a, 'SSIS-001.ko.srt')
        fs.mkdirSync(b)
      },
      {
        moveFs: {
          sameDrive: () => false,
          rename: exdev,
          remove: (p) => {
            if (p.endsWith('.en.srt')) throw Object.assign(new Error('읽기 전용'), { code: 'EROFS' })
            fs.unlinkSync(p)
          },
        },
      },
    )
    try {
      const real = fs.linkSync
      const spy = vi.spyOn(fs, 'linkSync').mockImplementation((a, b) => {
        if (String(a).endsWith('.tmp') && String(b).endsWith('.ko.srt')) throw Object.assign(new Error('이름 충돌'), { code: 'EEXIST' })
        return real(a, b)
      })
      const id = t.at('SSIS-001.mp4').id
      await t.svc.move({ ids: [id], root: 'r2', dir: '', cross: [id], torrentOk: false })
      await t.close()
      touch(t.lib2, 'SSIS-001.en.srt', 12, 9)
      spy.mockRestore()
      t = await reopen(t)
      expect(t.svc.moves()[0].subs).toEqual(['SSIS-001.ko.srt'])
      expect(fs.statSync(path.join(t.lib2, 'SSIS-001.en.srt')).size).toBe(12)
    } finally {
      await t.close()
    }
  })
})
