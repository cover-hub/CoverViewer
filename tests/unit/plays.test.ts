// 재생 로그(plays.jsonl): 덧붙이기, 깨진 마지막 줄, 줄이기, 통계 모으기 (played.json의 기록 이전 횟수, 재생목록은 따로 센다)
import fs from 'node:fs'
import path from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import type { PlayEntry, VideoFile } from '@shared/videoTypes'
import { JsonStore } from '../../src/main/jsonStore'
import { addPlay, addPlaylist, parsePlayLog, PlayLog, playHistory, playStats, type PlayLogEntry } from '../../src/main/videos/plays'
import { cleanTmp, tmpDir } from './tmp'

afterAll(cleanTmp)

const video = (over: Partial<VideoFile> = {}): VideoFile => ({
  id: 'v1',
  root: 'r1',
  rel: 'site800.com@SSIS-001.mp4',
  name: 'site800.com@SSIS-001.mp4',
  dir: '',
  size: 8,
  mtime: 0,
  kind: 'catalog',
  code: 'SSIS-001',
  how: 'name',
  part: null,
  subs: 0,
  dvd: false,
  review: null,
  ...over,
})

const play = (at: number, key: string, name = key): PlayLogEntry => ({ kind: 'play', at, key, code: key.startsWith('file:') ? null : key, name, size: 8, root: 'r1' })

const lines = (file: string) => fs.readFileSync(file, 'utf8').split('\n')

describe('재생 로그', () => {
  it('재생할 때마다 played.json과 로그에 한 줄씩 남고, 다시 열어도 그대로 읽는다', () => {
    const dir = tmpDir('plays-')
    const logFile = path.join(dir, 'plays.jsonl')
    const played = new JsonStore<Record<string, PlayEntry>>(path.join(dir, 'played.json'), {})
    const log = new PlayLog(logFile)
    addPlay(played, log, video(), 1000)
    addPlay(played, log, video(), 2000)
    addPlay(played, log, video({ id: 'v2', kind: 'none', code: null, name: 'Random Clip.mp4', size: 9 }), 3000)
    addPlaylist(log, '배우 · 미카미 유아', 12, 4000)
    played.flush()

    expect(played.get()).toEqual({ 'SSIS-001': { at: 2000, count: 2 }, 'file:random clip.mp4|9': { at: 3000, count: 1 } })
    expect(lines(logFile)).toHaveLength(5) // 4줄 + 끝 줄바꿈
    const again = new PlayLog(logFile).entries()
    expect(again).toEqual([
      { kind: 'play', at: 1000, key: 'SSIS-001', code: 'SSIS-001', name: 'site800.com@SSIS-001.mp4', size: 8, root: 'r1' },
      { kind: 'play', at: 2000, key: 'SSIS-001', code: 'SSIS-001', name: 'site800.com@SSIS-001.mp4', size: 8, root: 'r1' },
      { kind: 'play', at: 3000, key: 'file:random clip.mp4|9', code: null, name: 'Random Clip.mp4', size: 9, root: 'r1' },
      { kind: 'playlist', at: 4000, name: '배우 · 미카미 유아', count: 12 },
    ])
  })

  it('쓰다가 꺼져 반쯤 남은 마지막 줄·깨진 줄은 건너뛰고, 다음 줄은 새 줄에 쓴다', () => {
    const dir = tmpDir('plays-broken-')
    const logFile = path.join(dir, 'plays.jsonl')
    const text = [
      String.fromCharCode(0xfeff) + JSON.stringify(play(1, 'A')),
      'garbage',
      '[1,2]',
      '{"at":"x","key":"B"}',
      '{"kind":"other","at":2,"key":"C"}',
      '',
      JSON.stringify(play(3, 'B')),
      '{"kind":"play","at":4,"ke',
    ].join('\n')
    fs.writeFileSync(logFile, text)
    expect(parsePlayLog(text).openLine).toBe(true)

    const log = new PlayLog(logFile)
    expect(log.entries().map((e) => e.at)).toEqual([1, 3])
    log.add(play(5, 'A'))
    // 반쯤 남은 줄 뒤에 줄바꿈을 넣고 새 줄을 쓴다 (깨진 줄에 붙지 않게)
    expect(lines(logFile).slice(-3)).toEqual(['{"kind":"play","at":4,"ke', JSON.stringify(play(5, 'A')), ''])
    expect(new PlayLog(logFile).entries().map((e) => e.at)).toEqual([1, 3, 5])
  })

  it('너무 길어지면 오래된 것부터 지운다. 횟수는 played.json에 남아 합계는 줄지 않는다', () => {
    const dir = tmpDir('plays-cap-')
    const logFile = path.join(dir, 'plays.jsonl')
    const log = new PlayLog(logFile, { max: 5, keep: 3 })
    for (let i = 1; i <= 6; i++) log.add(play(i, 'A'))
    expect(new PlayLog(logFile).entries().map((e) => e.at)).toEqual([4, 5, 6])
    expect(fs.existsSync(logFile + '.tmp')).toBe(false)
    log.add(play(7, 'A'))
    expect(new PlayLog(logFile).entries().map((e) => e.at)).toEqual([4, 5, 6, 7])

    const s = playStats(log.entries(), { A: { at: 7, count: 7 } }, 10)
    expect(s).toMatchObject({ total: 7, logged: 4, beforeLog: 3, since: 4 })
  })

  it('파일이 없으면 빈 로그로 시작한다', () => {
    const dir = tmpDir('plays-none-')
    const log = new PlayLog(path.join(dir, 'videos', 'plays.jsonl'))
    expect(log.entries()).toEqual([])
    log.add(play(1, 'A'))
    expect(new PlayLog(path.join(dir, 'videos', 'plays.jsonl')).entries()).toHaveLength(1)
  })
})

