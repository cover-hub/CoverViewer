// 설정의 백업 정리 대상·확인 글. 확인을 기다리는 동안 목록을 바꾸지 않고 식별자를 고정한다.
import { BACKUP_PERIODS, backupCutoff, backupsBefore, type BackupInfo, type BackupPeriod } from '@shared/backup'
import { sourceLabel } from './restoreView'
import { formatBytes } from './util'

export function backupDeletePlan(list: readonly BackupInfo[], picked: ReadonlySet<string>, period?: BackupPeriod, now?: number): { sources: string[]; text: string } {
  const cutoff = period && now !== undefined ? backupCutoff(period, now) : null
  const targets = cutoff ? backupsBefore(list, cutoff) : list.filter((b) => picked.has(b.day) && !b.protected)
  return {
    sources: targets.map((b) => b.day),
    text: [
      period && cutoff ? `${BACKUP_PERIODS[period]}만 남기기: ${cutoff}보다 오래된 백업을 지웁니다 (월별 보관본은 경계 달을 남깁니다).` : '고른 백업을 지웁니다.',
      '',
      `백업 ${targets.length}개 · ${formatBytes(targets.reduce((sum, b) => sum + b.bytes, 0))}`,
      ...targets.map((b) => `- ${sourceLabel(b.day)} · ${formatBytes(b.bytes)}`),
      '',
      'data\\backup 안의 위 보관 폴더만 지웁니다. 지금 쓰는 기록과 영상 파일은 그대로입니다.',
      '지운 백업은 되살릴 수 없습니다. 되살리기에 예약된 백업은 남깁니다.',
      '지울까요?',
    ].join('\n'),
  }
}
