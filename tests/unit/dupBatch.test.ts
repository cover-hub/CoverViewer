// 중복 정리의 선택과 "바로 정리할 수 있는 것 한꺼번에" (dupPlan.ts의 dupChoice·dupBatch·runBatch·확인 글·요청).
// 영상을 휴지통으로 보내기 전에 소유자가 읽는 글이라 글자까지 그대로 확인한다. 글은 가짜 목록으로 보고,
// 차례로 보내다 첫 실패에서 멈추는지는 tests/.tmp의 가짜 영상과 가짜 휴지통으로 진짜 정리 길(VideoService.dedupe)에 보내 본다.
import fs from 'node:fs'
import path from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import type { DedupeRequest, VideoFile } from '@shared/videoTypes'
import {
  BATCH_CHOICE_CHANGED,
  BATCH_LENGTH_GAP,
  batchBarText,
  batchConfirmText,
  batchDoneText,
  dedupeRequest,
  dupBatch,
  dupChoice,
  makePlan,
  runBatch,
  sameChoice,
  type DupChoice,
} from '../../src/renderer/src/dupPlan'
import { findDupGroups, type DupGroup } from '../../src/renderer/src/dups'
import { cleanTmp, tmpDir } from './tmp'
import { fakeTrash, makeCatalog, makeService, touch } from './videoFixture'
import { file, root, rootMap } from './viewFixture'

afterAll(cleanTmp)

const GB = 1024 ** 3
const hd = { width: 1920, height: 1080, duration: 7200 }
const none = () => false

const roots = rootMap(
  root('e1', { label: 'My Book (E:)', current: 'E:\\Videos', volume: 1111 }),
  root('f', { label: 'Backup (F:)', current: 'F:\\', volume: 2222 }),
  root('o1', { label: 'Off1', current: null, volume: null, online: false }),
)
const online = (f: VideoFile) => f.root !== 'o1'

const group = (files: VideoFile[], p: Partial<DupGroup> = {}): DupGroup => ({
  key: 'SSIS-001|0',
  code: 'SSIS-001',
  part: null,
  files,
  signature: 'sig',
  editions: false,
  sameSize: false,
  ...p,
})

describe('묶음의 선택 (카드와 한꺼번에 정리가 같은 값)', () => {
  const big = file('SSIS-001.mp4', { root: 'e1', dir: 'x', size: 3 * GB, ...hd })
  const small = file('SSIS-001 (1).mp4', { root: 'e1', dir: 'y', size: GB, width: 1280, height: 720, subs: 1 })

  it('고른 것이 없으면 기본값: 해상도가 높은 것을 남기고 그 자리에, 평점은 묶음에서 가장 높은 것', () => {
    expect(dupChoice(group([small, big]), {}, none)).toEqual({ keep: big.id, place: big.id, name: 'place', rating: 0, adopt: false })
  })

  it('고른 것은 그대로, 판이 다른 묶음은 고르기 전까지 남길 파일이 없다', () => {
    expect(dupChoice(group([small, big]), { keep: small.id, place: big.id, name: 'keep', rating: 2 }, none)).toMatchObject({
      keep: small.id,
      place: big.id,
      name: 'keep',
      rating: 2,
    })
    expect(dupChoice(group([small, big], { editions: true }), {}, none).keep).toBeNull()
    expect(dupChoice(group([small, big], { editions: true }), { keep: small.id }, none).keep).toBe(small.id)
  })

  it('고른 파일이 묶음에 없으면(평점을 바꿔 파일 번호가 바뀜) 고르지 않은 것으로 본다', () => {
    expect(dupChoice(group([small, big]), { keep: 'gone', place: 'gone2' }, none)).toMatchObject({ keep: big.id, place: big.id })
  })

  it('정리 요청: 묶음 파일 전부와 계획의 남길 파일·자리, 품번 없는 영상이면 nocode', () => {
    const g = group([small, big])
    const c = dupChoice(g, {}, none)
    const plan = makePlan(g, c, roots)!
    expect(dedupeRequest(g, c, plan)).toEqual({ files: [small.id, big.id], keep: big.id, place: big.id, name: 'place', rating: 0, adoptSubs: false })
    expect(dedupeRequest(group([small, big], { nocode: 'same', code: '' }), c, plan)).toMatchObject({ nocode: true })
  })
})

