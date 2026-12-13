import fs from 'node:fs'
import path from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { dailyBackup, listBackups } from '../../src/main/backup'
import { cleanTmp, tmpDir } from './tmp'

describe('기록 백업', () => {
  afterAll(() => cleanTmp())

  it('하루 한 번, 손으로 쌓은 기록만 복사하고 개수 제한 없이 남긴다', () => {
    const data = tmpDir('backup-')
    fs.writeFileSync(path.join(data, 'library.json'), '{"SSIS-001":{}}')
    fs.mkdirSync(path.join(data, 'videos'))
    fs.writeFileSync(path.join(data, 'videos', 'videos.json'), '{"roots":[]}')
    fs.writeFileSync(path.join(data, 'videos', 'played.json'), '{"SSIS-001":{"at":1,"count":2}}')
    fs.writeFileSync(path.join(data, 'videos', 'plays.jsonl'), '{"kind":"play","at":1,"key":"SSIS-001"}\n')
    fs.mkdirSync(path.join(data, 'translate'))
    fs.writeFileSync(path.join(data, 'translate', 'manual-titles.json'), '{"SSIS-001":{"ko":"직접 고침","h":1,"at":2}}') // 직접 고친 번역 제목은 넣는다
    fs.writeFileSync(path.join(data, 'translate', 'titles.db'), 'x') // 번역 DB는 다시 만들 수 있으므로 넣지 않는다
    fs.writeFileSync(path.join(data, 'videos', 'index.json'), '{}') // 다시 훑으면 생기므로 넣지 않는다
    fs.writeFileSync(path.join(data, 'cover-found.json'), '{}') // 캐시는 넣지 않는다

    const day = (d: number) => new Date(2026, 9, d, 12)
    const dir = dailyBackup(data, day(1))!
    expect(fs.readFileSync(path.join(dir, 'library.json'), 'utf8')).toBe('{"SSIS-001":{}}')
    expect(fs.existsSync(path.join(dir, 'videos', 'videos.json'))).toBe(true)
    expect(fs.existsSync(path.join(dir, 'videos', 'played.json'))).toBe(true)
    expect(fs.existsSync(path.join(dir, 'videos', 'plays.jsonl'))).toBe(true)
    expect(fs.existsSync(path.join(dir, 'translate', 'manual-titles.json'))).toBe(true)
    expect(fs.existsSync(path.join(dir, 'translate', 'titles.db'))).toBe(false)
    expect(fs.existsSync(path.join(dir, 'videos', 'index.json'))).toBe(false)
    expect(fs.existsSync(path.join(dir, 'cover-found.json'))).toBe(false)
    // 같은 날 다시 켜면 그대로
    expect(dailyBackup(data, day(1))).toBeNull()

    for (let d = 2; d <= 10; d++) dailyBackup(data, day(d))
    const list = listBackups(data)
    expect(list.filter((b) => b.kind === 'daily').map((b) => b.day)).toEqual([
      '2026-10-10',
      '2026-10-09',
      '2026-10-08',
      '2026-10-07',
      '2026-10-06',
      '2026-10-05',
      '2026-10-04',
      '2026-10-03',
      '2026-10-02',
      '2026-10-01',
    ])
    expect(list[0]).toMatchObject({ files: 5 })
    expect(fs.readdirSync(path.join(data, 'backup')).some((d) => d.endsWith('.tmp'))).toBe(false)
  })

  it('백업할 기록이 없으면 만들지 않는다', () => {
    const data = tmpDir('backup-empty-')
    expect(dailyBackup(data)).toBeNull()
    expect(fs.existsSync(path.join(data, 'backup'))).toBe(false)
  })
})
