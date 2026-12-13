// 품번 이름으로 바꾸기 (main의 videos/codeNames.ts, 소유자 결정 2026-10-17): 미리 보기는 파일을 건드리지 않고, 실행은 미리 본 계획 그대로일 때만
// 파일마다 다시 확인하며 덮어쓰지 않는 이름 바꾸기(자막 함께)로 바꾸고, 이름 바꾼 기록(묶음 번호)에 남겨 하나씩·묶음째 되돌린다.
// 건너뛰는 까닭(품번 없음·검수 대기·데이터 밖·여러 품번·DVD·받는 중·연결 경로·드라이브·바뀐 파일·같은 이름·확장자만 다른 영상·자막·다시 못 읽는 이름)을 본다.
// 가짜 영상은 tests/.tmp에만 만든다 (moveFixture). 다른 프로그램이 연 파일은 holdOpen으로 흉내 낸다.
import fs from 'node:fs'
import path from 'node:path'
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest'
import { dupSignature, type CodeNamePlan, type CodeNameProgress, type CodeNameSkip } from '@shared/videoTypes'
import { codeNameRequestFrom, codeNameTargetFrom } from '../../src/main/videos/codeNames'
import { renameNoReplace } from '../../src/main/videos/fileOps'
import { fileMark } from '../../src/main/videos/rename'
import { fileId } from '../../src/main/videos/scan'
import { holdOpen, ls, MTIME, R, reopen, setup, touch, videosLog } from './moveFixture'
import { cleanTmp, tmpDir } from './tmp'

afterAll(cleanTmp)
afterEach(() => vi.restoreAllMocks())

/** 대소문자를 가리는 폴더 흉내: dir의 이름 목록에 extra를 더한다 (윈도우 NTFS에서는 한 폴더에 대소문자만 다른 두 파일을 만들 수 없다) */
function caseSensitiveDir(dir: string, extra: string) {
  const real = fs.readdirSync
  return vi.spyOn(fs, 'readdirSync').mockImplementation(((p: fs.PathLike, o?: unknown) => {
    const out = real(p, o as never) as unknown
    if (path.resolve(String(p)) === path.resolve(dir) && Array.isArray(out) && typeof out[0] === 'string') return [...(out as string[]), extra]
    return out
  }) as typeof fs.readdirSync)
}

const skipped = (plan: CodeNamePlan) => Object.fromEntries(plan.skipped.map((s) => [s.reason, s.count])) as Partial<Record<CodeNameSkip, number>>

