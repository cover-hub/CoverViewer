// 배우 폴더 정리 제안: 배우 이름 폴더를 작품 데이터의 배우와 잇고, 배우 폴더 밖에만 있는 작품을 찾는다.
import { describe, expect, it } from 'vitest'
import type { Named, WorkSummary } from '@shared/types'
import type { VideoFile } from '@shared/videoTypes'
import { actressDestFor, actressDests, findActressFolders, outsideFiles } from '../../src/renderer/src/actressFolders'

let seq = 0
function file(root: string, dir: string, code: string | null, name = `${code ?? 'clip'}-${++seq}.mp4`): VideoFile {
  return {
    id: `f${++seq}`,
    root,
    rel: dir ? `${dir}\\${name}` : name,
    name,
    dir,
    size: 100,
    mtime: 1,
    kind: code ? 'catalog' : 'none',
    code,
    how: 'name',
    part: null,
    subs: 0,
    dvd: false,
    review: null,
  }
}

const YUA: Named = { id: 1, name: '三上悠亜', ko: '미카미 유아' }
const AOI: Named = { id: 2, name: '葵つかさ', ko: '아오이 츠카사' }
const AKI: Named = { id: 4, name: '佐々木あき', ko: '사사키 아키' }
const TOFU: Named = { id: 5, name: '豆腐ちゃん', ko: '토후짱' }
const OTHER: Named = { id: 3, name: '誰か', ko: '다레카' }

const cast: Record<string, Named[]> = {
  'SSIS-001': [YUA],
  'SSIS-002': [YUA],
  'SSIS-003': [YUA],
  'SSIS-004': [YUA],
  'ABP-001': [AOI],
  'ABP-002': [AOI, OTHER],
  'ABP-003': [AOI],
  'MIX-001': [OTHER],
  'AKI-001': [AKI],
  'AKI-002': [AKI],
  'TOFU-001': [TOFU],
}
const summaries = new Map<string, WorkSummary>(
  Object.entries(cast).map(([code, actresses]) => [code, { id: 1, code, cid: null, titleJa: null, titleEn: null, titleKo: null, date: null, actresses }]),
)

const files = [
  file('e', '배우\\미카미 유아', 'SSIS-001'),
  file('e', '배우\\미카미 유아\\새 폴더', 'SSIS-002'),
  // 배우 폴더 안에도 있고 밖에도 있는 작품은 중복 (밖에만 있는 것이 아님)
  file('e', '배우\\미카미 유아', 'SSIS-004'),
  file('e', '새 폴더', 'SSIS-004'),
  // 줄인 이름: 폴더 작품의 배우로 짐작
  file('e', '배우\\아오이', 'ABP-001'),
  file('e', '배우\\아오이', 'ABP-002'),
  file('e', '새 폴더', 'SSIS-003'),
  file('e', '새 폴더', 'ABP-003'),
  file('e', '새 폴더', 'MIX-001'),
  file('e', '새 폴더', null),
  // 다른 드라이브의 띄어쓰기 없는 배우 폴더
  file('c', '사사키아키', 'AKI-001'),
  file('e', 'D드라이브\\잡', 'AKI-002'),
  // 고친 한글 이름으로
  file('e', '배우\\두부', 'TOFU-001'),
]

