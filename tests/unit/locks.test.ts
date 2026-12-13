// 파일 작업끼리 막기: 옮기는 동안에는 이름 바꾸기·평점·중복 정리·폴더 빼기·기록만 버리기·휴지통을, 중복 정리 중에는 이름 바꾸기·평점·폴더 빼기·
// 기록만 버리기·옮기기·되돌리기·휴지통을, 휴지통으로 보내는 중에는 이름 바꾸기·평점·중복 정리·폴더 빼기·기록만 버리기·옮기기·되돌리기를 막는다.
// 막는 글과, 바로 던지는지(동기 메서드) 거절된 Promise인지(async 메서드)까지 본다. 가짜 파일은 tests/.tmp, 휴지통은 가짜다.
import fs from 'node:fs'
import path from 'node:path'
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest'
import { copyVerifiedWatched } from '../../src/main/videos/fileOps'
import { holdOpen, ls, setup, touch } from './moveFixture'
import { cleanTmp } from './tmp'

afterAll(cleanTmp)
afterEach(() => vi.restoreAllMocks())

/** 막히는지만 보는 품번 이름으로 바꾸기 요청 (막는 검사가 계획보다 먼저다) */
const CODE_NAMES = { target: { root: null, rel: '' }, token: '0'.repeat(20), torrentOk: false }

const MOVING = '파일을 옮기는 중입니다. 끝난 뒤에 하세요'
const DEDUPING = '중복 정리 중입니다. 끝난 뒤에 하세요'

/** 손대지 않은 Promise인지 (메서드가 바로 던지지 않고 거절된 Promise를 돌려줬는지) */
const rejected = async (make: () => Promise<unknown>, message: string) => {
  let p: Promise<unknown> | null = null
  expect(() => (p = make())).not.toThrow()
  await expect(p).rejects.toThrow(message)
}

