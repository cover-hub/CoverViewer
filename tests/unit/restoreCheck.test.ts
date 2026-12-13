import fs from 'node:fs'
import path from 'node:path'
import { afterAll, expect, it } from 'vitest'
import { DATA } from '../../src/main/dataFiles'
import { checkRestore } from '../../src/main/restoreCheck'
import { tmpDir, cleanTmp } from './tmp'

afterAll(cleanTmp)
function setup(files: Record<string, string>) {
  const data = tmpDir('restore-check-')
  const from = '2026-11-10'
  for (const [file, content] of Object.entries(files)) {
    const target = path.join(data, DATA.backupDir, from, file)
    fs.mkdirSync(path.dirname(target), { recursive: true })
    fs.writeFileSync(target, content)
  }
  return { data, from }
}
it('사본에서 검사하고 현재 기록·기존 예약·백업 원문을 그대로 보존하며 사본은 정리한다', async () => {
  const t = setup({ [DATA.library]: '{"ABC-001":{"note":"백업 메모"}}', [DATA.savedSearches]: '[]' })
  fs.writeFileSync(path.join(t.data, DATA.library), '{"현재":"메모"}')
  fs.writeFileSync(path.join(t.data, DATA.restoreRequest), '{"이미":"예약됨"}')
  const before = fs.readFileSync(path.join(t.data, DATA.library), 'utf8')
  const result = await checkRestore(t.data, t.from, [DATA.library, DATA.savedSearches], () => null)
  expect(result.ok).toBe(true)
  expect(result.files.every((f) => f.ok && f.bytes > 0)).toBe(true)
  expect(fs.readFileSync(path.join(t.data, DATA.library), 'utf8')).toBe(before)
  expect(fs.readFileSync(path.join(t.data, DATA.restoreRequest), 'utf8')).toBe('{"이미":"예약됨"}')
  expect(fs.readdirSync(path.join(t.data, DATA.backupDir))).toEqual([t.from, path.basename(DATA.restoreRequest)])
})
it('깨진 JSON·다른 기록 모양·누락을 파일마다 알리고 정상 파일의 결과도 남긴다', async () => {
  const t = setup({ [DATA.library]: '{', [DATA.savedSearches]: '{}', [DATA.security]: '{"salt":"a","hash":"b"}', [DATA.history]: '[]' })
  const result = await checkRestore(t.data, t.from, [DATA.library, DATA.savedSearches, DATA.security, DATA.history, DATA.terms], () => null)
  expect(result.ok).toBe(false)
  expect(result.files.map((f) => f.ok)).toEqual([false, false, false, true, false])
  expect(result.files.filter((f) => !f.ok).every((f) => !!f.error)).toBe(true)
  expect(fs.readdirSync(path.join(t.data, DATA.backupDir))).toEqual([t.from])
})
it('현재 작업으로 인한 복원 제한과 백업의 끊긴 파일 작업을 구분한다', async () => {
  const t = setup({ [DATA.videos]: JSON.stringify({ roots: [], pendingMove: { phase: 'delete' } }), [DATA.library]: '{}' })
  const blocked = await checkRestore(t.data, t.from, [DATA.library], () => '옮기는 중입니다')
  expect(blocked.blocked).toBe('옮기는 중입니다')
  expect(blocked.files[0].ok).toBe(true)
  expect(blocked.ok).toBe(false)
  const unsafe = await checkRestore(t.data, t.from, [DATA.videos], () => null)
  expect(unsafe.files[0].error).toContain('미완료 파일 작업')
})
it('재생 로그를 줄별로 점검하고 잘못된 줄 번호를 알린다', async () => {
  const t = setup({ [DATA.plays]: '\uFEFF{"kind":"playlist","at":1}\n\n{"kind":"file","at":2}\n' })
  expect((await checkRestore(t.data, t.from, [DATA.plays], () => null)).ok).toBe(true)
  fs.appendFileSync(path.join(t.data, DATA.backupDir, t.from, DATA.plays), '{잘못된 줄}\n')
  const bad = await checkRestore(t.data, t.from, [DATA.plays], () => null)
  expect(bad.files[0].error).toContain('4줄')
  expect(fs.readdirSync(path.join(t.data, DATA.backupDir))).toEqual([t.from])
})
it('백업 밖 출처·허용하지 않은 파일·연결 경로를 거절한다', async () => {
  const t = setup({ [DATA.library]: '{}' })
  await expect(checkRestore(t.data, '../outside', [DATA.library], () => null)).rejects.toThrow()
  await expect(checkRestore(t.data, t.from, ['../outside.json'], () => null)).rejects.toThrow()
  const linked = path.join(t.data, DATA.backupDir, '2026-11-11')
  fs.symlinkSync(path.join(t.data, DATA.backupDir, t.from), linked, 'junction')
  await expect(checkRestore(t.data, '2026-11-11', [DATA.library], () => null)).rejects.toThrow('연결된')
  fs.unlinkSync(linked)
})
