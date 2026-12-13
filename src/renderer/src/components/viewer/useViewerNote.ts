import { useCallback, useLayoutEffect, useState, useSyncExternalStore } from 'react'
import type { useApp } from '../../store'
import { ViewerNotes, ViewerNoteTransition } from '../../viewerNotes'
import { useTabSession } from '../../tabState'

// 강제로 닫히거나 다른 뷰어가 열려도 이번 실행에서 쓴 초안을 다시 찾을 수 있게 둔다.
const drafts = new ViewerNotes()

export function useViewerNote(
  code: string,
  saved: string | undefined,
  title: string | null,
  patchLibrary: ReturnType<typeof useApp>['patchLibrary'],
  target: object,
  locked: boolean,
) {
  const session = useTabSession()
  useSyncExternalStore(drafts.subscribe, drafts.snapshot)
  const [transition] = useState(() => new ViewerNoteTransition())
  useLayoutEffect(() => {
    transition.invalidate()
    return () => transition.invalidate()
  }, [transition, code, target, locked])
  const draft = drafts.get(code)
  const saveNote = useCallback(
    () =>
      drafts.save(code, title, async (code, note, title) => {
        const result = await patchLibrary(code, { note, title })
        // 빈 메모를 지워 보관함 항목도 없어진 null은 성공이다. 실패(undefined)와 구분한다.
        return result === null ? !note.trim() : result?.code === code && result.note === note
      }),
    [code, title, patchLibrary],
  )
  useLayoutEffect(() => session?.beforeQuit(saveNote), [session, saveNote])
  const leave = useCallback(
    (action: () => void) => {
      if (locked) return
      if (!drafts.get(code)) action()
      else void transition.run(saveNote, action)
    },
    [locked, code, transition, saveNote],
  )
  return {
    note: draft?.text ?? saved ?? '',
    noteDirty: !!draft,
    noteSaving: !!draft?.saving,
    noteFailed: !!draft?.failed,
    setNote: (text: string) => drafts.edit(code, text),
    saveNote,
    leave,
  }
}
