import fs from 'node:fs'
import path from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { fileKey, matchFile } from '../../src/main/videos/scan'
import { groupDuplicates } from '../../src/renderer/src/dups'
import { reopen, setup, touch } from './moveFixture'
import { cleanTmp } from './tmp'
import { fakeTrash } from './videoFixture'

afterAll(cleanTmp)

describe('직접 지정한 분할 영상 보호', () => {
  it('직접 지정 → 다시 훑기 → 재시작 → 옮기기 뒤에도 부 번호를 보존하고 main 정리를 거절한다', async () => {
    let t = await setup('assigned-parts', (a, b) => {
      touch(a, 'SSIS-001 cd1.mp4')
      touch(a, 'SSIS-001 cd2.mp4')
      fs.mkdirSync(b)
    })
    try {
      t.svc.assign(
        t.files().map((f) => f.id),
        'SSIS-001',
        false,
      )
      await t.svc.scan()
      expect(
        t
          .files()
          .map((f) => f.part)
          .sort(),
      ).toEqual([1, 2])
      await t.close()
      t = await reopen(t)
      expect(
        t
          .files()
          .map((f) => f.part)
          .sort(),
      ).toEqual([1, 2])
      const one = t.at('SSIS-001 cd1.mp4')
      await t.svc.move({ ids: [one.id], root: 'r2', dir: '', cross: [], torrentOk: false })
      await t.svc.scan()
      expect(t.at('SSIS-001 cd1.mp4', 'r2').part).toBe(1)
      expect(groupDuplicates(t.files())).toEqual([])
      const files = t.files()
      const bin = fakeTrash(t.dir)
      await expect(
        t.svc.dedupe({ files: files.map((f) => f.id), keep: files[0].id, place: files[0].id, name: 'keep', rating: 0, adoptSubs: false }, bin.trashItem),
      ).rejects.toThrow('분할 번호')
      expect(bin.sent).toEqual([])
    } finally {
      await t.close()
    }
  })

  it('예전 직접 지정 기록은 지정 품번과 같은 이름 표시에서만 부 번호를 읽는다', () => {
    const name = 'SSIS-001 cd2.mp4'
    const f = { rel: name, dir: '', name, rule: null, dvd: false }
    const opts = (code: string) => ({ assigned: { [fileKey('r', name)]: code } })
    expect(matchFile(f, 'r', null, opts('SSIS-001'), new Map()).part).toBe(2)
    expect(matchFile(f, 'r', null, opts('SSIS-002'), new Map()).part).toBeNull()
  })

  it('품번을 다른 작품으로 바로잡아도 이미 확인한 부 번호를 보존한다', async () => {
    const t = await setup('assigned-correct-code', (a) => {
      touch(a, 'SSIS-001 cd1.mp4')
      touch(a, 'SSIS-001 cd2.mp4')
    })
    try {
      t.svc.assign(
        t.files().map((f) => f.id),
        'SSIS-002',
        false,
      )
      await t.svc.scan()
      expect(
        t
          .files()
          .map((f) => f.part)
          .sort(),
      ).toEqual([1, 2])
      expect(groupDuplicates(t.files())).toEqual([])
    } finally {
      await t.close()
    }
  })

  it('부 표시 없는 같은 크기 파일을 거쳐도 서로 다른 부를 한 중복 묶음으로 잇지 않는다', async () => {
    const t = await setup('part-bridge', (a) => {
      touch(a, 'SSIS-001 cd1.mp4')
      touch(a, 'SSIS-001 cd2.mp4')
      touch(a, 'SSIS-001.mp4')
    })
    try {
      const groups = groupDuplicates(t.files())
      expect(groups.every((g) => new Set(g.map((f) => f.part).filter((p) => p !== null)).size <= 1)).toBe(true)
      expect(fs.existsSync(path.join(t.lib, 'SSIS-001 cd2.mp4'))).toBe(true)
    } finally {
      await t.close()
    }
  })
})
