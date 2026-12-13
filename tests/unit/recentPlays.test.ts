// 최근 재생 목록: 출처별 횟수와 날짜 모름을 잃지 않고, 읽을 때 기록 파일을 고치지 않는다.
import fs from 'node:fs'
import path from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { VIDEO_FILES } from '../../src/main/dataFiles'
import { recentPlays, type PlayLogEntry } from '../../src/main/videos/plays'
import { EMPTY_POT } from '../../src/main/videos/potplayer'
import { makeService } from './videoFixture'
import { cleanTmp, tmpDir } from './tmp'

afterAll(cleanTmp)

const play = (at: number, key: string, name = `${key}.mp4`): PlayLogEntry => ({ kind: 'play', at, key, code: key.startsWith('file:') ? null : key, name, size: 8, root: 'r1' })
const count = (rows: ReturnType<typeof recentPlays>) => rows.reduce((n, r) => n + r.count, 0)

describe('최근 재생', () => {
  it('두 출처를 시각순으로 섞고 같은 작품의 여러 재생·그때 파일 이름을 남긴다', () => {
    const app = [play(3000, 'A', 'A-분할2.mp4'), play(1000, 'A', 'A-분할1.mp4')]
    const pot = [{ ...play(2000, 'B'), src: 'potplayer' as const }]
    const rows = recentPlays(app, { A: { at: 3000, count: 2 } }, pot, { B: { at: 2000, count: 1 } })
    expect(rows.map((r) => [r.at, r.source, r.name])).toEqual([
      [3000, 'app', 'A-분할2.mp4'],
      [2000, 'potplayer', 'B.mp4'],
      [1000, 'app', 'A-분할1.mp4'],
    ])
    expect(count(rows)).toBe(3)
    expect(app.map((e) => e.at)).toEqual([3000, 1000])
    expect(pot).toHaveLength(1)
  })

  it('날짜 모르는 PotPlayer 첫 기록과 앱의 기록 이전 횟수는 출처별로 끝에 둔다', () => {
    const rows = recentPlays([play(1000, 'A')], { A: { at: 1000, count: 4 } }, [], { A: { at: 0, count: 2 }, B: { at: 0, count: 1 } })
    expect(rows.map((r) => [r.key, r.at, r.source, r.count])).toEqual([
      ['A', 1000, 'app', 1],
      ['A', null, 'app', 3],
      ['A', null, 'potplayer', 2],
      ['B', null, 'potplayer', 1],
    ])
    expect(rows[1]).toMatchObject({ name: null, root: null })
    expect(count(rows)).toBe(7)
  })

  it('로그가 없거나 마지막 줄이 누락됐으면 요약의 마지막 시각 한 번만 되살린다', () => {
    const rows = recentPlays([play(1000, 'A')], { A: { at: 2000, count: 4 }, B: { at: 3000, count: 2 } }, [], {})
    expect(rows.map((r) => [r.key, r.at, r.count])).toEqual([
      ['B', 3000, 1],
      ['A', 2000, 1],
      ['A', 1000, 1],
      ['A', null, 2],
      ['B', null, 1],
    ])
    expect(rows[0].name).toBeNull()
    expect(count(rows)).toBe(6)
  })

  it('요약의 횟수가 로그보다 작아도 로그를 잃지 않고 재생목록은 작품 목록에서 뺀다', () => {
    const rows = recentPlays([play(1000, 'A'), { kind: 'playlist', at: 4000, name: '목록', count: 10 }, play(2000, 'A')], { A: { at: 2000, count: 1 } }, [play(3000, 'B')], {})
    expect(rows.map((r) => [r.key, r.at])).toEqual([
      ['B', 3000],
      ['A', 2000],
      ['A', 1000],
    ])
    expect(count(rows)).toBe(3)
  })

  it('품번 없는 파일도 남기고, 요약 열쇠에서 이름을 읽을 때 마지막 크기 구분자만 뗀다', () => {
    const key = 'file:random|clip.mp4|8'
    const rows = recentPlays([play(1000, key, 'Random|Clipㅁ.mp4')], {}, [], { [key]: { at: 0, count: 1 } })
    expect(rows[0]).toMatchObject({ code: null, name: 'Random|Clipㅁ.mp4', root: 'r1', source: 'app' })
    expect(rows[1]).toMatchObject({ code: null, name: 'random|clip.mp4', root: null, at: null, source: 'potplayer' })
  })

  it('같은 시각의 재생을 하나로 줄이지 않고 출처 순서를 유지한다', () => {
    const rows = recentPlays([play(1000, 'A')], {}, [play(1000, 'A')], {})
    expect(rows.map((r) => r.source)).toEqual(['app', 'potplayer'])
    expect(count(rows)).toBe(2)
    expect(recentPlays([], {}, [], {})).toEqual([])
  })

  it('서비스가 두 기록을 읽어 보내고 원래 기록 파일은 그대로 둔다', async () => {
    const dir = tmpDir('recent-plays-')
    const data = path.join(dir, 'data', 'videos')
    fs.mkdirSync(data, { recursive: true })
    const records = {
      [VIDEO_FILES.plays]: JSON.stringify(play(1000, 'A')) + '\n',
      [VIDEO_FILES.played]: JSON.stringify({ A: { at: 1000, count: 2 } }),
      [VIDEO_FILES.potplayer]: JSON.stringify({
        ...EMPTY_POT,
        since: 1,
        played: { B: { at: 2000, count: 1 }, C: { at: 0, count: 1 } },
        log: [{ ...play(2000, 'B'), src: 'potplayer' }],
      }),
    }
    for (const [name, text] of Object.entries(records)) fs.writeFileSync(path.join(data, name), text)
    const svc = makeService(dir, { catalog: { isReady: false, busy: false, dbFile: '' } })
    try {
      const rows = svc.recentPlays()
      expect(rows.map((r) => [r.key, r.source, r.at])).toEqual([
        ['B', 'potplayer', 2000],
        ['A', 'app', 1000],
        ['A', 'app', null],
        ['C', 'potplayer', null],
      ])
      expect(count(rows)).toBe(4)
    } finally {
      await svc.close()
    }
    for (const [name, text] of Object.entries(records)) expect(fs.readFileSync(path.join(data, name), 'utf8')).toBe(text)
  })
})
