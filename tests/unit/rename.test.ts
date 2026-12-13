// 평점·품번 이름 바꾸기(rename.ts)가 있는 파일을 덮어쓰지 않는지: 계획한 뒤 바꾸기 전에 그 이름이 생긴 경우,
// 자막 이름이 이미 있는 경우, 되돌릴 때 원래 이름이 쓰인 경우. 대소문자만 바꾸기는 그대로 된다.
// 가짜 영상(몇 바이트)을 tests/.tmp에 만든다. 그새 생기는 파일은 fs.linkSync를 가로채 흉내 낸다.
import fs from 'node:fs'
import path from 'node:path'
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest'
import { applyRename, planRename, renameError, undoRename } from '../../src/main/videos/rename'
import { ls, setup, touch } from './moveFixture'
import { cleanTmp, tmpDir } from './tmp'

afterAll(cleanTmp)
afterEach(() => vi.restoreAllMocks())

/** 이름이 name인 곳으로 하드 링크를 만들려는 순간, 다른 프로그램이 그 이름을 만든 것처럼 한다 (한 번만) */
function appearOnLink(name: string, content = 'someone else'): void {
  const real = fs.linkSync
  vi.spyOn(fs, 'linkSync').mockImplementation((from, to) => {
    if (path.basename(String(to)) === name && !fs.existsSync(to)) fs.writeFileSync(to, content)
    return real(from, to)
  })
}

describe('이름 바꾸기는 덮어쓰지 않는다', () => {
  it('계획한 뒤 그 이름이 생기면 영상을 바꾸지 않고 예외 (생긴 파일·영상·자막 모두 그대로)', () => {
    const dir = tmpDir('rename-race-')
    touch(dir, 'ipx997.mp4', 8, 1)
    touch(dir, 'ipx997.srt', 2, 1)
    const plan = planRename(path.join(dir, 'ipx997.mp4'), 'IPX-997.mp4')!
    expect(plan).toMatchObject({ to: 'IPX-997.mp4', subs: [['ipx997.srt', 'IPX-997.srt']] })
    // 계획 뒤에 다른 프로그램이 그 이름을 만든다
    fs.writeFileSync(path.join(dir, 'IPX-997.mp4'), 'someone else')
    let err: unknown
    try {
      applyRename(plan)
    } catch (e) {
      err = e
    }
    expect(err).toMatchObject({ code: 'EEXIST' })
    expect(renameError(err)).toBe('IPX-997.mp4 이름의 파일이 이미 있습니다')
    expect(ls(dir)).toEqual(['IPX-997.mp4', 'ipx997.mp4', 'ipx997.srt'])
    expect(fs.readFileSync(path.join(dir, 'IPX-997.mp4'), 'utf8')).toBe('someone else')
    expect(fs.readFileSync(path.join(dir, 'ipx997.mp4'))).toEqual(Buffer.alloc(8, 1))
  })

  it('바꾸기 바로 그 순간에 생긴 이름도 덮어쓰지 않는다 (하드 링크가 막는다)', () => {
    const dir = tmpDir('rename-race2-')
    touch(dir, 'ipx997.mp4', 8, 1)
    const plan = planRename(path.join(dir, 'ipx997.mp4'), 'IPX-997.mp4')!
    appearOnLink('IPX-997.mp4')
    expect(() => applyRename(plan)).toThrow(expect.objectContaining({ code: 'EEXIST' }))
    expect(fs.readFileSync(path.join(dir, 'IPX-997.mp4'), 'utf8')).toBe('someone else')
    expect(fs.readFileSync(path.join(dir, 'ipx997.mp4'))).toEqual(Buffer.alloc(8, 1))
  })

  it('자막 이름이 그새 생겼으면 그 자막은 바꾸지 않고 (덮어쓰지 않음) 바꾼 것에서 뺀다. 영상과 다른 자막은 바뀐다', () => {
    const dir = tmpDir('rename-sub-')
    touch(dir, 'ipx997.mp4', 8, 1)
    touch(dir, 'ipx997.srt', 2, 1)
    touch(dir, 'ipx997.ko.srt', 2, 2)
    const plan = planRename(path.join(dir, 'ipx997.mp4'), 'IPX-997.mp4')!
    expect(plan.subs.length).toBe(2)
    fs.writeFileSync(path.join(dir, 'IPX-997.srt'), 'other sub')
    const done = applyRename(plan)
    expect(done.subs).toEqual([['ipx997.ko.srt', 'IPX-997.ko.srt']])
    expect(ls(dir)).toEqual(['IPX-997.ko.srt', 'IPX-997.mp4', 'IPX-997.srt', 'ipx997.srt'])
    expect(fs.readFileSync(path.join(dir, 'IPX-997.srt'), 'utf8')).toBe('other sub')
    expect(fs.readFileSync(path.join(dir, 'ipx997.srt'))).toEqual(Buffer.alloc(2, 1))

    // 되돌리기는 바꾼 자막만 되돌린다 (남의 자막은 그대로)
    undoRename(done)
    expect(ls(dir)).toEqual(['IPX-997.srt', 'ipx997.ko.srt', 'ipx997.mp4', 'ipx997.srt'])
    expect(fs.readFileSync(path.join(dir, 'IPX-997.srt'), 'utf8')).toBe('other sub')
  })

  it('되돌릴 때 원래 이름이 쓰였으면 영상은 예외, 자막은 덮어쓰지 않고 넘어간다', () => {
    const dir = tmpDir('rename-undo-')
    touch(dir, 'ipx997.mp4', 8, 1)
    touch(dir, 'ipx997.srt', 2, 1)
    const done = applyRename(planRename(path.join(dir, 'ipx997.mp4'), 'IPX-997.mp4')!)
    fs.writeFileSync(path.join(dir, 'ipx997.mp4'), 'new video')
    expect(() => undoRename(done)).toThrow('ipx997.mp4 이름의 파일이 이미 있습니다')
    expect(fs.readFileSync(path.join(dir, 'ipx997.mp4'), 'utf8')).toBe('new video')
    expect(fs.readFileSync(path.join(dir, 'IPX-997.mp4'))).toEqual(Buffer.alloc(8, 1))

    fs.rmSync(path.join(dir, 'ipx997.mp4'))
    fs.writeFileSync(path.join(dir, 'ipx997.srt'), 'new sub')
    undoRename(done)
    expect(ls(dir)).toEqual(['IPX-997.srt', 'ipx997.mp4', 'ipx997.srt'])
    expect(fs.readFileSync(path.join(dir, 'ipx997.srt'), 'utf8')).toBe('new sub')
    expect(fs.readFileSync(path.join(dir, 'ipx997.mp4'))).toEqual(Buffer.alloc(8, 1))
  })

  it('대소문자만 다른 이름으로는 그대로 바꾸고 되돌린다 (자막도)', () => {
    const dir = tmpDir('rename-case-')
    touch(dir, 'abp-721.mp4', 8, 1)
    touch(dir, 'abp-721.srt', 2, 1)
    const plan = planRename(path.join(dir, 'abp-721.mp4'), 'ABP-721.mp4')!
    expect(plan).toMatchObject({ to: 'ABP-721.mp4', subs: [['abp-721.srt', 'ABP-721.srt']] })
    const done = applyRename(plan)
    expect(done.subs).toEqual(plan.subs)
    expect(ls(dir)).toEqual(['ABP-721.mp4', 'ABP-721.srt'])
    undoRename(done)
    expect(ls(dir)).toEqual(['abp-721.mp4', 'abp-721.srt'])
    expect(fs.readFileSync(path.join(dir, 'abp-721.mp4'))).toEqual(Buffer.alloc(8, 1))
  })
})