describe('바로 정리할 수 있는 것 한꺼번에', () => {
  const g = (code: string, files: VideoFile[], p: Partial<DupGroup> = {}) => group(files, { key: `${code}|0`, code, signature: `sig:${code}`, ...p })
  const pair = (code: string, p: Partial<VideoFile> = {}, q: Partial<VideoFile> = {}) => [
    file(`${code}.mp4`, { root: 'e1', dir: 'x', size: 2 * GB, ...hd, ...p }),
    file(`${code} (1).mp4`, { root: 'e1', dir: 'y', size: GB, ...hd, ...q }),
  ]

  it('판이 같고 연결된 묶음만, 받은 순서대로. 판 다름·미리 고르지 않는 것·연결 안 됨·DVD는 아예 넣지 않는다', () => {
    const ok1 = g('AAA-001', pair('AAA-001'))
    const ok2 = g('BBB-002', pair('BBB-002'))
    const editions = g('CCC-003', pair('CCC-003'), { editions: true })
    const similar = g('', pair('clip'), { nocode: 'similar', noDefault: true, signature: 'sig:clip' })
    const offline = g('DDD-004', pair('DDD-004', { root: 'o1' }))
    const dvd = g('EEE-005', [...pair('EEE-005'), file('DVD1', { root: 'e1', dvd: true })])
    const b = dupBatch([ok2, editions, similar, offline, dvd, ok1], new Map(), none, roots, online)
    expect(b.items.map((i) => i.g.code)).toEqual(['BBB-002', 'AAA-001'])
    expect(b).toMatchObject({ unknownRes: 0, torrent: 0, series: 0 })
  })

  it('해상도를 모르는 파일·연번 이름·토렌트 폴더 파일이 든 묶음은 빼고 센다', () => {
    const unknown = g('AAA-001', pair('AAA-001', {}, { width: null, height: null }))
    const series = g('', pair('ep'), { nocode: 'same', series: true, signature: 'sig:ep' })
    const torrent = g('BBB-002', pair('BBB-002', {}, { torrent: true }))
    const ok = g('CCC-003', pair('CCC-003'))
    const b = dupBatch([unknown, series, torrent, ok], new Map(), none, roots, online)
    expect(b.items.map((i) => i.g.code)).toEqual(['CCC-003'])
    expect(b).toMatchObject({ unknownRes: 1, torrent: 1, series: 1 })
    expect(batchBarText(b)).toBe(
      '판이 같고 연결된 묶음 1개를 카드에 보이는 계획대로 차례로 정리합니다 (휴지통으로만, 첫 실패에서 멈춤). 빼는 것: 해상도·길이를 읽는 중 1개 · qBittorrent 저장 폴더 파일이 든 것 1개 · 연번 이름 1개',
    )
    expect(batchBarText({ ...b, unknownRes: 0, torrent: 0, series: 0 })).toBe(
      '판이 같고 연결된 묶음 1개를 카드에 보이는 계획대로 차례로 정리합니다 (휴지통으로만, 첫 실패에서 멈춤)',
    )
    expect(batchBarText({ ...b, items: [], torrent: 0, series: 0 })).toBe('지금 한꺼번에 정리할 묶음이 없습니다 (빼는 것: 해상도·길이를 읽는 중 1개)')
  })

  it(`길이가 ${BATCH_LENGTH_GAP}초 넘게 다르거나 길이를 모르는 묶음은 빼고 센다 (1080p 잘린 파일을 남기고 720p 온전한 파일을 버리지 않게)`, () => {
    expect(BATCH_LENGTH_GAP).toBe(2)
    // 1080p 20분(잘림)과 720p 120분(온전): 기본값은 해상도 먼저라 잘린 쪽이 되므로 미리 고르지 않고, 고른 뒤에도 한꺼번에 하지 않는다
    const cut = g('AAA-001', pair('AAA-001', { duration: 20 * 60 }, { width: 1280, height: 720, duration: 120 * 60 }))
    expect(dupChoice(cut, {}, none).keep).toBeNull()
    expect(dupBatch([cut], new Map([['sig:AAA-001', { keep: cut.files[1].id }]]), none, roots, online).items).toEqual([])
    const edge = g('BBB-002', pair('BBB-002', { duration: 7200 }, { duration: 7202 }))
    const over = g('CCC-003', pair('CCC-003', { duration: 7200 }, { duration: 7202.5 }))
    const noLen = g('DDD-004', pair('DDD-004', {}, { duration: null }))
    const b = dupBatch([cut, edge, over, noLen], new Map(), none, roots, online)
    expect(b.items.map((i) => i.g.code)).toEqual(['BBB-002'])
    // 크게 다른 cut은 "바로 정리할 수 있는 것"이 아니라서 세지도 않는다 (판 다름과 같다)
    expect(b).toMatchObject({ lengthDiff: 1, unknownRes: 1 })
    expect(batchBarText(b)).toContain('길이가 2초 넘게 다른 것 1개')
  })

  it('요약 확인의 묶음 줄에 다른 폴더로 옮김·이름 바뀜·자막 데려옴을 적는다', () => {
    const keep = file('AAA-001.mp4', { root: 'e1', dir: 'x', size: 2 * GB, ...hd })
    const place = file('site800.com@AAA-001.mp4', { root: 'e1', dir: 'y', size: GB, ...hd, subs: 1 })
    const b = dupBatch([g('AAA-001', [keep, place])], new Map([['sig:AAA-001', { keep: keep.id, place: place.id, adopt: true }]]), none, roots, online)
    expect(b.items[0].plan).toMatchObject({ moves: true, adopts: true, copies: false })
    expect(batchConfirmText(b).split('\n').pop()).toBe('AAA-001: 남길 파일 site800.com@AAA-001.mp4 (다른 폴더로 옮김·이름 바뀜·자막 데려옴) · 휴지통으로 영상 1개')
  })

  it('카드에서 고른 것(묶음 signature마다)을 그대로 쓴다', () => {
    const files = pair('AAA-001')
    const b = dupBatch([g('AAA-001', files)], new Map([['sig:AAA-001', { keep: files[1].id, name: 'keep' as const }]]), none, roots, online)
    expect(b.items[0].plan.keep).toBe(files[1])
    expect(b.items[0].choice).toMatchObject({ keep: files[1].id, name: 'keep' })
    expect(dedupeRequest(b.items[0].g, b.items[0].choice, b.items[0].plan)).toMatchObject({ keep: files[1].id, name: 'keep' })
  })

  it('요약 확인 글: 묶음 수·휴지통으로 갈 영상 수와 크기·다른 드라이브 복사·첫 실패에서 멈춤·뺀 것·묶음마다 한 줄', () => {
    const a = g('AAA-001', pair('AAA-001'))
    // 남길 파일(큰 것)을 다른 드라이브(F:)의 자리로 복사한다
    const crossFiles = [file('BBB-002.mp4', { root: 'e1', dir: 'x', size: 2 * GB, ...hd }), file('BBB-002.mkv', { root: 'f', dir: 'y', size: GB, ...hd })]
    const cross = g('BBB-002', crossFiles, { part: 2 })
    const nocode = g('', [file('clip.mp4', { root: 'e1', dir: 'x', size: GB, ...hd }), file('clip (1).mp4', { root: 'e1', dir: 'y', size: GB, ...hd })], {
      nocode: 'same',
      signature: 'sig:nc',
    })
    const unknown = g('CCC-003', pair('CCC-003', { width: null }))
    const picks = new Map([['sig:BBB-002', { place: crossFiles[1].id }]])
    const b = dupBatch([a, cross, nocode, unknown], picks, none, roots, online)
    expect(b.items.map((i) => i.plan.copies)).toEqual([false, true, false])
    expect(batchConfirmText(b)).toBe(
      [
        '바로 정리할 수 있는 묶음 3개를 차례로 정리할까요?',
        '',
        '· 남길 파일은 묶음마다 카드에 보이는 계획대로 두고, 나머지 영상 3개(3.00 GB)는 윈도우 휴지통으로 보냅니다 (되살릴 수 있음)',
        '· 다른 드라이브로 복사하고 끝까지 비교하는 묶음이 1개 있습니다 (몇 분 걸릴 수 있습니다)',
        '· 한 묶음이라도 실패하면 거기서 멈춥니다 (이미 정리한 묶음은 정리 기록에서 볼 수 있습니다)',
        '',
        '빼고 합니다 (하나씩 정리하세요): 해상도·길이를 읽는 중 1개',
        '',
        'AAA-001: 남길 파일 AAA-001.mp4 · 휴지통으로 영상 1개',
        'BBB-002 2부: 남길 파일 BBB-002.mp4 (다른 드라이브로 복사) · 휴지통으로 영상 1개',
        '품번 없는 영상: 남길 파일 clip.mp4 · 휴지통으로 영상 1개',
      ].join('\n'),
    )
  })

  it('요약 확인 글은 10개까지 늘어놓고 나머지는 "외 n개"', () => {
    const many = Array.from({ length: 12 }, (_, i) => g(`AAA-${100 + i}`, pair(`AAA-${100 + i}`)))
    const text = batchConfirmText(dupBatch(many, new Map(), none, roots, online))
    expect(text.split('\n').filter((l) => l.startsWith('AAA-'))).toHaveLength(10)
    expect(text.endsWith('… 외 2개')).toBe(true)
  })

  it('마친 알림: 끝까지 / 실패한 묶음에서 멈춤 / 사용자가 멈춤', () => {
    const r = (trashed: number, warnings: string[] = []) => ({ trashed, warnings })
    const stop = g('BBB-002', pair('BBB-002'), { part: 1 })
    expect(batchDoneText([r(2), r(1)], 2, null)).toBe('묶음 2개를 정리했습니다 · 휴지통 3개')
    expect(batchDoneText([r(1, ['자막 하나를 옮기지 못했습니다']), r(1)], 2, null)).toBe('묶음 2개를 정리했습니다 · 휴지통 2개 · 알릴 것 1개: 자막 하나를 옮기지 못했습니다')
    expect(batchDoneText([r(1)], 5, { g: stop, error: '파일을 옮기는 중입니다. 끝난 뒤에 하세요' })).toBe(
      '묶음 5개 중 1개를 정리했습니다 · 휴지통 1개. BBB-002 1부에서 멈췄습니다: 파일을 옮기는 중입니다. 끝난 뒤에 하세요',
    )
    expect(batchDoneText([], 5, { g: stop, error: 'x' })).toBe('묶음 5개 중 0개를 정리했습니다. BBB-002 1부에서 멈췄습니다: x')
    expect(batchDoneText([r(1)], 3, null, true)).toBe('묶음 3개 중 1개를 정리했습니다 · 휴지통 1개. 나머지는 멈췄습니다')
  })
})

