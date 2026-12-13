// 재생 기록은 같은 이름의 다른 사본으로 잇지 않고 실제 파일 표시까지 다시 본다.
import fs from 'node:fs'
import path from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { makeService, touch } from './videoFixture'
import { cleanTmp, tmpDir } from './tmp'

afterAll(cleanTmp)

describe('최근 재생 파일 연결', () => {
  it('품번 없는 파일과 같은 품번의 낮은 화질 사본도 기록한 파일로만 연다. 재실행 뒤에도 유지한다', async () => {
    const dir = tmpDir('play-target-')
    const lib = path.join(dir, 'lib')
    for (const name of ['a/SSIS-001.mp4', 'b/SSIS-001.mp4', 'a/random clip.mp4', 'b/random clip.mp4']) touch(lib, name)
    const make = () => makeService(dir, { catalog: { isReady: false, busy: false, dbFile: '' } })
    let svc = make()
    try {
      await svc.addRoot(lib)
      await svc.scan()
      const files = svc.listing().files.filter((f) => f.dir === 'a')
      expect(files).toHaveLength(2)
      for (const f of files) svc.recordPlay(f.id)
      const rows = svc.recentPlays()
      expect(rows).toHaveLength(2)
      for (const r of rows) {
        expect(r.fileId).toBe(files.find((f) => f.name === r.name)!.id)
        expect(svc.recentFile(r).path).toBe(path.join(lib, 'a', r.name!))
        expect(() => svc.recentFile({ ...r, name: 'different.mp4' })).toThrow('연결을 확인')
        expect(() => svc.recentFile({ ...r, source: 'unknown' })).toThrow('연결을 확인')
      }
      await svc.close()
      svc = make()
      await svc.checkDrives(false)
      for (const r of svc.recentPlays()) expect(svc.recentFile(r).file.id).toBe(r.fileId)
      expect(svc.playStats().total).toBe(2)
    } finally {
      await svc.close()
    }
  })

  it('디스크에서 바뀌거나 없어진 파일·연결이 끊긴 폴더를 거절한다', async () => {
    const dir = tmpDir('play-target-change-')
    const lib = path.join(dir, 'lib')
    touch(lib, 'random.mp4')
    const svc = makeService(dir, { catalog: { isReady: false, busy: false, dbFile: '' } })
    try {
      const root = await svc.addRoot(lib)
      await svc.scan()
      const f = svc.listing().files[0]
      svc.recordPlay(f.id)
      const row = svc.recentPlays()[0]
      expect(row.fileId).toBe(f.id)
      // 같은 경로·크기·수정 시각이어도 파일을 교체했으면 파일 번호/생성 시각이 다르다.
      const abs = path.join(lib, f.name)
      const before = fs.statSync(abs)
      fs.renameSync(abs, path.join(lib, 'old.backup'))
      touch(lib, f.name)
      fs.utimesSync(abs, before.atime, before.mtime)
      expect(() => svc.recentFile(row)).toThrow('연결을 확인')
      await svc.scan()
      expect(() => svc.recentFile(row)).toThrow('연결을 확인')
      fs.unlinkSync(abs)
      expect(() => svc.recentFile(row)).toThrow('연결을 확인')
      svc.removeRoot(root.id)
      expect(svc.recentPlays()[0].fileId).toBeUndefined()
    } finally {
      await svc.close()
    }
  })

  it('옛 로그·요약·모양이 깨진 요청에는 이름으로 사본을 추정하지 않는다', async () => {
    const dir = tmpDir('play-target-legacy-')
    const lib = path.join(dir, 'lib')
    touch(lib, 'SSIS-001.mp4')
    const svc = makeService(dir, { catalog: { isReady: false, busy: false, dbFile: '' } })
    try {
      await svc.addRoot(lib)
      await svc.scan()
      for (const r of [null, {}, [], { key: 'SSIS-001', at: 1, name: 'SSIS-001.mp4', source: 'app' }]) expect(() => svc.recentFile(r)).toThrow('연결을 확인')
    } finally {
      await svc.close()
    }
  })
})