describe('평점·품번 이름 바꾸기에서', () => {
  it('평점: 자막 이름이 바꾸는 순간 생기면 그 자막은 그대로 두고 "자막 1개를 바꾸지 못했습니다"로 알린다', async () => {
    const t = await setup('rename-rating-sub', (lib) => {
      touch(lib, 'SSIS-001.mp4', 8, 1)
      touch(lib, 'SSIS-001.srt', 2, 1)
    })
    try {
      const a = t.at('SSIS-001.mp4')
      appearOnLink('SSIS-001ㅁ.srt', 'other sub')
      const r = t.svc.setRating([a.id], 1)
      expect(r).toEqual({ changed: 1, failed: [{ name: 'SSIS-001.mp4', reason: '이름은 바꿨지만 자막 1개를 바꾸지 못했습니다' }] })
      expect(ls(t.lib)).toEqual(['SSIS-001.srt', 'SSIS-001ㅁ.mp4', 'SSIS-001ㅁ.srt'])
      expect(fs.readFileSync(path.join(t.lib, 'SSIS-001ㅁ.srt'), 'utf8')).toBe('other sub')
      expect(t.svc['store'].state.get().renames[0]).toMatchObject({ kind: 'rating', subs: [] })
    } finally {
      await t.close()
    }
  }, 30_000)

  it('품번 이름 바꾸기: 영상 이름이 바꾸는 순간 생기면 이름은 그대로 두고 실패로 알린다 (품번은 잇는다)', async () => {
    const t = await setup('rename-accept-race', (lib) => {
      touch(lib, 'ipx997.mp4', 8, 1)
    })
    try {
      const f = t.at('ipx997.mp4')
      appearOnLink('ipx-997.mp4')
      const r = t.svc.accept([f.id], true)
      expect(r).toEqual({ linked: 1, renamed: 0, kept: 0, failed: [{ name: 'ipx997.mp4', reason: 'ipx-997.mp4 이름의 파일이 이미 있습니다' }] })
      expect(ls(t.lib)).toEqual(['ipx-997.mp4', 'ipx997.mp4'])
      expect(fs.readFileSync(path.join(t.lib, 'ipx-997.mp4'), 'utf8')).toBe('someone else')
      expect(fs.readFileSync(path.join(t.lib, 'ipx997.mp4'))).toEqual(Buffer.alloc(8, 1))
      expect(t.svc['store'].state.get().renames).toEqual([])
    } finally {
      await t.close()
    }
  }, 30_000)
})