describe('파일 작업끼리 막기', () => {
  it('옮기는 동안: 이름 바꾸기·평점·중복 정리·되돌리기·폴더 빼기·기록만 버리기를 막고, 품번만 정하기는 막지 않는다', async () => {
    let open!: () => void
    const gate = new Promise<void>((r) => (open = r))
    const t = await setup(
      'lock-move',
      (lib, lib2) => {
        fs.mkdirSync(lib2, { recursive: true })
        touch(lib, 'SSIS-001.mp4', 8)
        touch(lib, 'SSIS-002.mp4', 8)
        touch(lib, 'ipx997.mp4', 8)
      },
      {
        moveFs: {
          sameDrive: () => false,
          copy: async (src, dest, w) => {
            await gate
            await copyVerifiedWatched(src, dest, w)
          },
        },
      },
    )
    let running: Promise<unknown> | null = null
    try {
      const a = t.at('SSIS-001.mp4')
      const b = t.at('SSIS-002.mp4')
      const c = t.at('ipx997.mp4')
      running = t.svc.move({ ids: [a.id], root: 'r2', dir: '', cross: [a.id] })
      for (let i = 0; i < 200 && t.saved().pendingMove?.step !== 'copy'; i++) await new Promise((r) => setTimeout(r, 10))
      expect(t.saved().pendingMove).toMatchObject({ step: 'copy' })

      // 동기 메서드는 바로 던진다
      expect(() => t.svc.setRating([b.id], 2)).toThrow(MOVING)
      expect(() => t.svc.assign([c.id], 'IPX-997', true)).toThrow(MOVING)
      expect(() => t.svc.accept([c.id], true)).toThrow(MOVING)
      expect(() => t.svc.undoRename('x')).toThrow(MOVING)
      expect(() => t.svc.undoDedupe('x')).toThrow(MOVING)
      expect(() => t.svc.discardMoveJournal()).toThrow(MOVING)
      expect(() => t.svc.discardDedupeJournal('x')).toThrow(MOVING)
      expect(() => t.svc.removeRoot('r2')).toThrow('파일을 옮기는 중입니다. 끝난 뒤에 빼세요')
      // async 메서드는 거절된 Promise
      await rejected(() => t.svc.dedupe({ files: [a.id, b.id], keep: a.id, place: a.id, name: 'keep', rating: 0, adoptSubs: false }, async () => {}), MOVING)
      await rejected(() => t.svc.move({ ids: [b.id], root: 'r2', dir: '' }), '다른 파일을 옮기는 중입니다')
      await rejected(() => t.svc.undoMove('x'), '다른 파일을 옮기는 중입니다')
      await rejected(() => t.svc.trash({ ids: [b.id] }, async () => {}), MOVING)
      await rejected(() => t.svc.codeNames(CODE_NAMES), MOVING)
      await rejected(() => t.svc.undoCodeNames('x'), MOVING)
      // 이름을 바꾸지 않는 품번 정하기·아님은 막지 않는다
      expect(t.svc.assign([c.id], 'IPX-997', false)).toMatchObject({ linked: 1, renamed: 0 })
      expect(() => t.svc.reject([b.id])).not.toThrow()
      expect(fs.existsSync(path.join(t.lib, 'ipx997.mp4'))).toBe(true)
    } finally {
      t.svc.cancelMove()
      open()
      await running?.catch(() => 0)
      await t.close()
    }
  }, 30_000)

  it('중복 정리 중: 이름 바꾸기·평점·폴더 빼기·기록만 버리기·옮기기·옮기기 되돌리기를 막고, 품번만 정하기는 막지 않는다', async () => {
    let open!: () => void
    const gate = new Promise<void>((r) => (open = r))
    let trashing!: () => void
    const started = new Promise<void>((r) => (trashing = r))
    const t = await setup('lock-dedupe', (lib) => {
      touch(lib, 'A/SSIS-001.mp4', 8)
      touch(lib, 'B/SSIS-001 hd.mp4', 12)
      touch(lib, 'C/SSIS-002.mp4', 8)
    })
    let running: Promise<unknown> | null = null
    try {
      const a = t.at('A/SSIS-001.mp4')
      const b = t.at('B/SSIS-001 hd.mp4')
      const c = t.at('C/SSIS-002.mp4')
      running = t.svc.dedupe({ files: [a.id, b.id], keep: b.id, place: a.id, name: 'place', rating: 0, adoptSubs: false }, async (p) => {
        trashing()
        await gate
        fs.rmSync(p)
      })
      await started
      expect(t.svc.cleaning()).toBe(true)
      await rejected(() => t.svc.move({ ids: [c.id], root: 'r1', dir: 'D' }), '중복 정리 중입니다. 끝난 뒤에 옮기세요')
      await rejected(() => t.svc.undoMove('x'), '중복 정리 중입니다. 끝난 뒤에 되돌리세요')
      await rejected(() => t.svc.trash({ ids: [c.id] }, async () => {}), DEDUPING)
      await rejected(() => t.svc.codeNames(CODE_NAMES), DEDUPING)
      // 다른 정리는 dedupe.ts가 막는다 (거절된 Promise)
      await rejected(
        () => t.svc.dedupe({ files: [a.id, b.id], keep: b.id, place: a.id, name: 'place', rating: 0, adoptSubs: false }, async () => {}),
        '다른 묶음을 정리하는 중입니다',
      )
      expect(() => t.svc.undoDedupe('x')).toThrow('정리하는 중입니다. 끝난 뒤에 되돌리세요')
      // 정리하는 파일을 건드릴 수 있는 것: 평점·품번 이름 바꾸기·이름 바꾸기 되돌리기·폴더 빼기·기록만 버리기 (동기 메서드는 바로 던진다)
      expect(() => t.svc.setRating([c.id], 2)).toThrow(DEDUPING)
      expect(() => t.svc.assign([c.id], 'SSIS-003', true)).toThrow(DEDUPING)
      expect(() => t.svc.accept([c.id], true)).toThrow(DEDUPING)
      expect(() => t.svc.undoRename('x')).toThrow(DEDUPING)
      expect(() => t.svc.removeRoot('r1')).toThrow('중복 정리 중입니다. 끝난 뒤에 빼세요')
      expect(() => t.svc.discardMoveJournal()).toThrow(DEDUPING)
      expect(() => t.svc.discardDedupeJournal('x')).toThrow(DEDUPING)
      // 이름을 바꾸지 않는 품번 정하기·아님은 막지 않는다
      expect(t.svc.assign([c.id], 'SSIS-002', false)).toMatchObject({ linked: 1, renamed: 0 })
      expect(() => t.svc.reject([c.id])).not.toThrow()
      expect(ls(path.join(t.lib, 'C'))).toEqual(['SSIS-002.mp4'])
      expect(t.svc.listing().roots.map((r) => r.id)).toContain('r1')
    } finally {
      open()
      await running?.catch(() => 0)
      await t.close()
    }
  }, 30_000)

  it('휴지통으로 보내는 중: 이름 바꾸기·평점·중복 정리·정리 되돌리기·폴더 빼기·기록만 버리기·옮기기·옮기기 되돌리기·다른 휴지통을 막고, 품번만 정하기는 막지 않는다', async () => {
    let open!: () => void
    const gate = new Promise<void>((r) => (open = r))
    let trashing!: () => void
    const started = new Promise<void>((r) => (trashing = r))
    const t = await setup('lock-trash', (lib) => {
      touch(lib, 'A/SSIS-001.mp4', 8)
      touch(lib, 'B/SSIS-001 hd.mp4', 12)
      touch(lib, 'C/SSIS-002.mp4', 8)
      touch(lib, 'D/ipx997.mp4', 8)
    })
    const TRASHING = '휴지통으로 보내는 중입니다. 끝난 뒤에 하세요'
    let running: Promise<unknown> | null = null
    try {
      const a = t.at('A/SSIS-001.mp4')
      const b = t.at('B/SSIS-001 hd.mp4')
      const c = t.at('C/SSIS-002.mp4')
      const d = t.at('D/ipx997.mp4')
      // 가짜 휴지통: 문이 열릴 때까지 기다린 뒤 tests/.tmp 안의 다른 곳으로 옮겨 둔다
      running = t.svc.trash({ ids: [c.id] }, async (p) => {
        trashing()
        await gate
        fs.renameSync(p, path.join(t.dir, 'trashed.mp4'))
      })
      await started
      expect(t.svc.cleaning()).toBe(true)
      // 동기 메서드는 바로 던진다
      expect(() => t.svc.setRating([a.id], 2)).toThrow(TRASHING)
      expect(() => t.svc.assign([d.id], 'IPX-997', true)).toThrow(TRASHING)
      expect(() => t.svc.accept([d.id], true)).toThrow(TRASHING)
      expect(() => t.svc.undoRename('x')).toThrow(TRASHING)
      expect(() => t.svc.undoDedupe('x')).toThrow(TRASHING)
      expect(() => t.svc.removeRoot('r1')).toThrow('휴지통으로 보내는 중입니다. 끝난 뒤에 빼세요')
      expect(() => t.svc.discardMoveJournal()).toThrow(TRASHING)
      expect(() => t.svc.discardDedupeJournal('x')).toThrow(TRASHING)
      // async 메서드는 거절된 Promise
      await rejected(() => t.svc.dedupe({ files: [a.id, b.id], keep: b.id, place: a.id, name: 'place', rating: 0, adoptSubs: false }, async () => {}), TRASHING)
      await rejected(() => t.svc.move({ ids: [a.id], root: 'r1', dir: 'C' }), '휴지통으로 보내는 중입니다. 끝난 뒤에 옮기세요')
      await rejected(() => t.svc.undoMove('x'), '휴지통으로 보내는 중입니다. 끝난 뒤에 되돌리세요')
      await rejected(() => t.svc.trash({ ids: [a.id] }, async () => {}), '다른 파일을 휴지통으로 보내는 중입니다')
      await rejected(() => t.svc.codeNames(CODE_NAMES), TRASHING)
      // 이름을 바꾸지 않는 품번 정하기·아님은 막지 않는다
      expect(t.svc.assign([d.id], 'IPX-997', false)).toMatchObject({ linked: 1, renamed: 0 })
      expect(() => t.svc.reject([b.id])).not.toThrow()
      expect(ls(path.join(t.lib, 'A'))).toEqual(['SSIS-001.mp4'])
      open()
      expect(await running).toMatchObject({ trashed: 1, failed: [] })
      expect(t.svc.cleaning()).toBe(false)
    } finally {
      open()
      await running?.catch(() => 0)
      await t.close()
    }
  }, 30_000)

  it('품번 이름으로 바꾸는 중: 이름 바꾸기·평점·중복 정리·정리 되돌리기·폴더 빼기·옮기기·옮기기 되돌리기·휴지통·다른 품번 이름 바꾸기와 품번 정하기·아님까지 막는다', async () => {
    const CODE_NAMING = '품번 이름으로 바꾸는 중입니다. 끝난 뒤에 하세요'
    const t = await setup('lock-codenames', (lib) => {
      touch(lib, 'A/site800.com@SSIS-001.mp4', 8)
      touch(lib, 'B/SSIS-001 hd.mp4', 12)
      touch(lib, 'C/SSIS-002.mp4', 8)
      touch(lib, 'D/ipx997.mp4', 8)
    })
    let running: Promise<unknown> | null = null
    try {
      const a = t.at('A/site800.com@SSIS-001.mp4')
      const b = t.at('B/SSIS-001 hd.mp4')
      const c = t.at('C/SSIS-002.mp4')
      const d = t.at('D/ipx997.mp4')
      const target = { root: 'r1', rel: 'A' }
      const plan = t.svc.codeNamePlan(target)
      expect(plan.count).toBe(1)
      // 재생 중인 파일이라 다시 시도하며 기다리는 동안 (0.75초쯤) 막기를 본다
      holdOpen(path.join(t.lib, 'A', 'site800.com@SSIS-001.mp4'))
      running = t.svc.codeNames({ target, token: plan.token, torrentOk: false })
      expect(t.svc.cleaning()).toBe(true)
      expect(t.svc.restoreBlock()).toBe(CODE_NAMING)
      // 동기 메서드는 바로 던진다
      expect(() => t.svc.setRating([c.id], 2)).toThrow(CODE_NAMING)
      expect(() => t.svc.discardDedupeJournal('x')).toThrow(CODE_NAMING)
      expect(() => t.svc.assign([d.id], 'IPX-997', true)).toThrow(CODE_NAMING)
      expect(() => t.svc.accept([d.id], true)).toThrow(CODE_NAMING)
      expect(() => t.svc.undoRename('x')).toThrow(CODE_NAMING)
      expect(() => t.svc.undoDedupe('x')).toThrow(CODE_NAMING)
      expect(() => t.svc.removeRoot('r1')).toThrow('품번 이름으로 바꾸는 중입니다. 끝난 뒤에 빼세요')
      // async 메서드는 거절된 Promise
      await rejected(() => t.svc.dedupe({ files: [a.id, b.id], keep: b.id, place: a.id, name: 'place', rating: 0, adoptSubs: false }, async () => {}), CODE_NAMING)
      await rejected(() => t.svc.move({ ids: [c.id], root: 'r1', dir: 'D' }), '품번 이름으로 바꾸는 중입니다. 끝난 뒤에 옮기세요')
      await rejected(() => t.svc.undoMove('x'), '품번 이름으로 바꾸는 중입니다. 끝난 뒤에 되돌리세요')
      await rejected(() => t.svc.trash({ ids: [c.id] }, async () => {}), CODE_NAMING)
      await rejected(() => t.svc.codeNames({ target, token: plan.token, torrentOk: false }), '다른 품번 이름 바꾸기를 하는 중입니다')
      await rejected(() => t.svc.undoCodeNames('x'), '다른 품번 이름 바꾸기를 하는 중입니다')
      // 품번 정하기·아님도 막는다 (뒤 파일이 낡은 품번으로 바뀌지 않게)
      expect(() => t.svc.assign([d.id], 'IPX-997', false)).toThrow(CODE_NAMING)
      expect(() => t.svc.reject([b.id])).toThrow(CODE_NAMING)
      expect(t.svc.cleaning()).toBe(true)
      const r = (await running) as { renamed: number; failed: { reason: string }[] }
      expect(r.renamed).toBe(0)
      expect(r.failed[0].reason).toMatch(/다른 프로그램이 쓰고 있습니다/)
      expect(t.svc.cleaning()).toBe(false)
      expect(ls(path.join(t.lib, 'A'))).toEqual(['site800.com@SSIS-001.mp4'])
    } finally {
      await running?.catch(() => 0)
      await t.close()
    }
  }, 30_000)
})
