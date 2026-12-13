// 보관함 › 내 목록: 값 확인·바꾸기(@shared/workLists)와 IPC 처리기(저장 실패면 되돌림), 기록 파일·백업 목록.
import fs from 'node:fs'
import path from 'node:path'
import { afterAll, describe, expect, it, vi } from 'vitest'
import {
  addCodes,
  cleanListCode,
  cleanListName,
  cleanWorkLists,
  createList,
  MAX_LIST_CODES,
  MAX_WORK_LISTS,
  removeCodes,
  removeList,
  renameList,
  reorderList,
  type WorkList,
} from '@shared/workLists'
import type { Api } from '@shared/api'
import { BACKUP_FILES, DATA } from '../../src/main/dataFiles'
import { listHandlers } from '../../src/main/ipc/lists'
import { openStores } from '../../src/main/stores'
import { RECORD_LABELS } from '../../src/renderer/src/restoreView'
import { cleanTmp, tmpDir } from './tmp'

vi.mock('electron', () => ({ dialog: {}, screen: { getAllDisplays: () => [] } }))
afterAll(() => cleanTmp())

/** 처리기는 바로 답한다 (저장까지 끝낸 목록) */
type SyncLists = { [K in keyof Api['lists']]: (...args: Parameters<Api['lists'][K]>) => WorkList[] }
const handlers = (...args: Parameters<typeof listHandlers>) => listHandlers(...args).lists as unknown as SyncLists

const list = (id: string, name: string, codes: string[] = []): WorkList => ({ id, name, codes, createdAt: 1, updatedAt: 1 })

describe('내 목록 값 확인', () => {
  it('이름은 빈칸을 정리하고 60자까지, 품번은 품번으로 읽히는 것만 그대로', () => {
    expect(cleanListName('  주말   볼 것 ')).toBe('주말 볼 것')
    expect(cleanListName('가'.repeat(80))).toHaveLength(60)
    expect(cleanListCode(' SSIS-001 ')).toBe('SSIS-001')
    expect(cleanListCode('MXGS-1450D')).toBe('MXGS-1450D')
    expect(cleanListCode('아무 글')).toBeNull()
    expect(cleanListCode('')).toBeNull()
  })

  it('기록 파일: 모양이 틀린 것·번호나 이름이 겹친 것은 빼고, 품번은 겹치지 않게', () => {
    const cleaned = cleanWorkLists([
      { id: 'a1', name: '주말', codes: ['SSIS-001', 'SSIS-001', 'bad code!', 3], createdAt: 5, updatedAt: 'x' },
      { id: 'a1', name: '다른 이름' },
      { id: 'b2', name: '주말' },
      { id: '../x', name: '경로' },
      { id: 'c3', name: '  ' },
      null,
      'x',
      { id: 'd4', name: '다시 비교할 것', codes: 'SSIS-001' },
    ])
    expect(cleaned).toStrictEqual([
      { id: 'a1', name: '주말', codes: ['SSIS-001'], createdAt: 5, updatedAt: 0 },
      { id: 'd4', name: '다시 비교할 것', codes: [], createdAt: 0, updatedAt: 0 },
    ])
    expect(cleanWorkLists({})).toStrictEqual([])
    expect(cleanWorkLists(Array.from({ length: 150 }, (_, i) => list(`l${i}`, `목록 ${i}`)))).toHaveLength(MAX_WORK_LISTS)
  })
})