describe('품번 이름으로 바꾸기', () => {
  it('고른 폴더(하위 폴더 포함)의 영상만 품번 이름으로: 미리 보기는 파일을 건드리지 않고, 실행은 자막과 함께 바꾸고 기록·영상 정보를 따라가며, 하나씩·묶음째 되돌린다', async () => {
    const ssis = fileId('r1', R('A/site800.com@SSIS-001 ㅁㅁ.mp4'))
    const t = await setup(
      'codenames-main',
      (lib) => {
        touch(lib, 'A/site800.com@SSIS-001 ㅁㅁ.mp4', 8)
        touch(lib, 'A/site800.com@SSIS-001 ㅁㅁ.srt', 2)
        touch(lib, 'A/site800.com@SSIS-001 ㅁㅁ.ko.srt', 2)
        touch(lib, 'A/sub/[Abc.la]abp-721cd1.avi', 9)
        touch(lib, 'A/random clip.mp4', 7)
        touch(lib, 'A/SSIS-002.mp4', 6)
        touch(lib, 'B/IPX-997 FHD.mp4', 5)
      },
      { media: { [ssis]: { d: 100, w: 1920, h: 1080, v: 'h264', size: 8, mtime: MTIME.getTime() } } },
    )
    try {
      const before = { A: ls(path.join(t.lib, 'A')), sub: ls(path.join(t.lib, 'A', 'sub')), B: ls(path.join(t.lib, 'B')) }
      const target = { root: 'r1', rel: 'A' }
      const plan = t.svc.codeNamePlan(target)
      expect(plan).toMatchObject({ label: 'r1 › A', total: 4, count: 2, more: 0, torrent: 0, subs: 2 })
      expect(plan.examples).toEqual([
        { from: 'site800.com@SSIS-001 ㅁㅁ.mp4', to: 'SSIS-001 ㅁㅁ.mp4' },
        { from: '[Abc.la]abp-721cd1.avi', to: 'ABP-721 cd1.avi' },
      ])
      expect(skipped(plan)).toEqual({ nocode: 1, done: 1 })
      expect(plan.skipped.find((s) => s.reason === 'nocode')?.examples).toEqual(['random clip.mp4'])
      // 미리 보기는 아무것도 바꾸지 않는다
      expect({ A: ls(path.join(t.lib, 'A')), sub: ls(path.join(t.lib, 'A', 'sub')), B: ls(path.join(t.lib, 'B')) }).toEqual(before)

      const progress: CodeNameProgress[] = []
      const r = await t.svc.codeNames({ target, token: plan.token, torrentOk: false }, (p) => progress.push(p))
      expect(r).toMatchObject({ renamed: 2, subs: 2, failed: [], warnings: [] })
      expect(progress).toEqual([
        { done: 1, total: 2 },
        { done: 2, total: 2 },
      ])
      expect(ls(path.join(t.lib, 'A'))).toEqual(['SSIS-001 ㅁㅁ.ko.srt', 'SSIS-001 ㅁㅁ.mp4', 'SSIS-001 ㅁㅁ.srt', 'SSIS-002.mp4', 'random clip.mp4', 'sub'])
      expect(ls(path.join(t.lib, 'A', 'sub'))).toEqual(['ABP-721 cd1.avi'])
      expect(ls(path.join(t.lib, 'B'))).toEqual(before.B)
      // 이름 바꾼 기록: 품번 이름 바꾸기와 같은 종류(kind 없음), 같은 묶음 번호
      const entries = t.svc.renames().filter((e) => e.batch === r.batch)
      expect(entries).toHaveLength(2)
      expect(entries.every((e) => e.kind === undefined && !e.undone)).toBe(true)
      const ssisEntry = entries.find((e) => e.to === R('A/SSIS-001 ㅁㅁ.mp4'))!
      expect(ssisEntry).toMatchObject({ from: R('A/site800.com@SSIS-001 ㅁㅁ.mp4'), subs: expect.arrayContaining([['site800.com@SSIS-001 ㅁㅁ.srt', 'SSIS-001 ㅁㅁ.srt']]) })
      // 목록·영상 정보가 새 이름을 따라간다 (다시 훑어도 같은 품번·분할 번호)
      const now = t.at('A/SSIS-001 ㅁㅁ.mp4')
      expect(now).toMatchObject({ code: 'SSIS-001', kind: 'catalog', width: 1920 })
      await t.svc.scan()
      expect(t.at('A/SSIS-001 ㅁㅁ.mp4')).toMatchObject({ code: 'SSIS-001', part: null, kind: 'catalog', subs: 2 })
      expect(t.at('A/sub/ABP-721 cd1.avi')).toMatchObject({ code: 'ABP-721', part: 1, kind: 'catalog' })
      const log = videosLog(t)
      expect(log).toContain(`품번 이름으로: ${path.join(t.lib, R('A/site800.com@SSIS-001 ㅁㅁ.mp4'))} → SSIS-001 ㅁㅁ.mp4 (자막 2개 함께)`)
      expect(log).toContain('품번 이름으로 바꿈 (r1 › A): 영상 2개, 자막 2개')
      // 다시 보면 바꿀 것이 없다
      expect(t.svc.codeNamePlan(target)).toMatchObject({ count: 0 })

      // 하나씩 되돌리기 (기존 길) → 묶음째 되돌리기는 남은 것만
      t.svc.undoRename(entries.find((e) => e.to.endsWith('ABP-721 cd1.avi'))!.id)
      expect(ls(path.join(t.lib, 'A', 'sub'))).toEqual(['[Abc.la]abp-721cd1.avi'])
      const u = await t.svc.undoCodeNames(r.batch)
      expect(u).toEqual({ undone: 1, failed: [] })
      expect({ A: ls(path.join(t.lib, 'A')), sub: ls(path.join(t.lib, 'A', 'sub')), B: ls(path.join(t.lib, 'B')) }).toEqual(before)
      expect(t.at('A/site800.com@SSIS-001 ㅁㅁ.mp4')).toMatchObject({ id: ssis, width: 1920 })
      await expect(t.svc.undoCodeNames(r.batch)).rejects.toThrow('되돌릴 기록이 없습니다')
    } finally {
      await t.close()
    }
  })

  it('모든 영상 폴더: 건너뛰는 까닭을 센다 (덮어쓰지 않고, 같은 새 이름이면 둘 다, 자막이 섞이면 하지 않는다)', async () => {
    const t = await setup('codenames-skip', (lib) => {
      touch(lib, 'ok/[x] SSIS-002 FHD.mp4', 8)
      touch(lib, 'C/SSIS-001 SSIS-002.mp4', 8) // 다른 작품의 품번도 있음
      touch(lib, 'C/FC2-PPV-1234567.mp4', 8) // 데이터 밖 (정하지 않음)
      touch(lib, 'C/ipx997.mp4', 8) // 검수 대기
      touch(lib, 'D/site800.com@SSIS-001.mp4', 9) // 같은 이름이 이미 있음
      touch(lib, 'D/SSIS-001.mp4', 8) // 이미 품번 이름
      touch(lib, 'E/x SSIS-002.mp4', 8) // 같은 폴더의 두 영상이 같은 새 이름 (확장자만 다름)
      touch(lib, 'E/y SSIS-002.mkv', 9)
      touch(lib, 'F/a IPX-997.mp4', 8) // 확장자만 다른 같은 이름의 영상이 이미 있음
      touch(lib, 'F/IPX-997.mkv', 9)
      touch(lib, 'G/abc SSIS-001.mp4', 8) // 확장자만 다른 다른 영상과 자막을 함께 씀
      touch(lib, 'G/abc SSIS-001.wmv', 9)
      touch(lib, 'G/abc SSIS-001.srt', 2)
      touch(lib, 'H/SSIS-002 old.mp4', 8) // 새 이름의 자막이 이미 있음 (주인 없는 자막을 데려가지 않는다)
      touch(lib, 'H/SSIS-002.srt', 2)
      touch(lib, 'I/SSIS-001/VIDEO_TS/VIDEO_TS.IFO', 2) // DVD
      touch(lib, 'I/SSIS-001/VIDEO_TS/VTS_01_1.VOB', 20)
      touch(lib, 'J/ABP-721 x.mp4', 8) // 훑은 뒤 바뀜
      touch(lib, 'K/IPX-997 y.mp4', 8) // 훑은 뒤 폴더가 연결(junction)로 바뀜
      touch(lib, 'L/aoz301z_cd2.mp4', 8) // 다시 못 읽는 이름 (정한 품번 AOZ-301Z + 분할 2)
      touch(lib, 'M/clip.mp4', 8) // 품번 없음
    })
    const link = path.join(t.lib, 'K')
    try {
      // 정하기: G의 wmv는 품번 없음으로, L은 데이터 밖 품번으로 (이름은 바꾸지 않는다)
      t.svc.assign([t.at('G/abc SSIS-001.wmv').id], null, false)
      t.svc.assign([t.at('L/aoz301z_cd2.mp4').id], 'AOZ-301Z', false)
      expect(t.at('C/ipx997.mp4').review).toMatchObject({ code: 'IPX-997' })
      fs.writeFileSync(path.join(t.lib, R('J/ABP-721 x.mp4')), Buffer.alloc(20, 1))
      fs.renameSync(link, path.join(t.lib, 'K2'))
      fs.symlinkSync(path.join(t.lib, 'K2'), link, 'junction')
      const before = ls(t.lib).map((d) => [d, ls(path.join(t.lib, d))])

      const plan = t.svc.codeNamePlan({ root: null, rel: '' })
      expect(plan).toMatchObject({ label: '모든 영상 폴더', count: 1, examples: [{ from: '[x] SSIS-002 FHD.mp4', to: 'SSIS-002.mp4' }] })
      expect(skipped(plan)).toEqual({
        ambiguous: 1,
        outside: 1,
        review: 1,
        exists: 1,
        done: 2,
        clash: 2,
        stem: 1,
        twin: 1,
        nocode: 2,
        subs: 1,
        dvd: 1,
        changed: 1,
        link: 1,
        roundtrip: 1,
      })
      expect(ls(t.lib).map((d) => [d, ls(path.join(t.lib, d))])).toEqual(before)
      const r = await t.svc.codeNames({ target: { root: null, rel: '' }, token: plan.token, torrentOk: false })
      expect(r).toMatchObject({ renamed: 1, failed: [] })
      expect(ls(path.join(t.lib, 'ok'))).toEqual(['SSIS-002.mp4'])
      // 나머지는 그대로
      expect(ls(path.join(t.lib, 'D'))).toEqual(['SSIS-001.mp4', 'site800.com@SSIS-001.mp4'])
      expect(ls(path.join(t.lib, 'E'))).toEqual(['x SSIS-002.mp4', 'y SSIS-002.mkv'])
      expect(ls(path.join(t.lib, 'G'))).toEqual(['abc SSIS-001.mp4', 'abc SSIS-001.srt', 'abc SSIS-001.wmv'])
      expect(ls(path.join(t.lib, 'H'))).toEqual(['SSIS-002 old.mp4', 'SSIS-002.srt'])
      expect(ls(path.join(t.lib, 'K2'))).toEqual(['IPX-997 y.mp4'])
      expect(ls(path.join(t.lib, 'L'))).toEqual(['aoz301z_cd2.mp4'])
    } finally {
      try {
        fs.unlinkSync(link)
      } catch {
        // 연결을 만들지 못했으면 없다
      }
      await t.close()
    }
  })

  it('미리 본 뒤 바뀌면 하나도 바꾸지 않고, 화면이 보낸 대상·계획 표시를 다시 확인한다', async () => {
    const t = await setup('codenames-token', (lib) => {
      touch(lib, 'A/site800.com@SSIS-001.mp4', 8)
      touch(lib, 'A/site800.com@SSIS-002.mp4', 8)
    })
    try {
      const target = { root: 'r1', rel: 'A' }
      const plan = t.svc.codeNamePlan(target)
      expect(plan.count).toBe(2)
      // 미리 본 뒤 자막이 생김 → 계획이 다르다
      touch(t.lib, 'A/site800.com@SSIS-002.srt', 2)
      await expect(t.svc.codeNames({ target, token: plan.token, torrentOk: false })).rejects.toThrow('미리 본 뒤 파일 목록이 바뀌었습니다')
      expect(ls(path.join(t.lib, 'A'))).toEqual(['site800.com@SSIS-001.mp4', 'site800.com@SSIS-002.mp4', 'site800.com@SSIS-002.srt'])
      expect(t.svc.cleaning()).toBe(false)
      // 다른 대상의 계획 표시도 받지 않는다
      await expect(t.svc.codeNames({ target: { root: null, rel: '' }, token: plan.token, torrentOk: false })).rejects.toThrow('미리 본 뒤')
      // 화면이 보낸 값
      expect(() => codeNameRequestFrom({ target, token: 'x' })).toThrow('미리 본 계획이 없습니다')
      expect(codeNameRequestFrom({ target, token: 'a'.repeat(20), torrentOk: 'yes' })).toEqual({ target, token: 'a'.repeat(20), torrentOk: false })
      expect(codeNameTargetFrom(null)).toEqual({ root: null, rel: '' })
      expect(() => codeNameTargetFrom({ root: null, rel: 'A' })).toThrow('모든 영상 폴더에는')
      expect(() => codeNameTargetFrom({ root: 'r1', rel: 'x'.repeat(1001) })).toThrow('대상 폴더가 올바르지 않습니다')
      expect(() => t.svc.codeNamePlan({ root: 'nope', rel: '' })).toThrow('등록하지 않은 폴더입니다')
      expect(() => t.svc.codeNamePlan({ root: 'r1', rel: '..\\..' })).toThrow('폴더 경로가 올바르지 않습니다')
      expect(() => t.svc.codeNamePlan({ root: 'r1', rel: 'A/../..' })).toThrow('폴더 경로가 올바르지 않습니다')
      // 대상 폴더 이름은 대소문자를 가리지 않고, 비슷한 이름의 다른 폴더(A2)는 넣지 않는다
      touch(t.lib, 'A2/site800.com@IPX-997.mp4', 8)
      await t.svc.scan()
      expect(t.svc.codeNamePlan({ root: 'r1', rel: 'a' })).toMatchObject({ total: 2, count: 2 })
    } finally {
      await t.close()
    }
  })

  it('qBittorrent: 저장 폴더의 파일은 추가 확인했거나 설정이 꺼진 때만, 받는 중 폴더는 하지 않는다', async () => {
    const q = { save: '', temp: null as string | null }
    const t = await setup(
      'codenames-qbit',
      (lib) => {
        q.save = path.join(lib, 'T')
        touch(lib, 'T/site800.com@SSIS-001.mp4', 8)
        touch(lib, 'U/site800.com@SSIS-002.mp4', 8)
      },
      { qbit: q },
    )
    try {
      const target = { root: null, rel: '' }
      const plan = t.svc.codeNamePlan(target)
      expect(plan).toMatchObject({ count: 2, torrent: 1 })
      const r = await t.svc.codeNames({ target, token: plan.token, torrentOk: false })
      expect(r.renamed).toBe(1)
      expect(r.failed).toEqual([{ name: 'site800.com@SSIS-001.mp4', reason: 'qBittorrent 저장 폴더의 파일입니다 (바꾸면 공유가 끊깁니다. 추가 확인을 한 때만 바꿉니다)' }])
      expect(ls(path.join(t.lib, 'T'))).toEqual(['site800.com@SSIS-001.mp4'])
      expect(ls(path.join(t.lib, 'U'))).toEqual(['SSIS-002.mp4'])
      const again = t.svc.codeNamePlan(target)
      expect(await t.svc.codeNames({ target, token: again.token, torrentOk: true })).toMatchObject({ renamed: 1, failed: [] })
      expect(ls(path.join(t.lib, 'T'))).toEqual(['SSIS-001.mp4'])
      // 받는 중 폴더 (훑은 뒤 qBittorrent 설정이 바뀜)
      touch(t.lib, 'W/site800.com@IPX-997.mp4', 8)
      await t.svc.scan()
      q.temp = path.join(t.lib, 'W')
      expect(skipped(t.svc.codeNamePlan(target))).toMatchObject({ temp: 1 })
    } finally {
      await t.close()
    }
    // 설정 "qBittorrent 파일 한 번 더 묻기"를 끄면 main이 직접 읽고 추가 확인 없이 바꾼다
    const off = await setup(
      'codenames-qbit-off',
      (lib) => {
        touch(lib, 'T/site800.com@SSIS-001.mp4', 8)
      },
      { qbit: { save: '', temp: null }, qbitConfirm: () => false },
    )
    try {
      ;(off.svc as unknown as { deps: { qbit: () => unknown } }).deps.qbit = () => ({ save: path.join(off.lib, 'T'), temp: null })
      const plan = off.svc.codeNamePlan({ root: null, rel: '' })
      expect(plan.torrent).toBe(1)
      expect(await off.svc.codeNames({ target: { root: null, rel: '' }, token: plan.token, torrentOk: false })).toMatchObject({ renamed: 1, failed: [] })
    } finally {
      await off.close()
    }
  })

  it('바꾸기 바로 전에 파일마다 다시 본다: 다른 프로그램이 연 파일·앞 파일을 바꾸는 사이 바뀐 드라이브는 그대로 두고, 연결 안 된 드라이브는 미리 보기에서 뺀다', async () => {
    let swapped = false
    const vols: Record<string, number | null> = {}
    const t = await setup(
      'codenames-recheck',
      (lib) => {
        touch(lib, 'A/site800.com@ABP-721.mp4', 8)
        touch(lib, 'A/site800.com@SSIS-001.mp4', 8)
        touch(lib, 'A/site800.com@SSIS-002.mp4', 8)
        vols.r1 = fs.statSync(lib).dev
      },
      { volumes: vols, moveFs: { volume: (p) => (swapped ? 1 : fs.statSync(p).dev) } },
    )
    try {
      const target = { root: 'r1', rel: '' }
      const plan = t.svc.codeNamePlan(target)
      expect(plan.count).toBe(3)
      holdOpen(path.join(t.lib, R('A/site800.com@ABP-721.mp4')))
      const r = await t.svc.codeNames({ target, token: plan.token, torrentOk: false }, (p) => {
        // 두 번째 파일을 바꾼 뒤 드라이브가 바뀜
        if (p.done === 2) swapped = true
      })
      expect(r.renamed).toBe(1)
      expect(r.failed).toHaveLength(2)
      expect(r.failed[0]).toMatchObject({ name: 'site800.com@ABP-721.mp4' })
      expect(r.failed[0].reason).toMatch(/다른 프로그램이 쓰고 있습니다/)
      expect(r.failed[1]).toEqual({ name: 'site800.com@SSIS-002.mp4', reason: '드라이브가 바뀜 (일련번호가 다름)' })
      expect(ls(path.join(t.lib, 'A'))).toEqual(['SSIS-001.mp4', 'site800.com@ABP-721.mp4', 'site800.com@SSIS-002.mp4'])
      // 연결·일련번호는 이름보다 먼저 본다 (이미 바꾼 SSIS-001.mp4도 센다)
      expect(skipped(t.svc.codeNamePlan(target))).toEqual({ volume: 3 })
      swapped = false
      t.svc['store'].current.set('r1', null)
      expect(skipped(t.svc.codeNamePlan(target))).toEqual({ offline: 3 })
    } finally {
      await t.close()
    }
  }, 15_000)

  it('정한 품번은 새 이름을 따라가고 대소문자만 바꾸는 이름도 된다. 앞선 평점 기록은 되돌릴 수 없게 했다가 묶음을 되돌리면 다시 풀린다', async () => {
    const t = await setup('codenames-assigned', (lib) => {
      touch(lib, 'ssis-001.mp4', 8)
      touch(lib, 'my clip ㅁ.mp4', 8)
    })
    try {
      t.svc.assign([t.at('my clip ㅁ.mp4').id], 'IPX-997', false)
      expect(t.svc.setRating([t.at('ssis-001.mp4').id], 0)).toMatchObject({ changed: 0 })
      expect(t.svc.setRating([t.at('my clip ㅁ.mp4').id], 2)).toMatchObject({ changed: 1 })
      const target = { root: 'r1', rel: '' }
      const plan = t.svc.codeNamePlan(target)
      expect(plan.examples).toEqual([
        { from: 'my clip ㅁㅁ.mp4', to: 'IPX-997 ㅁㅁ.mp4' },
        { from: 'ssis-001.mp4', to: 'SSIS-001.mp4' },
      ])
      const r = await t.svc.codeNames({ target, token: plan.token, torrentOk: false })
      expect(r).toMatchObject({ renamed: 2, failed: [] })
      expect(ls(t.lib)).toEqual(['IPX-997 ㅁㅁ.mp4', 'SSIS-001.mp4'])
      const assigned = () => (t.svc as unknown as { store: { state: { get(): { assigned: object } } } }).store.state.get().assigned
      expect(Object.values(assigned())).toEqual([expect.objectContaining({ code: 'IPX-997', name: 'IPX-997 ㅁㅁ.mp4' })])
      expect(t.svc.renames().find((e) => e.kind === 'rating')).toMatchObject({ moved: true })
      await t.svc.scan()
      expect(t.at('IPX-997 ㅁㅁ.mp4')).toMatchObject({ code: 'IPX-997', how: 'assigned' })
      expect(await t.svc.undoCodeNames(r.batch)).toEqual({ undone: 2, failed: [] })
      expect(ls(t.lib)).toEqual(['my clip ㅁㅁ.mp4', 'ssis-001.mp4'])
      expect(Object.values(assigned())).toEqual([expect.objectContaining({ code: 'IPX-997', name: 'my clip ㅁㅁ.mp4' })])
      expect(t.svc.renames().find((e) => e.kind === 'rating')).toMatchObject({ moved: false, undone: false })
    } finally {
      await t.close()
    }
  })

  it('대소문자를 가리는 폴더: 대소문자만 다른 다른 파일이 있으면 계획에서 건너뛰고, renameNoReplace도 덮어쓰지 않는다 (되돌리기·중복 정리도 같은 길)', async () => {
    const t = await setup('codenames-case', (lib) => {
      touch(lib, 'ssis-001.mp4', 8)
    })
    try {
      caseSensitiveDir(t.lib, 'SSIS-001.mp4')
      expect(skipped(t.svc.codeNamePlan({ root: 'r1', rel: '' }))).toEqual({ exists: 1 })
    } finally {
      vi.restoreAllMocks()
      await t.close()
    }
    const dir = tmpDir('case-rename-')
    const from = path.join(dir, 'ssis-001.mp4')
    fs.writeFileSync(from, 'a')
    const renames = vi.spyOn(fs, 'renameSync')
    // 이름 목록에 두 이름이 다 있음
    caseSensitiveDir(dir, 'SSIS-001.mp4')
    expect(() => renameNoReplace(from, path.join(dir, 'SSIS-001.mp4'))).toThrow('SSIS-001.mp4 이름의 파일이 이미 있습니다')
    vi.restoreAllMocks()
    // 목록으로는 모르지만 파일 번호가 다름
    const realStat = fs.statSync
    vi.spyOn(fs, 'statSync').mockImplementation(((p: fs.PathLike, o?: never) => {
      const st = realStat(p, o) as unknown as fs.BigIntStats
      return path.basename(String(p)) === 'SSIS-001.mp4' ? { ...st, ino: st.ino + 1n } : st
    }) as typeof fs.statSync)
    const renames2 = vi.spyOn(fs, 'renameSync')
    expect(() => renameNoReplace(from, path.join(dir, 'SSIS-001.mp4'))).toThrow('이미 있습니다')
    expect(renames).not.toHaveBeenCalled()
    expect(renames2).not.toHaveBeenCalled()
    vi.restoreAllMocks()
    // 보통 폴더(같은 파일)는 그대로 바꾼다
    renameNoReplace(from, path.join(dir, 'SSIS-001.mp4'))
    expect(fs.readdirSync(dir)).toEqual(['SSIS-001.mp4'])
  })

  it('되돌리기는 바꾼 그 파일일 때만: 옮겨짐이 다시 풀려도 그 이름에 온 다른 파일의 이름은 바꾸지 않는다', async () => {
    const t = await setup('codenames-undo-mark', (lib) => {
      touch(lib, 'A/site800.com@SSIS-001.mp4', 8)
    })
    try {
      const target = { root: 'r1', rel: '' }
      const plan = t.svc.codeNamePlan(target)
      const r = await t.svc.codeNames({ target, token: plan.token, torrentOk: false })
      const entry = t.svc.renames().find((e) => e.batch === r.batch)!
      expect(entry).toMatchObject({ size: 8, mtime: MTIME.getTime() })
      // 탐색기로 다른 곳에 옮기고 (옮겨짐) 같은 이름에 다른 파일이 들어온다 (옮겨짐이 풀린다)
      fs.renameSync(path.join(t.lib, R('A/SSIS-001.mp4')), path.join(t.lib, 'away.mp4'))
      await t.svc.scan()
      expect(t.svc.renames().find((e) => e.id === entry.id)).toMatchObject({ moved: true })
      touch(t.lib, 'A/SSIS-001.mp4', 30)
      await t.svc.scan()
      expect(t.svc.renames().find((e) => e.id === entry.id)?.moved).toBeFalsy()
      expect(() => t.svc.undoRename(entry.id)).toThrow('그 자리의 파일이 바뀌어 되돌리지 않습니다')
      expect(await t.svc.undoCodeNames(r.batch)).toMatchObject({ undone: 0, failed: [{ name: 'SSIS-001.mp4' }] })
      expect(ls(path.join(t.lib, 'A'))).toEqual(['SSIS-001.mp4'])
    } finally {
      await t.close()
    }
  })

  it('바꾸기 바로 전에 목록의 품번이 계획과 같은지 본다 (그새 품번이 바뀐 파일은 그대로)', async () => {
    const t = await setup('codenames-code-change', (lib) => {
      touch(lib, 'site800.com@ABP-721.mp4', 8)
      touch(lib, 'site800.com@SSIS-001.mp4', 8)
    })
    try {
      const target = { root: 'r1', rel: '' }
      const plan = t.svc.codeNamePlan(target)
      const second = t.at('site800.com@SSIS-001.mp4')
      const store = (t.svc as unknown as { store: { patchFile(root: string, id: string, patch: object): void } }).store
      const r = await t.svc.codeNames({ target, token: plan.token, torrentOk: false }, (p) => {
        if (p.done === 1) store.patchFile('r1', second.id, { code: 'IPX-997', how: 'assigned' })
      })
      expect(r.renamed).toBe(1)
      expect(r.failed).toEqual([{ name: 'site800.com@SSIS-001.mp4', reason: '미리 본 뒤 이 파일의 품번이 바뀌었습니다 (다시 눌러 확인해 주세요)' }])
      expect(ls(t.lib)).toEqual(['ABP-721.mp4', 'site800.com@SSIS-001.mp4'])
    } finally {
      await t.close()
    }
  })

  it('더 건너뛰는 것: 위 폴더의 품번, 데이터 밖이라도 다른 품번 모양, 가운데 ㅁ, 새 열쇠의 낡은 정한 품번, 받는 중 파일, 알아보지 못한 자막, 짝이 없는 A·B', async () => {
    const t = await setup(
      'codenames-skip2',
      (lib) => {
        touch(lib, 'SSIS-001/259LUXU-1234 bonus.mp4', 8) // 위 폴더 이름의 품번
        touch(lib, 'C2/SSIS-001 FC2-PPV-1234567.mp4', 8) // 데이터 밖이라도 다른 품번 모양
        touch(lib, 'M/site800.com@ABP-721ㅁ_cut_ㅁㅁ.mp4', 8) // 가운데 ㅁ
        touch(lib, 'S/site800.com@IPX-997.mp4', 8) // 새 열쇠에 낡은 정한 품번
        touch(lib, 'P/site800.com@SSIS-002.mp4', 8) // 같은 이름으로 받는 중
        touch(lib, 'P/SSIS-002.mp4.!qb', 3)
        touch(lib, 'Q/site800.com@ABP-721.mp4', 8) // 짝으로 알아보지 못한 자막
        touch(lib, 'Q/site800.com@ABP-721_ko.srt', 2)
        touch(lib, 'X/SSIS-001A.mp4', 8) // 짝이 다 있음 → 바꿈
        touch(lib, 'X/SSIS-001B.mp4', 9)
        touch(lib, 'Y/SSIS-002A.mp4', 8) // 홀로 있음
        touch(lib, 'Z/ABP-721A.mp4', 8) // 옆의 같은 품번 영상이 A·B가 아님
        touch(lib, 'Z/ABP-721 x.mp4', 9)
      },
      { state: { assigned: { [`r1|${R('s/ipx-997.mp4')}`]: { code: 'IPX-997', name: 'IPX-997.mp4', size: 99 } } } },
    )
    try {
      expect(t.at('SSIS-001/259LUXU-1234 bonus.mp4')).toMatchObject({ code: 'SSIS-001', how: 'folder' })
      const plan = t.svc.codeNamePlan({ root: null, rel: '' })
      expect(skipped(plan)).toEqual({ folder: 1, ambiguous: 1, mark: 1, stale: 1, partial: 1, looseSub: 1, letter: 2 })
      expect(plan.examples).toEqual([
        { from: 'SSIS-001A.mp4', to: 'SSIS-001 cd1.mp4' },
        { from: 'SSIS-001B.mp4', to: 'SSIS-001 cd2.mp4' },
        { from: 'ABP-721 x.mp4', to: 'ABP-721.mp4' },
      ])
      // 전체 목록: 모든 영상의 새 이름 또는 까닭
      expect(plan.rows).toHaveLength(11)
      expect(plan.rows.find((r) => r.from === 'SSIS-002A.mp4')).toEqual({ place: 'r1 › Y', from: 'SSIS-002A.mp4', to: null, reason: 'letter' })
      expect(plan.rows.find((r) => r.from === 'SSIS-001B.mp4')).toEqual({ place: 'r1 › X', from: 'SSIS-001B.mp4', to: 'SSIS-001 cd2.mp4', reason: null })
    } finally {
      await t.close()
    }
  })

  it('중복 아님·길이 확인 표시가 새 이름을 따라가고 되돌리면 돌아온다. 이름을 바꾸기 전에 기록을 먼저 적는다', async () => {
    const a = fileId('r1', R('A/site800.com@SSIS-001.mp4'))
    const b = fileId('r1', R('B/SSIS-001 hd.mp4'))
    const notDup = dupSignature([
      { name: 'site800.com@SSIS-001.mp4', size: 8 },
      { name: 'SSIS-001 hd.mp4', size: 12 },
    ])
    const lengthOk = JSON.stringify([
      'SSIS-001',
      120,
      [
        [a, 8, MTIME.getTime(), 100],
        [b, 12, MTIME.getTime(), 100],
      ].sort((x, y) => String(x[0]).localeCompare(String(y[0]))),
    ])
    const t = await setup(
      'codenames-sigs',
      (lib) => {
        touch(lib, 'A/site800.com@SSIS-001.mp4', 8)
        touch(lib, 'B/SSIS-001 hd.mp4', 12)
      },
      { state: { notDup: [notDup], lengthOk: [lengthOk] } },
    )
    const state = () => (t.svc as unknown as { store: { state: { get(): { notDup: string[]; lengthOk: string[]; renames: { pending?: boolean }[] } } } }).store.state.get()
    try {
      const target = { root: 'r1', rel: 'A' }
      const plan = t.svc.codeNamePlan(target)
      const realLink = fs.linkSync
      let pendingAtRename = false
      vi.spyOn(fs, 'linkSync').mockImplementation((from, to) => {
        pendingAtRename = state().renames.some((e) => e.pending)
        return realLink(from, to)
      })
      const r = await t.svc.codeNames({ target, token: plan.token, torrentOk: false })
      expect(r.renamed).toBe(1)
      expect(pendingAtRename).toBe(true)
      expect(state().renames.some((e) => e.pending)).toBe(false)
      const newId = fileId('r1', R('A/SSIS-001.mp4'))
      expect(state().notDup).toEqual([
        dupSignature([
          { name: 'SSIS-001.mp4', size: 8 },
          { name: 'SSIS-001 hd.mp4', size: 12 },
        ]),
      ])
      expect(state().lengthOk).toEqual([
        JSON.stringify([
          'SSIS-001',
          120,
          [
            [newId, 8, MTIME.getTime(), 100],
            [b, 12, MTIME.getTime(), 100],
          ].sort((x, y) => String(x[0]).localeCompare(String(y[0]))),
        ]),
      ])
      // 묶음 끝에 기록을 내렸다
      expect(t.saved().notDup).toEqual(state().notDup)
      await t.svc.undoCodeNames(r.batch)
      expect(state().notDup).toEqual([notDup])
      expect(state().lengthOk).toEqual([lengthOk])
    } finally {
      await t.close()
    }
  })

  it('끊긴 묶음: 켤 때 먼저 적은 기록을 실제 파일로 확정하거나 버리고, 하드 링크까지만 만든 것은 두 번째 이름만 지운다', async () => {
    const pending = (id: string, from: string, to: string, subs: [string, string][] = []) => ({
      id,
      root: 'r1',
      from: R(from),
      to: R(to),
      subs,
      at: 1,
      undone: false,
      batch: 'b1',
      pending: true,
    })
    const entries = [
      pending('e1', 'A/site800.com@SSIS-001.mp4', 'A/SSIS-001.mp4', [
        ['site800.com@SSIS-001.srt', 'SSIS-001.srt'],
        ['site800.com@SSIS-001.ko.srt', 'SSIS-001.ko.srt'],
      ]),
      pending('e2', 'B/site800.com@SSIS-002.mp4', 'B/SSIS-002.mp4'),
      pending('e3', 'C/site800.com@ABP-721.mp4', 'C/ABP-721.mp4'),
    ]
    const t = await setup(
      'codenames-recover',
      (lib) => {
        touch(lib, 'A/SSIS-001.mp4', 8) // 바뀐 뒤 끊김
        touch(lib, 'A/SSIS-001.srt', 2)
        touch(lib, 'A/site800.com@SSIS-001.ko.srt', 2) // 이 자막은 못 바꿈
        touch(lib, 'B/site800.com@SSIS-002.mp4', 8) // 바꾸기 전에 끊김
        touch(lib, 'C/site800.com@ABP-721.mp4', 8) // 하드 링크까지 만들고 끊김
        fs.linkSync(path.join(lib, R('C/site800.com@ABP-721.mp4')), path.join(lib, R('C/ABP-721.mp4')))
        // 이번 기록의 변경 전 표식 (이름만 바꾸므로 같은 파일이다).
        Object.assign(entries[0], fileMark(path.join(lib, R('A/SSIS-001.mp4'))))
        Object.assign(entries[1], fileMark(path.join(lib, R('B/site800.com@SSIS-002.mp4'))))
        Object.assign(entries[2], fileMark(path.join(lib, R('C/site800.com@ABP-721.mp4'))))
      },
      {
        state: {
          assigned: { [`r1|${R('a/site800.com@ssis-001.mp4')}`]: { code: 'SSIS-001', name: 'site800.com@SSIS-001.mp4', size: 8 } },
          renames: entries,
        },
      },
    )
    try {
      const renames = t.svc.renames()
      expect(renames.map((e) => e.id)).toEqual(['e1'])
      expect(renames[0]).toMatchObject({ subs: [['site800.com@SSIS-001.srt', 'SSIS-001.srt']], size: 8 })
      expect(renames[0].pending).toBeUndefined()
      expect(Object.keys((t.svc as unknown as { store: { state: { get(): { assigned: object } } } }).store.state.get().assigned)).toEqual([`r1|${R('a/ssis-001.mp4')}`])
      expect(ls(path.join(t.lib, 'B'))).toEqual(['site800.com@SSIS-002.mp4'])
      expect(ls(path.join(t.lib, 'C'))).toEqual(['site800.com@ABP-721.mp4'])
      expect(t.svc.takeNotices().join('\n')).toContain('지난번 품번 이름으로 바꾸기가 도중에 끊겼습니다: 1개는 바뀐 것으로 확정, 2개는 바뀌지 않아 기록을 버림')
      // 다시 켜도 그대로
      await t.close()
      const again = await reopen(t)
      expect(again.svc.renames().map((e) => e.id)).toEqual(['e1'])
      await again.close()
    } finally {
      await t.close()
    }
  })
})
