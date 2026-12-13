// 보관함 › 내 목록 화면의 계산 (workListsView.ts): 손으로 순서 바꾸기, 줄의 보유·재생·메모, 목록에 넣기 체크, 지우기 확인 글.
import { describe, expect, it } from 'vitest'
import type { WorkList } from '@shared/workLists'
import type { Owned } from '../../src/renderer/src/videoFormat'
import { listNameDraft, listRowFacts, listsWithCode, moveCode, moveCodeTo, removeListConfirm } from '../../src/renderer/src/workListsView'
import { file } from './viewFixture'

const owned = (code: string, n: number, online: boolean): [string, Owned] => [code, { files: Array.from({ length: n }, (_, i) => file(`${code}-${i}.mp4`, { code })), online }]

describe('손으로 순서 바꾸기', () => {
  const codes = ['A-1', 'B-2', 'C-3', 'D-4']
  it('위로·아래로, 끝을 넘으면 같은 배열', () => {
    expect(moveCode(codes, 1, -1)).toStrictEqual(['B-2', 'A-1', 'C-3', 'D-4'])
    expect(moveCode(codes, 1, 1)).toStrictEqual(['A-1', 'C-3', 'B-2', 'D-4'])
    expect(moveCode(codes, 0, -1)).toBe(codes)
    expect(moveCode(codes, 3, 1)).toBe(codes)
  })
  it('맨 위로', () => {
    expect(moveCodeTo(codes, 2, 0)).toStrictEqual(['C-3', 'A-1', 'B-2', 'D-4'])
    expect(moveCodeTo(codes, 0, 0)).toBe(codes)
    expect(moveCodeTo(codes, 9, 0)).toBe(codes)
  })
})

describe('줄마다 보유·재생·메모', () => {
  const map = new Map([owned('A-1', 1, true), owned('B-2', 2, false)])
  it('보유·연결 여부와 파일 수', () => {
    expect(listRowFacts('A-1', map, new Map(), undefined)).toMatchObject({ own: 'online', ownText: '보유', note: '' })
    expect(listRowFacts('B-2', map, new Map(), '  다시 볼 것 ')).toMatchObject({ own: 'offline', ownText: '보유 · 드라이브 빠짐 · 파일 2개', note: '다시 볼 것' })
    expect(listRowFacts('C-3', map, new Map(), undefined)).toMatchObject({ own: 'none', ownText: '없음', playText: '안 봄' })
  })
  it('재생 기록은 지금 시각과 상관없는 글', () => {
    const at = new Date(2026, 0, 5, 9).getTime()
    expect(listRowFacts('A-1', map, new Map([['A-1', { at, count: 2 }]]), undefined).playText).toBe('2번 · 마지막 2026. 1. 5.')
  })
})

describe('목록에 넣기·지우기 글', () => {
  const lists: WorkList[] = [
    { id: 'a', name: '주말', codes: ['A-1'], createdAt: 1, updatedAt: 1 },
    { id: 'b', name: '비교', codes: ['A-1', 'B-2'], createdAt: 1, updatedAt: 1 },
    { id: 'c', name: '빈 목록', codes: [], createdAt: 1, updatedAt: 1 },
  ]
  it('그 품번이 든 목록', () => {
    expect([...listsWithCode(lists, 'A-1')]).toStrictEqual(['a', 'b'])
    expect([...listsWithCode(lists, 'Z-9')]).toStrictEqual([])
  })
  it('지우기 확인 글은 편 수와 그대로 남는 것을 알린다', () => {
    expect(removeListConfirm(lists[1])).toContain('"비교"')
    expect(removeListConfirm(lists[1])).toContain('2편의 순서')
    expect(removeListConfirm(lists[2])).toContain('빈 목록입니다')
    expect(removeListConfirm(lists[0])).toContain('파일')
  })
})

it('목록 A의 이름 초안은 B 선택·목록 삭제 뒤 대체 선택에 쓰지 않는다', () => {
  const draft = { id: 'a', name: 'A의 새 이름' }
  expect(listNameDraft(draft, 'a')).toBe(draft)
  expect(listNameDraft(draft, 'b')).toBeNull()
  expect(listNameDraft(draft, undefined)).toBeNull()
  expect(listNameDraft(null, 'a')).toBeNull()
})