describe('배우 폴더 정리 제안', () => {
  const found = findActressFolders(files, summaries, new Map([['actress:5', '두부']]))
  const byName = (name: string) => found.find((f) => f.name === name)

  it('배우 이름 폴더를 찾는다 (띄어쓰기 무시, 고친 이름, 줄인 이름은 폴더 작품으로)', () => {
    expect(found.map((f) => [f.name, f.actress.id, f.how]).sort()).toEqual([
      ['두부', 5, 'name'],
      ['미카미 유아', 1, 'name'],
      ['사사키아키', 4, 'name'],
      ['아오이', 2, 'content'],
    ])
    // 여러 배우가 섞인 폴더와 배우 폴더의 하위 폴더는 배우 폴더가 아니다
    expect(byName('새 폴더')).toBeUndefined()
  })

  it('배우 폴더 밖에만 있는 작품과 그 위치', () => {
    expect(byName('미카미 유아')).toMatchObject({ owned: 4, rel: '배우\\미카미 유아' })
    expect(byName('미카미 유아')!.outside.map((o) => o.code)).toEqual(['SSIS-003'])
    expect(byName('미카미 유아')!.outside[0].files[0].dir).toBe('새 폴더')
    expect(byName('아오이')!.outside.map((o) => o.code)).toEqual(['ABP-003'])
    expect(byName('사사키아키')!.outside.map((o) => o.code)).toEqual(['AKI-002'])
    expect(byName('두부')!.outside).toEqual([])
  })

  it('함께 나온 배우의 폴더에 있는 작품은 정리할 것에서 뺀다', () => {
    const duo = [...files, file('e', '배우\\아오이', 'DUO-001')]
    const both = new Map(summaries).set('DUO-001', { ...summaries.get('SSIS-001')!, code: 'DUO-001', actresses: [YUA, AOI] })
    const r = findActressFolders(duo, both, new Map([['actress:5', '두부']])).find((f) => f.name === '미카미 유아')!
    expect(r.outside.map((o) => o.code)).toEqual(['SSIS-003'])
    expect(r.shared.map((o) => o.code)).toEqual(['DUO-001'])
  })

  it('옮길 배우 폴더: 나온 배우의 폴더만, 이미 그 안이거나 드라이브가 빠졌으면 없다', () => {
    const all = findActressFolders(files, summaries, new Map())
    const on = () => true
    const out = files.find((f) => f.code === 'SSIS-003')!
    expect(actressDestFor(out, all, summaries, on)).toEqual({ dest: { root: 'e', dir: '배우\\미카미 유아' }, name: '미카미 유아' })
    expect(actressDests([out], all, summaries, on)).toEqual([{ dest: { root: 'e', dir: '배우\\미카미 유아' }, name: '미카미 유아' }])
    // 배우 폴더의 하위 폴더에 있는 파일은 이미 제자리다
    expect(
      actressDestFor(
        files.find((f) => f.code === 'SSIS-002')!,
        all,
        summaries,
        on,
      ),
    ).toBeNull()
    // 함께 나온 배우의 폴더에 있는 것도 그대로 둔다
    const duo = file('e', '배우\\아오이', 'DUO-001')
    const both = new Map(summaries).set('DUO-001', { ...summaries.get('SSIS-001')!, code: 'DUO-001', actresses: [YUA, AOI] })
    expect(actressDestFor(duo, all, both, on)).toBeNull()
    // 빠진 드라이브·DVD·배우 폴더가 없는 배우·품번 없는 파일
    expect(actressDestFor(out, all, summaries, () => false)).toBeNull()
    expect(actressDestFor({ ...out, dvd: true }, all, summaries, on)).toBeNull()
    expect(actressDestFor(file('e', '새 폴더', 'MIX-001'), all, summaries, on)).toBeNull()
    expect(actressDestFor(file('e', '새 폴더', null), all, summaries, on)).toBeNull()
  })

  it('배우 폴더로 옮기기: 다른 폴더에만 있는 작품의 파일만 (품번 순서, 분할 순서), 함께 나온 배우의 폴더 것은 빼고', () => {
    const split = [...files, file('e', '배우\\아오이', 'DUO-001'), file('d', '받은 것', 'SSIS-005', 'SSIS-005 cd2.mp4'), file('d', '받은 것', 'SSIS-005', 'SSIS-005 cd1.mp4')]
    split[split.length - 2].part = 2
    split[split.length - 1].part = 1
    const sums = new Map(summaries)
      .set('DUO-001', { ...summaries.get('SSIS-001')!, code: 'DUO-001', actresses: [YUA, AOI] })
      .set('SSIS-005', { ...summaries.get('SSIS-001')!, code: 'SSIS-005' })
    const yua = findActressFolders(split, sums, new Map()).find((f) => f.name === '미카미 유아')!
    expect(outsideFiles(yua).map((f) => [f.root, f.dir, f.name])).toEqual([
      ['e', '새 폴더', expect.stringMatching(/^SSIS-003-/)],
      ['d', '받은 것', 'SSIS-005 cd1.mp4'],
      ['d', '받은 것', 'SSIS-005 cd2.mp4'],
    ])
    // 배우 폴더 안에도 있는 작품(SSIS-004)·함께 나온 배우의 폴더 작품(DUO-001)은 넘기지 않는다
    expect(outsideFiles(yua).some((f) => f.code === 'SSIS-004' || f.code === 'DUO-001')).toBe(false)
    expect(outsideFiles(byName('두부')!)).toEqual([])
  })
})
