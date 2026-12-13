/** 백업 목록의 식별자는 data/backup 안의 상대 경로다. 화면은 절대 경로를 보내지 않는다. */
export interface BackupInfo {
  day: string
  kind: 'daily' | 'monthly' | 'manual' | 'beforeRestore'
  date: string
  files: number
  bytes: number
  protected: boolean
}

export type BackupPeriod = 'week' | 'month' | 'halfYear' | 'year'

export const BACKUP_PERIODS: Record<BackupPeriod, string> = {
  week: '최근 1주일',
  month: '최근 1달',
  halfYear: '최근 6개월',
  year: '최근 1년',
}

/** 오늘을 포함한 7일, 또는 달력의 같은 날부터 남긴다. 없는 날짜는 그달 마지막 날로 줄인다. */
export function backupCutoff(period: BackupPeriod, now: number): string {
  const d = new Date(now)
  d.setHours(0, 0, 0, 0)
  if (period === 'week') d.setDate(d.getDate() - 6)
  else {
    const day = d.getDate()
    const months = period === 'month' ? 1 : period === 'halfYear' ? 6 : 12
    d.setDate(1)
    d.setMonth(d.getMonth() - months)
    const last = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate()
    d.setDate(Math.min(day, last))
  }
  const p = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`
}

/** 월별 보관본은 그달 말까지의 기록으로 보아, 경계 달은 보수적으로 남긴다. */
export function backupsBefore(list: readonly BackupInfo[], cutoff: string): BackupInfo[] {
  return list.filter((b) => !b.protected && (b.kind === 'monthly' ? b.date.slice(0, 7) < cutoff.slice(0, 7) : b.date < cutoff))
}
/** 사전 점검은 사본만 읽고 현재 기록과 되살리기 예약을 바꾸지 않는다. */
export interface RestoreCheck {
  from: string
  at: number
  ok: boolean
  blocked: string | null
  files: { file: string; key: string; bytes: number; ok: boolean; error: string | null }[]
}