describe('한꺼번에 정리: 차례로 보내고 첫 실패에서 멈춘다', () => {
  const items = (n: number) =>
    Array.from({ length: n }, (_, i) => {
      const files = [file(`A-${i}.mp4`, { root: 'e1', dir: 'x', size: 2, ...hd }), file(`A-${i} (1).mp4`, { root: 'e1', dir: 'y', size: 1, ...hd })]
      const g = group(files, { key: `A-${i}|0`, code: `A-${i}`, signature: `sig:${i}` })
      const choice = dupChoice(g, {}, none)
      return { g, choice, plan: makePlan(g, choice, roots)! }
    })
  const ok = { name: 'x', trashed: 1, moved: false, copied: false, warnings: [] }

  it('하나씩 차례로 (앞 묶음이 끝나야 다음을 보낸다), 모두 되면 결과를 순서대로', async () => {
    const sent: string[] = []
    let running = 0
    const out = await runBatch(
      items(3),
      async (req) => {
        expect(running).toBe(0)
        running++
        await new Promise((r) => setTimeout(r, 5))
        running--
        sent.push(req.keep)
        return ok
      },
      { stop: () => false },
    )
    expect(sent).toHaveLength(3)
    expect(out).toMatchObject({ results: [ok, ok, ok], failed: null, stopped: false })
  })

  it('실패한 묶음에서 멈추고 그 뒤 묶음은 보내지 않는다', async () => {
    const list = items(4)
    const sent: DedupeRequest[] = []
    const at: number[] = []
    const out = await runBatch(
      list,
      async (req) => {
        sent.push(req)
        if (sent.length === 2) throw new Error("Error invoking remote method 'videos:dedupe': Error: 파일을 옮기는 중입니다. 끝난 뒤에 하세요")
        return ok
      },
      {
        stop: () => false,
        onAt: (i) => at.push(i),
        errText: (e) => String((e as Error).message).replace(/^Error invoking remote method '[^']+': (?:\w*Error: )?/, ''),
      },
    )
    expect(sent.map((r) => r.files)).toEqual([list[0].g.files.map((f) => f.id), list[1].g.files.map((f) => f.id)])
    expect(at).toEqual([0, 1])
    expect(out.results).toHaveLength(1)
    expect(out.failed).toEqual({ g: list[1].g, error: '파일을 옮기는 중입니다. 끝난 뒤에 하세요' })
    expect(batchDoneText(out.results, list.length, out.failed, out.stopped)).toBe(
      '묶음 4개 중 1개를 정리했습니다 · 휴지통 1개. A-1에서 멈췄습니다: 파일을 옮기는 중입니다. 끝난 뒤에 하세요',
    )
  })

  it('보내기 직전 그 묶음의 선택이 처음 계획과 다르면(또는 묶음이 사라지면) 보내지 않고 멈춘다', async () => {
    const list = items(3)
    const sent: string[] = []
    const picks = new Map<string, Partial<DupChoice>>()
    const out = await runBatch(
      list,
      async (req) => {
        sent.push(req.keep)
        // 첫 묶음을 보내는 동안 두 번째 묶음의 남길 파일이 바뀌었다
        picks.set('sig:1', { keep: list[1].g.files[1].id })
        return ok
      },
      { stop: () => false, current: (item) => dupChoice(item.g, picks.get(item.g.signature) ?? {}, none) },
    )
    expect(sent).toEqual([list[0].plan.keep.id])
    expect(out.failed).toEqual({ g: list[1].g, error: BATCH_CHOICE_CHANGED })
    // 평점·이름·자막 데려오기만 바뀌어도 멈춘다
    for (const p of [{ rating: 3 }, { name: 'keep' as const }, { adopt: true }]) {
      expect(sameChoice(list[0].choice, { ...list[0].choice, ...p })).toBe(false)
    }
    expect(sameChoice(list[0].choice, { ...list[0].choice })).toBe(true)
    const gone = await runBatch(list, async () => ok, { stop: () => false, current: () => null })
    expect(gone).toMatchObject({ results: [], failed: { g: list[0].g, error: BATCH_CHOICE_CHANGED } })
  })

  it('멈추기: 지금 묶음은 끝까지 하고 다음 묶음부터 보내지 않는다', async () => {
    let stop = false
    const sent: string[] = []
    const out = await runBatch(
      items(3),
      async (req) => {
        sent.push(req.keep)
        stop = true
        return ok
      },
      { stop: () => stop },
    )
    expect(sent).toHaveLength(1)
    expect(out).toMatchObject({ failed: null, stopped: true })
    expect(out.results).toHaveLength(1)
  })

  it('진짜 정리 길(가짜 휴지통): 묶음마다 main이 다시 확인하고, 사라진 파일이 있는 묶음에서 멈추며 뒤 묶음은 그대로', async () => {
    const dir = tmpDir('dup-batch-')
    const lib = path.join(dir, 'lib')
    // 세 작품이 두 벌씩 (판이 같은 복사본: 이름의 판 표시가 같고 크기만 다르다)
    touch(lib, 'a/SSIS-001.mp4', 8)
    touch(lib, 'b/SSIS-001.mp4', 4)
    touch(lib, 'a/SSIS-002.mp4', 8)
    touch(lib, 'b/SSIS-002.mp4', 4)
    touch(lib, 'a/IPX-997.mp4', 8)
    touch(lib, 'b/IPX-997.mp4', 4)
    const svc = makeService(dir, { catalog: { isReady: true, busy: false, dbFile: makeCatalog(dir) } })
    try {
      await svc.addRoot(lib)
      await svc.scan()
      // 영상 정보(해상도)를 읽은 것으로 한다 (ffmpeg는 끔). 큰 파일이 기본으로 남는다
      const files = svc.listing().files.map((f) => ({ ...f, ...hd }))
      const owned = new Map<string, { files: VideoFile[] }>()
      for (const f of files) if (f.code) owned.set(f.code, { files: [...(owned.get(f.code)?.files ?? []), f] })
      const listRoots = new Map(svc.listing().roots.map((r) => [r.id, r]))
      const groups = findDupGroups(owned, new Set()).sort((x, y) => x.code.localeCompare(y.code))
      const batch = dupBatch(groups, new Map(), none, listRoots, () => true)
      expect(batch.items.map((i) => [i.g.code, path.basename(i.plan.keep.rel), i.plan.keep.size])).toEqual([
        ['IPX-997', 'IPX-997.mp4', 8],
        ['SSIS-001', 'SSIS-001.mp4', 8],
        ['SSIS-002', 'SSIS-002.mp4', 8],
      ])
      // 두 번째 묶음의 휴지통으로 갈 파일이 그새 사라졌다 (다른 프로그램이 지움)
      fs.rmSync(path.join(lib, 'b', 'SSIS-001.mp4'))
      const bin = fakeTrash(dir)
      const out = await runBatch(batch.items, (req) => svc.dedupe(req, bin.trashItem), { stop: () => false, current: (item) => dupChoice(item.g, {}, none) })
      expect(out.results).toHaveLength(1)
      expect(out.failed?.g.code).toBe('SSIS-001')
      // 첫 묶음을 정리한 뒤 다시 훑어 목록에서 빠졌으면 "목록에 없는 파일", 아직이면 "파일이 없습니다" (어느 쪽이든 main이 막는다)
      expect(out.failed?.error).toMatch(/파일이 없습니다|목록에 없는 파일입니다/)
      // 첫 묶음만 정리됐다: 작은 사본만 휴지통으로, 남길 파일은 제자리
      expect(bin.sent.map((p) => path.relative(lib, p))).toEqual([path.join('b', 'IPX-997.mp4')])
      expect(fs.existsSync(path.join(lib, 'a', 'IPX-997.mp4'))).toBe(true)
      // 멈춘 묶음과 그 뒤 묶음은 손대지 않았다
      expect(fs.readdirSync(path.join(lib, 'a')).sort()).toEqual(['IPX-997.mp4', 'SSIS-001.mp4', 'SSIS-002.mp4'])
      expect(fs.readdirSync(path.join(lib, 'b')).sort()).toEqual(['SSIS-002.mp4'])
      expect(svc.dedupes().map((e) => e.code)).toEqual(['IPX-997'])
    } finally {
      await svc.scan().catch(() => 0)
      await svc.close()
    }
  }, 30_000)
})