describe('재생 통계', () => {
  // 2026-10-11은 일요일, 그 주 월요일은 10-05
  const t = (m: number, d: number, h: number) => new Date(2026, m - 1, d, h).getTime()
  const now = new Date(2026, 9, 11, 21, 30).getTime()
  const clip = 'file:clip.mp4|8'
  const log: PlayLogEntry[] = [
    play(t(9, 1, 10), 'SSIS-001'), // 화
    play(t(9, 20, 12), 'ABP-721'), // 일
    { kind: 'playlist', at: t(10, 9, 22), name: '폴더 · 새 폴더', count: 30 },
    play(t(10, 10, 20), 'SSIS-001'), // 토
    play(t(10, 10, 23), clip, 'Clip.mp4'), // 토
    play(t(10, 11, 1), clip, 'Clip.mp4'), // 일
    play(t(10, 11, 20), 'SSIS-001'), // 일
  ]
  // 로그를 남기기 전부터 있던 played.json: SSIS-001은 2번, IPX-100은 3번이 날짜 없는 재생이다
  const played: Record<string, PlayEntry> = {
    'SSIS-001': { at: t(10, 11, 20), count: 5 },
    'ABP-721': { at: t(9, 20, 12), count: 1 },
    [clip]: { at: t(10, 11, 1), count: 2 },
    'IPX-100': { at: t(5, 1, 9), count: 3 },
  }

  it('합계는 played.json 기준이고 로그보다 많은 만큼은 기록 이전으로 센다', () => {
    const s = playStats(log, played, now, { top: 10, recent: 20, weeks: 4 })
    expect(s).toMatchObject({ total: 11, logged: 6, beforeLog: 5, since: t(9, 1, 10), last7: 4, last30: 5 })
    expect(s.top.map((i) => [i.key, i.count])).toEqual([
      ['SSIS-001', 5],
      ['IPX-100', 3],
      [clip, 2],
      ['ABP-721', 1],
    ])
    // 로그가 없는 열쇠는 열쇠에서 이름을, 품번 없는 파일은 로그의 원래 이름을 쓴다
    expect(s.top[1]).toEqual({ key: 'IPX-100', code: 'IPX-100', name: 'IPX-100', count: 3, at: t(5, 1, 9) })
    expect(s.top[2]).toMatchObject({ code: null, name: 'Clip.mp4' })
  })

  it('요일·시간대·주별은 로그에 날짜가 남은 재생만 센다', () => {
    const s = playStats(log, played, now, { top: 10, recent: 20, weeks: 4 })
    expect(s.weekdays).toEqual([3, 0, 1, 0, 0, 0, 2])
    expect(s.hours[20]).toBe(2)
    expect(s.hours.reduce((a, n) => a + n, 0)).toBe(6)
    expect(s.weeks.map((w) => [new Date(w.start).getDate(), w.count])).toEqual([
      [14, 1],
      [21, 0],
      [28, 0],
      [5, 4],
    ])
    expect(s.recent.map((r) => [r.key, r.at])).toEqual([
      ['SSIS-001', t(10, 11, 20)],
      [clip, t(10, 11, 1)],
      [clip, t(10, 10, 23)],
      ['SSIS-001', t(10, 10, 20)],
      ['ABP-721', t(9, 20, 12)],
      ['SSIS-001', t(9, 1, 10)],
    ])
  })

  it('이어서 재생은 작품 재생으로 세지 않고 따로 센다', () => {
    const s = playStats(log, played, now)
    expect(s.playlists).toEqual({ count: 1, items: 30, last30: 1, recent: [{ at: t(10, 9, 22), name: '폴더 · 새 폴더', count: 30 }] })
    expect(s.total).toBe(11)
    expect(s.top.some((i) => i.name.includes('폴더'))).toBe(false)
    expect(s.weekdays[5]).toBe(0) // 금요일의 재생목록은 요일에도 들어가지 않는다
    expect(s.recent).toHaveLength(6)
  })

  it('played.json만 있을 때 (로그를 남기기 전 기록)', () => {
    const s = playStats([], { 'SSIS-001': { at: 1, count: 2 } }, now)
    expect(s).toMatchObject({ total: 2, logged: 0, beforeLog: 2, since: null, last7: 0, recent: [] })
    expect(s.weeks).toHaveLength(26)
    expect(s.weeks.every((w) => w.count === 0)).toBe(true)
  })

  it('한 작품의 재생 날짜: 기록 이전 재생이 있으면 처음 재생은 모른다', () => {
    expect(playHistory(log, played, 'SSIS-001')).toEqual({ count: 5, beforeLog: 2, times: [t(10, 11, 20), t(10, 10, 20), t(9, 1, 10)], first: null })
    expect(playHistory(log, played, clip)).toEqual({ count: 2, beforeLog: 0, times: [t(10, 11, 1), t(10, 10, 23)], first: t(10, 10, 23) })
    expect(playHistory(log, played, 'NOPE-001')).toEqual({ count: 0, beforeLog: 0, times: [], first: null })
  })
})