describe('내 목록 바꾸기', () => {
  it('만들기·이름 바꾸기: 빈 이름·같은 이름(대소문자 무시)은 거절', () => {
    let lists = createList([], ' 주말 ', 'a', 10)
    expect(lists).toStrictEqual([{ id: 'a', name: '주말', codes: [], createdAt: 10, updatedAt: 10 }])
    expect(() => createList(lists, '  ', 'b', 11)).toThrow('이름을 입력')
    lists = createList(lists, 'Later', 'b', 11)
    expect(() => createList(lists, 'later', 'c', 12)).toThrow('이미 있습니다')
    expect(() => renameList(lists, 'b', '주말', 12)).toThrow('이미 있습니다')
    // 자기 이름의 대소문자만 바꾸는 것은 된다
    expect(renameList(lists, 'b', 'LATER', 13)[1]).toMatchObject({ name: 'LATER', updatedAt: 13 })
    expect(() => renameList(lists, 'zz', '새 이름', 13)).toThrow('찾지 못했습니다')
    expect(() =>
      createList(
        Array.from({ length: MAX_WORK_LISTS }, (_, i) => list(`l${i}`, `목록 ${i}`)),
        '하나 더',
        'x',
        1,
      ),
    ).toThrow('100개')
  })

  it('넣기는 끝에 더하고 이미 있는 것은 그 자리, 빼기·지우기', () => {
    let lists = [list('a', '주말', ['ABP-001']), list('b', '비교', ['ABP-001'])]
    lists = addCodes(lists, 'a', ['IPX-002', 'ABP-001', 'IPX-002', '아무 글'], 20)
    expect(lists[0]).toMatchObject({ codes: ['ABP-001', 'IPX-002'], updatedAt: 20 })
    // 한 작품이 여러 목록에 그대로 남는다
    expect(lists[1].codes).toStrictEqual(['ABP-001'])
    lists = removeCodes(lists, 'a', ['ABP-001'], 21)
    expect(lists[0].codes).toStrictEqual(['IPX-002'])
    expect(removeList(lists, 'a')).toStrictEqual([lists[1]])
    expect(() => removeList(lists, 'zz')).toThrow('찾지 못했습니다')
  })

  it('넘치면 하나도 더하지 않는다', () => {
    const full = [
      list(
        'a',
        '많음',
        Array.from({ length: MAX_LIST_CODES - 1 }, (_, i) => `ABC-${i + 1}`),
      ),
    ]
    expect(addCodes(full, 'a', ['XYZ-001'], 2)[0].codes).toHaveLength(MAX_LIST_CODES)
    expect(() => addCodes(full, 'a', ['XYZ-001', 'XYZ-002'], 2)).toThrow('1,000편')
  })

  it('순서 바꾸기는 지금과 같은 품번들일 때만', () => {
    const lists = [list('a', '주말', ['A-1', 'B-2', 'C-3'])]
    expect(reorderList(lists, 'a', ['C-3', 'A-1', 'B-2'], 5)[0]).toMatchObject({ codes: ['C-3', 'A-1', 'B-2'], updatedAt: 5 })
    expect(reorderList(lists, 'a', ['A-1', 'B-2', 'C-3'], 5)[0].updatedAt).toBe(1)
    expect(() => reorderList(lists, 'a', ['A-1', 'B-2'], 5)).toThrow('바뀌었습니다')
    expect(() => reorderList(lists, 'a', ['A-1', 'B-2', 'D-4'], 5)).toThrow('바뀌었습니다')
    expect(() => reorderList(lists, 'a', ['A-1', 'A-1', 'B-2'], 5)).toThrow('바뀌었습니다')
  })
})

describe('내 목록 IPC와 기록 파일', () => {
  it('바꿀 때마다 기록 파일에 쓰고 다시 켜도 읽는다', () => {
    const dir = tmpDir('work-lists-')
    const stores = openStores(dir, path.join(dir, 'save'))
    const h = handlers(stores.workLists, () => 100)
    const [made] = h.create('주말')
    expect(made).toMatchObject({ name: '주말', codes: [], createdAt: 100 })
    expect(made.id).toMatch(/^[a-f0-9]{12}$/)
    h.add(made.id, ['SSIS-001', 'IPX-002'])
    h.reorder(made.id, ['IPX-002', 'SSIS-001'])
    expect(JSON.parse(fs.readFileSync(path.join(dir, DATA.workLists), 'utf8'))[0].codes).toStrictEqual(['IPX-002', 'SSIS-001'])
    expect(openStores(dir, path.join(dir, 'save')).workLists.get()[0]).toMatchObject({ name: '주말', codes: ['IPX-002', 'SSIS-001'] })
    expect(h.rename(made.id, '주말 밤')[0].name).toBe('주말 밤')
    expect(h.removeCodes(made.id, ['IPX-002'])[0].codes).toStrictEqual(['SSIS-001'])
    expect(h.remove(made.id)).toStrictEqual([])
    // 화면이 이상한 값을 보내도 확인한다
    expect(() => h.add(null as unknown as string, 'x' as unknown as string[])).toThrow('찾지 못했습니다')
    stores.flushAll()
  })

  it('저장하지 못하면 앞 상태로 되돌리고 알린다', () => {
    const dir = tmpDir('work-lists-fail-')
    const stores = openStores(dir, path.join(dir, 'save'))
    const h = handlers(stores.workLists)
    const [made] = h.create('주말')
    const flush = vi.spyOn(stores.workLists, 'flush').mockReturnValue(false)
    expect(() => h.add(made.id, ['SSIS-001'])).toThrow('저장하지 못했습니다')
    expect(() => h.remove(made.id)).toThrow('저장하지 못했습니다')
    expect(h.list()).toStrictEqual([made])
    flush.mockRestore()
    stores.flushAll()
  })

  it('손으로 쌓는 기록이라 하루 백업과 되살리기 이름표에 들어간다', () => {
    expect(BACKUP_FILES).toContain(DATA.workLists)
    expect(RECORD_LABELS.workLists).toBeTruthy()
  })
})
