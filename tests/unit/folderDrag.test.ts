// 폴더별 보기의 고르기·끌어 옮기기 (folderDrag.ts): 끌 것, 끌 파일, 창 머리 이름, 놓을 수 없는 까닭, 끌어서 범위로 고르기.
import { describe, expect, it } from 'vitest'
import {
  boxOf,
  boxPick,
  dragFiles,
  dragPick,
  dragTitle,
  dropBlocked,
  EMPTY_PICK,
  overlaps,
  pickCount,
  pickInView,
  togglePick,
  type FolderPick,
} from '../../src/renderer/src/folderDrag'
import { file, root, rootMap } from './viewFixture'

const pickOf = (codes: string[], tiles: string[] = []): FolderPick => ({ codes: new Set(codes), tiles: new Set(tiles) })
const plain = (p: FolderPick) => ({ codes: [...p.codes], tiles: [...p.tiles] })

describe('고르기', () => {
  it('Ctrl+클릭으로 넣고 다시 누르면 뺀다 (작품·영상 따로)', () => {
    let p = togglePick(EMPTY_PICK, { code: 'SSIS-001' })
    p = togglePick(p, { tile: 'f9' })
    expect(plain(p)).toEqual({ codes: ['SSIS-001'], tiles: ['f9'] })
    expect(pickCount(p)).toBe(2)
    p = togglePick(p, { code: 'SSIS-001' })
    expect(plain(p)).toEqual({ codes: [], tiles: ['f9'] })
    // 원래 것은 바꾸지 않는다
    expect(EMPTY_PICK.codes.size).toBe(0)
  })

  it('지금 보이는 것만 남긴다 (보이는 순서대로)', () => {
    const p = pickInView(pickOf(['B-2', 'GONE-1', 'A-1'], ['t2', 'tx']), ['A-1', 'B-2'], ['t1', 't2'])
    expect(plain(p)).toEqual({ codes: ['A-1', 'B-2'], tiles: ['t2'] })
    expect(pickInView(EMPTY_PICK, ['A-1'], [])).toBe(EMPTY_PICK)
  })

  it('고른 것을 끌면 고른 것 모두, 고르지 않은 것을 끌면 그것 하나만', () => {
    const p = pickOf(['A-1', 'B-2'], ['t1'])
    expect(dragPick(p, { code: 'B-2' })).toBe(p)
    expect(dragPick(p, { tile: 't1' })).toBe(p)
    expect(plain(dragPick(p, { code: 'C-3' }))).toEqual({ codes: ['C-3'], tiles: [] })
    expect(plain(dragPick(p, { tile: 't9' }))).toEqual({ codes: [], tiles: ['t9'] })
  })
})

describe('끌 파일', () => {
  it('지금 폴더에 보이는 파일만, 폴더 경로 → 이름 순서 (분할 모두, 다른 품번·품번 없음 표시 파일은 빼고)', () => {
    const a2 = file('A-1 cd2.mp4', { code: 'A-1', dir: 'x', part: 2 })
    const a1 = file('A-1 cd1.mp4', { code: 'A-1', dir: 'x', part: 1 })
    const b = file('B-2.mp4', { code: 'B-2', dir: 'a' })
    const none = file('A-1 메모.mp4', { code: 'A-1', kind: 'none', dir: 'x' })
    const tile = file('zz.mp4', { code: null, kind: 'none', dir: 'x' })
    const files = dragFiles([a2, b, none, a1, tile], pickOf(['A-1'], [tile.id]))
    expect(files.map((f) => f.name)).toEqual(['A-1 cd1.mp4', 'A-1 cd2.mp4', 'zz.mp4'])
    // 품번 없음 표시 파일도 타일로 고르면 간다
    expect(dragFiles([none], pickOf([], [none.id]))).toEqual([none])
  })

  it('작품의 다른 폴더·드라이브 백업본은 넘겨준 목록(이 폴더)에 없으니 데려가지 않는다', () => {
    const here = file('A-1.mp4', { code: 'A-1', root: 'r1', dir: 'x' })
    expect(dragFiles([here], pickOf(['A-1']))).toEqual([here])
  })
})

