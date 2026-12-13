// 가짜 덤프 시험의 공용 도구: 실제 덤프와 같은 pg_dump COPY 형식의 글을 만들고, gzip으로 써서 가져온다
// (catalog.test.ts·importer.test.ts). 파일은 tests/.tmp에만 만든다.
import fs from 'node:fs'
import path from 'node:path'
import zlib from 'node:zlib'
import { importDump, type ImportProgress, type ImportSummary } from '../../src/main/catalog/importer'
import { tmpDir } from './tmp'

export const N = '\\N'
export const row = (...v: (string | number | null)[]) => v.map((x) => (x === null ? N : String(x))).join('\t')

export function copy(table: string, cols: string[], rows: string[]): string {
  return `--\n-- Data for Name: ${table}\n--\n\nCOPY public.${table} (${cols.join(', ')}) FROM stdin;\n${rows.join('\n')}\n\\.\n\n`
}

// prettier-ignore
export const VIDEO_COLS = [
  'content_id', 'dvd_id', 'title_en', 'title_ja', 'comment_en', 'comment_ja', 'runtime_mins', 'release_date', 'sample_url', 'maker_id',
  'label_id', 'series_id', 'jacket_full_url', 'jacket_thumb_url', 'gallery_full_first', 'gallery_full_last', 'gallery_thumb_first',
  'gallery_thumb_last', 'site_id', 'service_code',
]

export function video(cid: string, dvd: string | null, ja: string, date: string, site: number, service: string, extra: Partial<Record<string, string | number | null>> = {}) {
  const base: Record<string, string | number | null> = {
    content_id: cid,
    dvd_id: dvd,
    title_en: null,
    title_ja: ja,
    comment_en: null,
    comment_ja: null,
    runtime_mins: 120,
    release_date: date,
    sample_url: null,
    maker_id: 3152,
    label_id: 3474,
    series_id: null,
    jacket_full_url: `${service === 'digital' ? 'digital/video' : 'mono/movie/adult'}/${cid}/${cid}pl`,
    jacket_thumb_url: `${service === 'digital' ? 'digital/video' : 'mono/movie/adult'}/${cid}/${cid}ps`,
    gallery_full_first: null,
    gallery_full_last: null,
    gallery_thumb_first: null,
    gallery_thumb_last: null,
    site_id: site,
    service_code: service,
    ...extra,
  }
  return row(...VIDEO_COLS.map((c) => base[c]))
}

/** dir에 덤프 글을 gzip으로 쓴다 */
export function writeDump(dir: string, dump: string, name = 'r18dotdev_dump_2026-10-06.sql.gz'): string {
  const src = path.join(dir, name)
  fs.writeFileSync(src, zlib.gzipSync(dump))
  return src
}

/**
 * 새 임시 폴더(prefix)에 덤프를 gzip으로 쓰고 가져온다. 여는 방법은 시험마다 달라서 경로만 돌려준다.
 * 기본: 파일 이름에 날짜가 있는 덤프, dumpDate 2026-10-06, 만들 파일 catalog.db.
 */
export async function importFixture(
  dump: string,
  opts: { prefix: string; name?: string; target?: string; dumpDate?: string | null; onProgress?: (p: ImportProgress) => void },
): Promise<{ dir: string; src: string; target: string; summary: ImportSummary }> {
  const { prefix, name, target: targetName = 'catalog.db', dumpDate = '2026-10-06', onProgress } = opts
  const dir = tmpDir(prefix)
  const src = writeDump(dir, dump, name)
  const target = path.join(dir, targetName)
  const summary = await importDump(src, target, { dumpDate, onProgress })
  return { dir, src, target, summary }
}
