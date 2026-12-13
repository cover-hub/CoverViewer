import { useCallback, useEffect, useState } from 'react'
import { BACKUP_PERIODS, type BackupInfo, type BackupPeriod } from '@shared/backup'
import { backupDeletePlan } from '../backupView'
import { useConfirm } from '../confirm'
import { sourceLabel } from '../restoreView'
import { useApp } from '../store'
import { useTabScope, useTabValue } from '../tabState'
import { restoredChoice } from '../tabStateView'
import { errMsg, formatBytes } from '../util'
import { BackupRestore } from './BackupRestore'
import { Icon } from './Icon'

const PERIODS: BackupPeriod[] = ['week', 'month', 'halfYear', 'year']

/** 선택·확인 창은 이번 실행에만 두고, 목록 열림과 기간 선택만 탭 상태에 남긴다. */
export function BackupManager() {
  const { toast } = useApp()
  const confirm = useConfirm()
  const scope = useTabScope()
  const [open, setOpen] = useTabValue(scope, 'backupListOpen', false)
  const [restoring, setRestoring] = useTabValue(scope, 'restoreOpen', false)
  const [period, setPeriod] = useTabValue<BackupPeriod>(scope, 'backupPeriod', 'month', (raw, fallback) => restoredChoice(raw, PERIODS, fallback))
  const [list, setList] = useState<BackupInfo[] | null>(null)
  const [error, setError] = useState('')
  const [picked, setPicked] = useState<Set<string>>(new Set())
  const [busy, setBusy] = useState(false)
  const [restoreVersion, setRestoreVersion] = useState(0)
  const load = useCallback(
    () =>
      window.api.app.backups().then(
        (next) => {
          setList(next)
          setPicked((p) => new Set([...p].filter((day) => next.some((b) => b.day === day && !b.protected))))
          setError('')
        },
        (e) => setError(`백업 목록을 읽지 못했습니다: ${errMsg(e)}`),
      ),
    [],
  )
  useEffect(() => {
    void load()
  }, [load])

  const remove = async (byPeriod: boolean) => {
    if (!list || busy || error) return
    // 누른 순간의 날짜와 대상만 확인하고 보낸다. 확인 중 날짜가 바뀌어도 대상은 늘지 않는다.
    const plan = backupDeletePlan(list, picked, byPeriod ? period : undefined, Date.now())
    if (!plan.sources.length) {
      toast('지울 백업이 없습니다')
      return
    }
    setBusy(true)
    try {
      if ((await confirm(plan.text)) !== true) return
      const result = await window.api.app.deleteBackups(plan.sources)
      toast(
        `백업 ${result.deleted.length}개를 지웠습니다${result.failed.length ? ` · 실패 ${result.failed.length}개: ${result.failed.map((f) => `${sourceLabel(f.day)} (${f.error})`).join(', ')}` : ''}`,
      )
      setPicked(new Set())
    } catch (e) {
      toast(`백업을 지우지 못했습니다: ${errMsg(e)}`)
    } finally {
      await load()
      setRestoreVersion((v) => v + 1)
      setBusy(false)
    }
  }

  return (
    <div className="row-value column backup-manager">
      <div className="row-value">
        <span>{list ? `백업 ${list.length}개 · 전체 ${formatBytes(list.reduce((sum, b) => sum + b.bytes, 0))}` : '백업을 읽는 중…'}</span>
        <button className="btn small" onClick={() => window.api.app.openFolder('backup')}>
          <Icon name="folder" size={15} /> 열기
        </button>
        <button
          className="btn small"
          disabled={busy}
          onClick={async () => {
            setBusy(true)
            try {
              const dir = await window.api.app.backupNow()
              toast(dir ? '지금 기록을 보관했습니다' : '보관할 기록이 없습니다')
            } catch (e) {
              toast(`보관하지 못했습니다: ${errMsg(e)}`)
            } finally {
              await load()
              setRestoreVersion((v) => v + 1)
              setBusy(false)
            }
          }}
        >
          지금 기록 보관
        </button>
        <button className="btn small" disabled={busy} onClick={() => setOpen((v) => !v)}>
          {open ? '백업 목록 닫기' : '백업 목록·정리'}
        </button>
        <button className="btn small" disabled={busy} onClick={() => setRestoring((v) => !v)}>
          {restoring ? '되살리기 닫기' : '되살리기…'}
        </button>
      </div>
      <span className="muted small">
        그날 처음 켤 때 일일 백업, 그달 처음 켤 때 월별 보관본을 만듭니다. 자동으로 지우지 않습니다. 정리는 아래 단추를 누르고 확인한 때만 합니다.
      </span>
      {error && <div className="warn-text small">{error}</div>}
      {open && (
        <div className="restore-box backup-list">
          <div className="row-value">
            <label className="restore-source">
              남길 기간{' '}
              <select aria-label="백업 남길 기간" value={period} disabled={busy} onChange={(e) => setPeriod(e.target.value as BackupPeriod)}>
                {PERIODS.map((p) => (
                  <option key={p} value={p}>
                    {BACKUP_PERIODS[p]}
                  </option>
                ))}
              </select>
            </label>
            <button className="btn small" disabled={busy || !list?.length || !!error} onClick={() => void remove(true)}>
              이 기간만 남기기…
            </button>
            <button className="btn small" disabled={busy || !picked.size || !!error} onClick={() => void remove(false)}>
              고른 백업 지우기 ({picked.size}개)…
            </button>
            <button className="btn small" disabled={busy} onClick={() => void load()}>
              다시 읽기
            </button>
          </div>
          <span className="muted small">일일·월별·직접 보관·되살리기 전 보관을 함께 정리합니다. 월별 보관본은 경계 달을 남기며, 되살리기에 예약된 백업은 지우지 않습니다.</span>
          <ul className="restore-files backup-entries">
            {list?.map((b) => (
              <li key={b.day}>
                <label className="check">
                  <input
                    type="checkbox"
                    aria-label={sourceLabel(b.day)}
                    disabled={busy || b.protected}
                    checked={picked.has(b.day)}
                    onChange={(e) =>
                      setPicked((p) => {
                        const next = new Set(p)
                        if (e.target.checked) next.add(b.day)
                        else next.delete(b.day)
                        return next
                      })
                    }
                  />
                  <span>{sourceLabel(b.day)}</span>
                </label>
                <span className="muted small">
                  {b.files}개 파일 · {formatBytes(b.bytes)}
                  {b.protected ? ' · 되살리기 예약 보호' : ''}
                </span>
              </li>
            ))}
          </ul>
          {list?.length === 0 && <span className="muted small">아직 백업이 없습니다.</span>}
        </div>
      )}
      {restoring && <BackupRestore key={restoreVersion} onChanged={() => void load()} />}
    </div>
  )
}