describe('창 머리 이름', () => {
  it('하나면 품번·파일 이름, 여럿이면 수', () => {
    const t = file('무제.mp4', { code: null, kind: 'none' })
    expect(dragTitle(pickOf(['A-1']), [])).toBe('A-1')
    expect(dragTitle(pickOf([], [t.id]), [t])).toBe('무제.mp4')
    expect(dragTitle(pickOf(['A-1', 'B-2'], [t.id]), [t])).toBe('작품 2편 · 품번 없는 영상 1개')
    expect(dragTitle(pickOf([], ['t1', 't2']), [])).toBe('품번 없는 영상 2개')
  })
})

describe('놓을 수 없는 까닭', () => {
  const roots = rootMap(root('r1', { rules: { 숨김: 'skip', 품번없음: 'nocode' } }), root('r2', { online: false, label: 'F' }))
  const f = file('A-1.mp4', { root: 'r1', dir: '배우\\A' })

  it('놓을 수 있는 폴더 (다른 폴더, 맨 위, 품번 없는 폴더 규칙)', () => {
    expect(dropBlocked({ root: 'r1', dir: '배우' }, [f], roots)).toBeNull()
    expect(dropBlocked({ root: 'r1', dir: '' }, [f], roots)).toBeNull()
    expect(dropBlocked({ root: 'r1', dir: '품번없음' }, [f], roots)).toBeNull()
  })

  it('끈 영상이 모두 이미 그 폴더에 바로 있으면 (대소문자 무시) 막는다. 하나라도 다른 폴더면 놓을 수 있다', () => {
    expect(dropBlocked({ root: 'r1', dir: '배우\\a' }, [f], roots)?.tag).toBe('이미 이 폴더')
    const other = file('B-2.mp4', { root: 'r1', dir: '배우' })
    expect(dropBlocked({ root: 'r1', dir: '배우\\A' }, [f, other], roots)).toBeNull()
  })

  it('연결 안 된 드라이브·뺀 영상 폴더·훑지 않음 폴더(그 아래 포함)·빈 끌기', () => {
    expect(dropBlocked({ root: 'r2', dir: '' }, [f], roots)?.tag).toBe('연결 안 됨')
    expect(dropBlocked({ root: 'gone', dir: '' }, [f], roots)?.tag).toBe('뺀 영상 폴더')
    expect(dropBlocked({ root: 'r1', dir: '숨김\\안' }, [f], roots)?.tag).toBe('훑지 않음')
    expect(dropBlocked({ root: 'r1', dir: '배우' }, [], roots)?.tag).toBe('옮길 영상 없음')
  })
})

describe('끌어서 범위로 고르기', () => {
  it('어느 쪽으로 끌어도 같은 사각형', () => {
    expect(boxOf({ x: 50, y: 80 }, { x: 10, y: 20 })).toEqual({ left: 10, top: 20, right: 50, bottom: 80 })
  })

  it('조금이라도 걸치면 겹침, 가장자리만 닿으면 아님', () => {
    const box = { left: 0, top: 0, right: 100, bottom: 100 }
    expect(overlaps(box, { left: 99, top: 99, right: 200, bottom: 200 })).toBe(true)
    expect(overlaps(box, { left: 100, top: 0, right: 200, bottom: 100 })).toBe(false)
    expect(overlaps(box, { left: 20, top: 120, right: 40, bottom: 140 })).toBe(false)
  })

  it('처음 고른 것에 걸린 것을 더한다 (원래 것은 바꾸지 않는다)', () => {
    const base = pickOf(['A-1'])
    const p = boxPick(base, [{ code: 'B-2' }, { tile: 't1' }, { code: 'A-1' }])
    expect(plain(p)).toEqual({ codes: ['A-1', 'B-2'], tiles: ['t1'] })
    expect(plain(base)).toEqual({ codes: ['A-1'], tiles: [] })
    expect(plain(boxPick(EMPTY_PICK, []))).toEqual({ codes: [], tiles: [] })
  })
})
