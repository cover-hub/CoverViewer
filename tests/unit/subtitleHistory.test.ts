import fs from 'node:fs'
import path from 'node:path'
import { afterAll, afterEach, expect, it, vi } from 'vitest'
import type { SubtitleSendResult, VideoFile } from '@shared/videoTypes'
import { SubtitleHistory } from '../../src/main/videos/subtitleHistory'
import { VideoStore } from '../../src/main/videos/store'
import { fileId } from '../../src/main/videos/scan'
import { subtitleHistoryRows } from '../../src/renderer/src/subtitleHistoryView'
import { tmpDir, cleanTmp } from './tmp'

afterEach(() => vi.restoreAllMocks())
afterAll(cleanTmp)
const result: SubtitleSendResult = { sent: 1, status: 'queued', skipped: { hasSubs: 0, dvd: 0, offline: 0, missing: 0, unsupported: 0, overLimit: 0 } }
function setup() {
  const base = tmpDir('subtitle-history-')
  const lib = path.join(base, 'lib')
  fs.mkdirSync(lib)
  const abs = path.join(lib, 'ABC-001.mp4')
  fs.writeFileSync(abs, '가짜 영상')
  const st = fs.statSync(abs, { bigint: true })
  const file: VideoFile = {
    id: fileId('root', 'ABC-001.mp4'),
    root: 'root',
    rel: 'ABC-001.mp4',
    name: 'ABC-001.mp4',
    dir: '',
    size: Number(st.size),
    mtime: Math.round(Number(st.mtimeNs) / 1e6),
    identity: { dev: st.dev.toString(), ino: st.ino.toString(), birthtimeNs: st.birthtimeNs.toString(), mtimeNs: st.mtimeNs.toString() },
    kind: 'catalog',
    code: 'ABC-001',
    how: 'name',
    part: null,
    subs: 0,
    dvd: false,
    review: null,
  }
  const store = new VideoStore(path.join(base, 'data'))
  store.state.update((s) => ({ ...s, roots: [{ id: 'root', path: lib, volume: null, label: '시험 폴더', rules: {}, addedAt: 0, lastScan: 0, error: null }] }))
  store.current.set('root', lib)
  store.index.set({ root: [file] })
  store.flush()
  const record = path.join(base, 'history.json')
  const history = new SubtitleHistory(record, store)
  const captured = history.capture([file.id])
  history.record([abs], captured, result)
  return { base, lib, abs, file, store, history, record }
}

it('전달 내역을 재시작 뒤 읽고, 이름이 긴 다른 영상의 자막은 제외하며 자막 발견 시각을 기억한다', () => {
  const t = setup()
  const history = new SubtitleHistory(t.record, t.store)
  fs.writeFileSync(path.join(t.lib, 'ABC-001.FHD.mp4'), '다른 가짜 영상')
  fs.writeFileSync(path.join(t.lib, 'ABC-001.FHD.srt'), '다른 파일의 자막')
  expect(history.list()[0].status).toBe('waiting')
  fs.writeFileSync(path.join(t.lib, 'ABC-001.ko.srt'), '시험 자막')
  const found = history.list()[0]
  expect(found.status).toBe('found')
  expect(found.foundAt).toBeGreaterThan(0)
  history.records.flush()
  expect(new SubtitleHistory(t.record, t.store).list()[0].foundAt).toBe(found.foundAt)
})

it('드라이브 빠짐과 실제 파일 교체를 확인 필요 상태로 구별하고 영상 파일은 바꾸지 않는다', () => {
  const t = setup()
  t.store.current.set('root', null)
  expect(t.history.list()[0].status).toBe('offline')
  t.store.current.set('root', t.lib)
  fs.writeFileSync(t.abs, '교체한 다른 가짜 영상')
  fs.writeFileSync(path.join(t.lib, 'ABC-001.srt'), '다른 자막')
  expect(t.history.list()[0].status).toBe('unknown')
  expect(fs.readFileSync(t.abs, 'utf8')).toBe('교체한 다른 가짜 영상')
})

it('같은 드라이브의 이름 변경은 실제 파일 표시가 같을 때만 따라가서 자막을 확인한다', () => {
  const t = setup()
  const name = 'ABC-001 ㅁ.mp4'
  fs.renameSync(t.abs, path.join(t.lib, name))
  t.store.index.set({ root: [{ ...t.file, id: fileId('root', name), name, rel: name }] })
  t.store.flush()
  fs.writeFileSync(path.join(t.lib, 'ABC-001 ㅁ.srt'), '시험 자막')
  const row = t.history.list()[0]
  expect(row.status).toBe('found')
  expect(row.place).toContain(name)
  t.history.records.flush()
})

it('일부만 접수된 묶음은 파일별 성공을 꾸미지 않고 묶음 요청·접수 수를 보존한다', () => {
  const t = setup()
  const other = path.join(t.lib, 'other.wmv')
  const captured = t.history.capture([t.file.id])
  t.history.record([t.abs, other], captured, { ...result, sent: 1 })
  expect(t.history.list()[0]).toMatchObject({ requested: 2, accepted: 1, status: 'waiting' })
  const before = t.history.records.get().length
  t.history.record([t.abs], captured, { ...result, sent: 0, status: 'none' })
  expect(t.history.records.get()).toHaveLength(before)
})

it('내역 저장 실패는 이미 전달한 파일을 다시 보내라고 하지 않고 재시도할 기록을 유지한다', () => {
  const t = setup()
  const original = fs.renameSync
  vi.spyOn(fs, 'renameSync').mockImplementation((from, to) => {
    if (to === t.record) throw new Error('시험 내역 저장 실패')
    return original(from, to)
  })
  expect(() => t.history.record([t.abs], t.history.capture([t.file.id]), result)).toThrow('다시 보내지 않아도')
  vi.restoreAllMocks()
  t.history.records.flush()
  expect(JSON.parse(fs.readFileSync(t.record, 'utf8'))).toHaveLength(2)
  const rows = t.history.list()
  expect(subtitleHistoryRows(rows, 'waiting', '시험 폴더')).toHaveLength(2)
  expect(subtitleHistoryRows(rows, 'found', '')).toHaveLength(0)
})
