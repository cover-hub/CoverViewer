// 품번 직접 지정 (파일 이름 속 품번 부분을 고칠지 고른다)
import { useState } from 'react'
import type { VideoFile } from '@shared/videoTypes'
import { useFileConfirm } from '../confirm'
import { useApp } from '../store'
import { errMsg } from '../util'
import { renameSummary, TORRENT_WARNING, useVideos } from '../videos'

export function AssignForm({ files, initial = '', onDone }: { files: VideoFile[]; initial?: string; onDone(): void }) {
  const { toast, settings } = useApp()
  const { listing } = useVideos()
  const confirm = useFileConfirm(listing)
  const [code, setCode] = useState(initial)
  const [rename, setRename] = useState(true)
  const [busy, setBusy] = useState(false)
  const torrent = files.some((f) => f.torrent)
  return (
    <form
      className="assign-form"
      onClick={(e) => e.stopPropagation()}
      onSubmit={async (e) => {
        e.preventDefault()
        if (!code.trim()) return
        const doRename = rename
        if (settings.qbitConfirm && doRename && torrent && !(await confirm(TORRENT_WARNING, files))) return
        setBusy(true)
        try {
          const r = await window.api.videos.assign(
            files.map((f) => f.id),
            code.trim(),
            doRename,
          )
          toast(renameSummary(r))
          onDone()
        } catch (err) {
          toast(errMsg(err))
        } finally {
          setBusy(false)
        }
      }}
    >
      <input autoFocus value={code} placeholder="품번 (예: IPX-997)" onChange={(e) => setCode(e.target.value)} />
      <label className="check">
        <input type="checkbox" checked={rename} onChange={(e) => setRename(e.target.checked)} /> 이름 속 품번만 고치기
      </label>
      <button className="btn small primary" type="submit" disabled={busy || !code.trim()}>
        연결
      </button>
      <button className="btn small" type="button" onClick={onDone}>
        취소
      </button>
    </form>
  )
}
