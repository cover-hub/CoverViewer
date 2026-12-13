// 덤프 가져오기의 경계: 취소하면 만들던 파일을 지우고, 작품이 없는 파일은 알리고, 줄이 읽기 덩어리(1MB) 경계에 걸쳐도 그대로 읽는다.
import fs from 'node:fs'
import path from 'node:path'
import { DatabaseSync, type StatementSync } from 'node:sqlite'
import { afterAll, describe, expect, it } from 'vitest'
import { ImportCanceled, importDump } from '../../src/main/catalog/importer'
import { tableHandler, type ImportCtx, type Stmts } from '../../src/main/catalog/importTables'
import { copy, importFixture, row, video, VIDEO_COLS, writeDump } from './importFixture'
import { cleanTmp, tmpDir } from './tmp'

const SMALL =
  copy('derived_actress', ['id', 'name_romaji', 'image_url', 'name_kanji', 'name_kana'], [row(1, 'Ai', null, 'あい', 'あい')]) +
  copy('derived_video', VIDEO_COLS, [video('ssis00001', 'SSIS-001', '一本目', '2021-02-19', 2, 'digital'), video('ssis00002', 'SSIS-002', '二本目', '2021-02-20', 2, 'digital')]) +
  copy('derived_video_actress', ['content_id', 'actress_id', 'ordinality', 'release_date'], [row('ssis00001', 1, 1, null)])

afterAll(() => cleanTmp())

describe('덤프 가져오기의 경계', () => {
  it('시작 전에 취소하면 ImportCanceled, 만들던 파일과 임시 파일을 지운다', async () => {
    const dir = tmpDir('cancel-')
    const src = writeDump(dir, SMALL)
    const target = path.join(dir, 'catalog.db')
    const ctrl = new AbortController()
    ctrl.abort()
    const err = await importDump(src, target, { dumpDate: null, signal: ctrl.signal }).catch((e: unknown) => e)
    expect(err).toBeInstanceOf(ImportCanceled)
    expect((err as Error).message).toBe('취소했습니다')
    expect(fs.existsSync(target)).toBe(false)
    expect(fs.existsSync(`${target}.staging`)).toBe(false)
  })

  it('정리 단계에서 취소해도 만들던 파일과 임시 파일을 지운다', async () => {
    const dir = tmpDir('cancel2-')
    const src = writeDump(dir, SMALL)
    const target = path.join(dir, 'catalog.db')
    const ctrl = new AbortController()
    const phases: string[] = []
    const err = await importDump(src, target, {
      dumpDate: null,
      signal: ctrl.signal,
      onProgress: (p) => {
        phases.push(p.phase)
        if (p.phase === 'index') ctrl.abort()
      },
    }).catch((e: unknown) => e)
    expect(err).toBeInstanceOf(ImportCanceled)
    expect(phases.filter((p) => p === 'index')).toHaveLength(1)
    expect(fs.existsSync(target)).toBe(false)
    expect(fs.existsSync(`${target}.staging`)).toBe(false)
  })

  it('FANZA 작품이 하나도 없으면 덤프 파일이 맞는지 확인하라고 알리고 파일을 남기지 않는다', async () => {
    const dir = tmpDir('empty-')
    // 일반 영화(사이트 1)만 있는 덤프
    const src = writeDump(dir, copy('derived_video', VIDEO_COLS, [video('abc123', 'ABC-123', '一般映画', '2020-01-01', 1, 'mono')]))
    const target = path.join(dir, 'catalog.db')
    const err = await importDump(src, target, { dumpDate: null }).catch((e: unknown) => e)
    expect(err).not.toBeInstanceOf(ImportCanceled)
    expect((err as Error).message).toBe('덤프에서 작품을 찾지 못했습니다. r18.dev 덤프 파일이 맞는지 확인하세요.')
    expect(fs.existsSync(target)).toBe(false)
    expect(fs.existsSync(`${target}.staging`)).toBe(false)
  })

  it('줄이 읽기 덩어리 경계에 걸쳐도(여러 덩어리에 걸친 긴 줄, 한글·일본어 글자가 잘리는 자리) 그대로 읽는다', async () => {
    const count = 12_000
    const title = (i: number) => `長いタイトル${i}番目の作品 同窓会で再会した人妻と温泉旅行に行く話 その${i}`
    const cid = (i: number) => `abc${String(i + 1).padStart(5, '0')}`
    const videos = Array.from({ length: count }, (_, i) => video(cid(i), `ABC-${i + 1}`, title(i), '2024-01-01', 2, 'digital'))
    // 덩어리(1MB)보다 긴 줄: 세 덩어리에 걸친다
    const long = `한글 설명 ${'가나다라'.repeat(250_000)} 끝`
    videos[5000] = video(cid(5000), 'ABC-5001', title(5000), '2024-01-01', 2, 'digital', { comment_en: long })
    const dump =
      copy('derived_video', VIDEO_COLS, videos) + copy('derived_video_actress', ['content_id', 'actress_id', 'ordinality', 'release_date'], [row('abc12000', 7, 1, null)])
    expect(Buffer.byteLength(dump)).toBeGreaterThan(4 << 20)
    const { target, summary } = await importFixture(dump, { prefix: 'chunks-' })
    expect(summary.works).toBe(count)
    const db = new DatabaseSync(target, { readOnly: true })
    try {
      const rows = db.prepare('SELECT cid, title_ja FROM work ORDER BY cid').all() as { cid: string; title_ja: string }[]
      expect(rows).toHaveLength(count)
      const bad = rows.filter((r, i) => r.cid !== cid(i) || r.title_ja !== title(i))
      expect(bad).toEqual([])
      expect(db.prepare('SELECT comment FROM work WHERE cid = ?').get(cid(5000))).toEqual({ comment: long })
      // 마지막 표의 마지막 줄까지
      expect(db.prepare('SELECT w.cid FROM work_actress wa JOIN work w ON w.id = wa.work_id').all()).toEqual([{ cid: cid(11_999) }])
    } finally {
      db.close()
    }
  }, 30_000)

  it('표 처리기: 넣지 않는 표는 null, 같은 이름의 장르는 가장 작은 번호 하나로 묶고 빈 영어 이름을 채운다', () => {
    const runs: unknown[][] = []
    const stmt = { run: (...a: unknown[]) => void runs.push(a) } as unknown as StatementSync
    const names = ['actress', 'actor', 'director', 'maker', 'label', 'series', 'genre', 'workCode', 'rawVideo', 'wa', 'wm', 'wd', 'wg', 'trailer', 'mt']
    const ctx: ImportCtx = {
      st: Object.fromEntries(names.map((k) => [k, stmt])) as unknown as Stmts,
      codeToWork: new Map(),
      cidToWork: new Map(),
      genreGroup: new Map(),
      stamp: () => {},
      rawGenres: [],
    }
    expect(tableHandler(ctx, 'derived_video_genre_unknown', ['id'])).toBeNull()
    const h = tableHandler(ctx, 'derived_category', ['id', 'name_en', 'name_ja'])!
    h.row(['8508', 'Big Tits', '巨乳'])
    h.row(['2001', '\\N', '巨乳'])
    h.row(['6533', 'Hi-Def', 'ハイビジョン'])
    expect(runs).toEqual([])
    h.end!()
    expect(runs).toEqual([
      [2001, '巨乳', 'Big Tits'],
      [6533, 'ハイビジョン', 'Hi-Def'],
    ])
    expect([...ctx.genreGroup]).toEqual([
      [2001, 2001],
      [6533, 6533],
      [8508, 2001],
    ])
  })
})
