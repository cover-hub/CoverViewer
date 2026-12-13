// 보관함 › 내 목록 IPC: 이름 붙인 작품 목록 만들기·이름 바꾸기·지우기, 작품 넣기·빼기, 손으로 정한 순서.
// 화면이 보낸 값은 @shared/workLists가 다시 확인하고, 바꾼 것은 바로 기록 파일에 쓴다 (못 쓰면 앞 상태로 되돌리고 알린다).
import crypto from 'node:crypto'
import type { Api } from '@shared/api'
import { addCodes, createList, MAX_LIST_CODES, removeCodes, removeList, renameList, reorderList, type WorkList } from '@shared/workLists'
import type { JsonStore } from '../jsonStore'
import { str, strList } from './args'
import type { Handlers } from './register'

export function listHandlers(store: JsonStore<WorkList[]>, now: () => number = Date.now): Pick<Handlers<Api>, 'lists'> {
  /** 바꾼 목록을 바로 쓴다. 못 쓰면 앞 상태로 돌리고 예외 (화면은 지금 목록을 그대로 둔다) */
  const commit = (change: (lists: WorkList[]) => WorkList[]): WorkList[] => {
    const before = store.get()
    const next = change(before)
    store.set(next)
    if (!store.flush()) {
      store.set(before)
      throw new Error('목록을 기록 파일에 저장하지 못했습니다. 다시 시도해 주세요')
    }
    return next
  }
  const newId = () => crypto.randomUUID().replace(/-/g, '').slice(0, 12)
  return {
    lists: {
      list: () => store.get(),
      create: (name) => commit((lists) => createList(lists, str(name), newId(), now())),
      rename: (id, name) => commit((lists) => renameList(lists, str(id), str(name), now())),
      remove: (id) => commit((lists) => removeList(lists, str(id))),
      add: (id, codes) => commit((lists) => addCodes(lists, str(id), strList(codes, MAX_LIST_CODES), now())),
      removeCodes: (id, codes) => commit((lists) => removeCodes(lists, str(id), strList(codes, MAX_LIST_CODES), now())),
      reorder: (id, codes) => commit((lists) => reorderList(lists, str(id), strList(codes, MAX_LIST_CODES + 1), now())),
    },
  }
}
