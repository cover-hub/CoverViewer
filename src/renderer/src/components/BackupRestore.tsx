// 설정 › 정보 › 기록 백업의 "되살리기": 백업(날짜·되살리기 전 보관)과 파일을 골라 다음에 켤 때 되살리도록 예약한다.
// 여기서는 예약만 한다 (기록을 연 채로 바꾸면 끌 때 다시 덮어쓴다). 적용·옆 보관·막기는 main의 restore.ts가 켤 때 한다.
import { useCallback, useEffect, useMemo, useState } from 'react'
import type { RestoreChoices } from '@shared/types'
import type { RestoreCheck } from '@shared/backup'
import { useConfirm } from '../confirm'
import { compareText, pinConfirm, recordLabel, requestText, restoreConfirm, SECURITY_KEY, sourceLabel, VIDEOS_KEY, videosConfirm } from '../restoreView'
import { useApp } from '../store'
import { errMsg } from '../util'

export function BackupRestore({ onChanged }: { onChanged?: () => void }) {
  const confirm = useConfirm()
  const { toast } = useApp()
  const [choices, setChoices] = useState<RestoreChoices | null>(null)
  const [from, setFrom] = useState('')
  const [picked, setPicked] = useState<Set<string>>(new Set())
  const [busy, setBusy] = useState(false)
  const [checked, setChecked] = useState<{ key: string; value: RestoreCheck } | null>(null)
  const checkKey = JSON.stringify([from, [...picked].sort()])
  const check = checked?.key === checkKey ? checked.value : null

  const load = useCallback(
    () =>
      window.api.app.restoreChoices().then(
        (c) => {
          setChoices(c)
          setFrom((f) => (c.sources.some((s) => s.from === f) ? f : (c.sources[0]?.from ?? '')))
        },
        (e) => toast(errMsg(e)),
      ),
    [toast],
  )
  useEffect(() => {
    void load()
  }, [load])

  const source = useMemo(() => choices?.sources.find((s) => s.from === from) ?? null, [choices, from])
  const currentFiles = choices?.current
  const current = useMemo(() => new Map((currentFiles ?? []).map((f) => [f.file, f])), [currentFiles])

  if (!choices) return <div className="restore-box muted small">백업을 읽는 중…</div>

  const request = choices.request
  if (request)
    return (
      <div className="restore-box">
        <span>{requestText(request, choices.sources.find((s) => s.from === request.from)?.files ?? [])}</span>
        <button
          className="btn small"
          disabled={busy}
          onClick={async () => {
            setBusy(true)
            try {
              await window.api.app.cancelRestore()
              toast('되살리기 예약을 취소했습니다')
              await load()
              onChanged?.()
            } catch (e) {
              toast(errMsg(e))
            } finally {
              setBusy(false)
            }
          }}
        >
          예약 취소
        </button>
      </div>
    )

  if (!choices.sources.length) return <div className="restore-box muted small">되살릴 백업이 없습니다.</div>

  const files = source?.files ?? []
  const chosen = files.filter((f) => picked.has(f.file))
  const schedule = async () => {
    if (!source || !chosen.length) return
    if (!(await confirm(restoreConfirm(source.from, chosen)))) return
    // 내 영상 설정은 폴더 목록·되돌리기 기록이 그때로 돌아가므로 따로 한 번 더 묻는다
    if (chosen.some((f) => f.key === VIDEOS_KEY) && !(await confirm(videosConfirm(source.from)))) return
    // PIN은 그때 것으로 돌아가 잠금을 못 풀 수 있어 따로 묻는다
    if (chosen.some((f) => f.key === SECURITY_KEY) && !(await confirm(pinConfirm(source.from)))) return
    setBusy(true)
    try {
      await window.api.app.scheduleRestore(
        source.from,
        chosen.map((f) => f.file),
      )
      toast('예약했습니다. 앱을 다시 켜면 되살립니다')
      setPicked(new Set())
      await load()
      onChanged?.()
    } catch (e) {
      toast(`예약하지 못했습니다: ${errMsg(e)}`)
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="restore-box">
      {choices.blocked && <div className="warn-text small">지금은 되살리기를 예약할 수 없습니다: {choices.blocked}</div>}
      <label className="restore-source">
        <span>백업</span>
        <select
          disabled={busy}
          value={from}
          onChange={(e) => {
            setFrom(e.target.value)
            setPicked(new Set())
            setChecked(null)
          }}
        >
          {choices.sources.map((s) => (
            <option key={s.from} value={s.from}>
              {sourceLabel(s.from)} · {s.files.length}개
            </option>
          ))}
        </select>
      </label>
      <ul className="restore-files">
        {files.map((f) => (
          <li key={f.file}>
            <label className="check">
              <input
                type="checkbox"
                disabled={busy}
                checked={picked.has(f.file)}
                onChange={(e) => {
                  setChecked(null)
                  setPicked((p) => {
                    const next = new Set(p)
                    if (e.target.checked) next.add(f.file)
                    else next.delete(f.file)
                    return next
                  })
                }}
              />
              <span>{recordLabel(f)}</span>
              {(f.key === VIDEOS_KEY || f.key === SECURITY_KEY) && <span className="warn-tag">따로 한 번 더 묻습니다</span>}
            </label>
            <span className="muted small">{compareText(f, current.get(f.file))}</span>
          </li>
        ))}
      </ul>
      <div className="row-value">
        <button
          className="btn small"
          disabled={busy || !chosen.length}
          onClick={async () => {
            setBusy(true)
            setChecked(null)
            try {
              const value = await window.api.app.checkRestore(
                from,
                chosen.map((f) => f.file),
              )
              setChecked({ key: checkKey, value })
            } catch (e) {
              toast(`점검하지 못했습니다: ${errMsg(e)}`)
            } finally {
              setBusy(false)
            }
          }}
        >
          복원 사전 점검 ({chosen.length}개)
        </button>
        <button className="btn small primary" disabled={busy || !chosen.length || !!choices.blocked || (check !== null && !check.ok)} onClick={() => void schedule()}>
          다음에 켤 때 되살리기 ({chosen.length}개)
        </button>
        <span className="muted small">지금 파일은 그때 data\backup\before-restore에 보관합니다</span>
      </div>
      {check && (
        <div role="status">
          <p className={check.ok ? 'muted small' : 'warn-text small'}>
            {check.ok ? '사전 점검 통과. 실제 복원 때 파일과 진행 중인 작업을 다시 확인합니다.' : '사전 점검에서 확인할 문제가 있습니다.'} 현재 기록과 예약은 바뀌지 않았습니다.
          </p>
          {check.blocked && <p className="warn-text small">지금 복원할 수 없는 이유: {check.blocked}</p>}
          <ul className="restore-files">
            {check.files.map((f) => (
              <li key={f.file}>
                <span>
                  {recordLabel(f)} · {f.ok ? '복사·내용 일치·기록 기본 형식 확인' : f.error}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  )
}
