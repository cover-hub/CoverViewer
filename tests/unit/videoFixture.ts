// 내 영상 시험의 공용 도구: 같은 스레드에서 훑는 가짜 워커, 시험용 VideoService, 가짜 휴지통, videos·dedupe 시험의 가짜 영상과 작은 작품 DB.
// touch·makeCatalog는 videos.test.ts·dedupe.test.ts용이다 (수정 시각을 두지 않고 작품 6개). 옮기기 시험의 것(moveFixture.ts)과는 다르다.
import { EventEmitter } from 'node:events'
import fs from 'node:fs'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import type { Worker } from 'node:worker_threads'
import { CatalogReader } from '../../src/main/videos/catalogReader'
import { scanRoot, type ScanOptions, type ScanRoot } from '../../src/main/videos/scan'
import { VideoService, type VideoServiceDeps } from '../../src/main/videos/service'

/** 워커 대신 같은 스레드에서 훑는 가짜 (WorkerClient와 같은 메시지 형식) */
export function inlineWorker(): Worker {
  const em = new EventEmitter() as EventEmitter & { postMessage(m: unknown): void; terminate(): Promise<number> }
  em.postMessage = (m: unknown) => {
    const { id, args } = m as { id: number; args: [ScanRoot[], ScanOptions, string | null] }
    const [roots, opts, file] = args
    setImmediate(() => {
      const reader = file ? new CatalogReader(file) : null
      try {
        em.emit('message', { id, value: roots.map((r) => scanRoot(r, reader, opts)) })
      } finally {
        reader?.close()
      }
    })
  }
  em.terminate = async () => 0
  return em as unknown as Worker
}

/**
 * 시험용 VideoService: 시험 폴더 dir 안의 data\videos·tools를 쓰고, 같은 스레드에서 훑는다 (inlineWorker).
 * ffmpeg는 끄고 (진짜 ffmpeg가 임시 파일을 잠근다) qBittorrent 폴더는 없는 것으로 둔다. 작품 DB(catalog)와 나머지는 over로 준다.
 * 드라이브 이름은 리눅스처럼 없는 것으로 둔다 (Windows에서는 폴더를 등록할 때마다 PowerShell이 떠 시험 하나가 2초쯤 걸렸다).
 */
export function makeService(dir: string, over: Partial<VideoServiceDeps> & Pick<VideoServiceDeps, 'catalog'>): VideoService {
  return new VideoService({
    dir: path.join(dir, 'data', 'videos'),
    toolsDir: path.join(dir, 'tools'),
    createWorker: inlineWorker,
    emitListing: () => {},
    emitStatus: () => {},
    emitThumb: () => {},
    ffmpeg: () => null,
    qbit: () => ({ save: null, temp: null }),
    driveLabel: async () => null,
    potplayerRereadMs: 0,
    ...over,
  })
}

/** 가짜 휴지통: 지우지 않고 trash 폴더로 옮겨 둔다 (보낸 순서대로). fail이면 휴지통보다 큰 파일·재생 중처럼 실패한다 */
export function fakeTrash(dir: string, fail?: (p: string) => boolean) {
  const bin = path.join(dir, 'trash')
  const sent: string[] = []
  const trashItem = async (p: string) => {
    if (fail?.(p)) throw Object.assign(new Error('busy'), { code: 'EBUSY' })
    fs.mkdirSync(bin, { recursive: true })
    fs.renameSync(p, path.join(bin, `${sent.length}-${path.basename(p)}`))
    sent.push(p)
  }
  return { trashItem, sent }
}

/** 가짜 영상 (size 바이트, 수정 시각은 지금) */
export function touch(root: string, rel: string, size = 8): void {
  const p = path.join(root, rel)
  fs.mkdirSync(path.dirname(p), { recursive: true })
  fs.writeFileSync(p, Buffer.alloc(size, 1))
}

export const WORKS: Record<string, { id: number; title: string; cast: string[] }> = {
  'SSIS-001': { id: 1, title: '作品1', cast: ['Tsukasa Aoi', '葵つかさ'] },
  'SSIS-002': { id: 2, title: '作品2', cast: [] },
  'ABP-721': { id: 3, title: '作品3', cast: [] },
  'IPX-997': { id: 4, title: '作品4', cast: ['Yume Nishimiya', '西宮ゆめ'] },
  'MIUM-001': { id: 5, title: '作品5', cast: [] },
  'IPX-100': { id: 6, title: '作品6', cast: [] },
}

/** 작품 데이터와 같은 표 구조의 작은 DB */
export function makeCatalog(dir: string): string {
  const file = path.join(dir, 'catalog.db')
  const db = new DatabaseSync(file)
  db.exec(`CREATE TABLE work (id INTEGER PRIMARY KEY, code TEXT, prefix TEXT, title_ja TEXT, num INTEGER, cid TEXT);
    CREATE TABLE actress (id INTEGER PRIMARY KEY, romaji TEXT, kanji TEXT);
    CREATE TABLE work_actress (work_id INTEGER, actress_id INTEGER, ord INTEGER);`)
  let a = 0
  for (const [code, w] of Object.entries(WORKS)) {
    db.prepare('INSERT INTO work VALUES (?, ?, ?, ?, ?, ?)').run(w.id, code, code.split('-')[0], w.title, Number(code.split('-')[1]), code.toLowerCase())
    if (w.cast.length) {
      a++
      db.prepare('INSERT INTO actress VALUES (?, ?, ?)').run(a, w.cast[0], w.cast[1])
      db.prepare('INSERT INTO work_actress VALUES (?, ?, 0)').run(w.id, a)
    }
  }
  db.close()
  return file
}
