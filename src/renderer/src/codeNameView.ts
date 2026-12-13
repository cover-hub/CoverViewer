// 품번 이름으로 바꾸기 (소유자 결정 2026-10-17)의 확인 글·알림 글·확인 흐름과 묶음 되돌리기 목록.
// 화면은 대상 폴더(CodeNameTarget)와 확인만 main에 보낸다. 바꿀 파일과 새 이름은 main(videos/codeNames.ts)이 다시 계산하고, 미리 본 계획(token)과 다르면 하지 않는다.
// 소유자가 "폴더 단위"를 골라 파일마다 고르는 칸은 없다. 이 파일은 window.api를 읽지 않는 순수 모듈이라 단위 테스트가 직접 부른다.
import {
  CODE_NAME_SKIP,
  MAX_CODE_NAMES,
  type CodeNamePlan,
  type CodeNameRequest,
  type CodeNameResult,
  type CodeNameTarget,
  type CodeNameUndoResult,
  type RenameEntry,
} from '@shared/videoTypes'
import { errMsg } from './util'

const n = (v: number) => v.toLocaleString()

/** 바꿀 영상이 없을 때의 알림 */
export function codeNameNoneText(plan: CodeNamePlan): string {
  const top = plan.skipped
    .slice(0, 3)
    .map((s) => `${CODE_NAME_SKIP[s.reason]} ${n(s.count)}개`)
    .join(', ')
  return `${plan.label}: 품번 이름으로 바꿀 영상이 없습니다${top ? ` (${top})` : ''}`
}

/** 실행 전에 묻는 글: 바꿀 수, 예, 건너뛰는 까닭별 수 */
export function codeNamePlanText(plan: CodeNamePlan, qbitConfirm = true): string {
  const lines = [
    `"${plan.label}" 안의 영상 ${n(plan.count)}개의 이름을 정식 품번으로 바꿀까요? (하위 폴더 포함, 대상 영상 ${n(plan.total)}개)`,
    '',
    '예:',
    ...plan.examples.map((e) => `  ${e.from} → ${e.to}`),
    ...(plan.count > plan.examples.length ? [`  … 외 ${n(plan.count - plan.examples.length)}개`] : []),
    '',
    '· 새 이름에는 품번과 판본 꼬리표(UC·LTX·자막·-C·4K)를 남깁니다. 평점 ㅁ(원래 자리)·분할 표시(cd1·cd2)·확장자는 그대로 두고, 그 밖의 글자는 지웁니다.',
    plan.subs ? `· 같은 이름 자막 ${n(plan.subs)}개도 함께 바꿉니다 (.ko.srt 같은 꼬리는 그대로).` : '· 함께 바꿀 자막은 없습니다.',
    '· 이미 있는 이름은 덮어쓰지 않고 건너뜁니다. 되돌리기 기록 › 이름 바꾸기 기록에서 하나씩 또는 묶음째 되돌릴 수 있습니다.',
  ]
  if (plan.more) lines.push(`· 한 번에 ${n(MAX_CODE_NAMES)}개까지라 남은 ${n(plan.more)}개는 끝난 뒤 다시 누르면 이어서 합니다.`)
  if (plan.torrent && qbitConfirm) lines.push(`· qBittorrent 저장 폴더의 파일 ${n(plan.torrent)}개는 다음에 한 번 더 묻습니다.`)
  const skipped = plan.skipped.reduce((a, s) => a + s.count, 0)
  if (skipped) {
    lines.push('', `바꾸지 않고 그대로 두는 것 ${n(skipped)}개:`)
    for (const s of plan.skipped) lines.push(`  · ${CODE_NAME_SKIP[s.reason]} ${n(s.count)}개${s.examples.length ? ` (예: ${s.examples.join(', ')})` : ''}`)
  }
  return lines.join('\n')
}

/** 전체 목록의 읽기 전용 글. 이번 대상·다음 묶음·건너뜀을 모두 보인다. */
export function codeNameRowsText(plan: CodeNamePlan): string {
  return plan.rows.map((r) => `[${r.place}]\n${r.from}\n  ${r.reason ? `그대로 — ${CODE_NAME_SKIP[r.reason]}` : `${r.later ? '다음 묶음' : '이번에 바꿈'} → ${r.to}`}`).join('\n\n')
}

/** qBittorrent 저장 폴더의 파일도 바꿀지 한 번 더 묻는 글 */
export function codeNameTorrentText(count: number): string {
  return [
    `바꿀 파일 중 ${n(count)}개는 qBittorrent 저장 폴더에 있습니다. 이름을 바꾸면 qBittorrent의 공유(시드)가 끊기고 "파일 없음" 오류가 납니다.`,
    '',
    '그 파일들도 이름을 바꿀까요? (취소하면 이번 작업 전체를 중단합니다)',
  ].join('\n')
}

/** 끝난 뒤의 알림 */
export function codeNameSummary(r: CodeNameResult): string {
  const parts = [
    r.renamed ? `품번 이름으로 바꿨습니다: 영상 ${n(r.renamed)}개${r.subs ? `, 자막 ${n(r.subs)}개` : ''} (되돌리기 기록에서 되돌릴 수 있습니다)` : '이름을 바꾼 영상이 없습니다',
  ]
  if (r.failed.length)
    parts.push(`그대로 둔 것 ${n(r.failed.length)}개: ${r.failed[0].name} — ${r.failed[0].reason}${r.failed.length > 1 ? ` 외 ${n(r.failed.length - 1)}개` : ''}`)
  if (r.warnings.length) parts.push(`${r.warnings[0]}${r.warnings.length > 1 ? ` 외 ${n(r.warnings.length - 1)}개` : ''}`)
  return parts.join(' · ')
}

/** 진행 중 단추 글 */
export function codeNameProgressText(done: number, total: number): string {
  return `이름 바꾸는 중 ${n(done)}/${n(total)}`
}

/**
 * 미리 보기 → 확인(기본 초점 취소) → (저장 폴더의 파일이 있고 설정이 켜져 있으면) 추가 확인 → 실행 → 결과 알림.
 * 확인이 정확히 true일 때만 다음으로 간다. 설정을 끈 때는 추가 확인 승인(torrentOk)을 보내지 않는다 (main이 자기 설정을 직접 읽는다). 실행했으면 true
 */
export async function runCodeNameFlow(
  target: CodeNameTarget,
  deps: {
    qbitConfirm?: boolean
    plan(target: CodeNameTarget): Promise<CodeNamePlan>
    confirm(text: string, plan?: CodeNamePlan): Promise<boolean>
    run(req: CodeNameRequest): Promise<CodeNameResult>
    toast(text: string): void
  },
): Promise<boolean> {
  let plan: CodeNamePlan
  try {
    plan = await deps.plan(target)
  } catch (e) {
    deps.toast(`품번 이름으로 바꿀 영상을 확인하지 못했습니다: ${errMsg(e)}`)
    return false
  }
  if (!plan.count) {
    deps.toast(codeNameNoneText(plan))
    return false
  }
  const qbitConfirm = deps.qbitConfirm !== false
  if ((await deps.confirm(codeNamePlanText(plan, qbitConfirm), plan)) !== true) return false
  const torrentOk = plan.torrent > 0 && qbitConfirm
  if (torrentOk && (await deps.confirm(codeNameTorrentText(plan.torrent))) !== true) return false
  try {
    deps.toast(codeNameSummary(await deps.run({ target, token: plan.token, torrentOk })))
    return true
  } catch (e) {
    deps.toast(`품번 이름으로 바꾸지 못했습니다: ${errMsg(e)}`)
    return false
  }
}

// ---------- 묶음째 되돌리기 ----------

export interface CodeNameBatch {
  batch: string
  /** 그 묶음의 가장 늦은 시각 */
  at: number
  /** 묶음의 기록 수 */
  count: number
  /** 지금 되돌릴 수 있는 기록 수 (되돌리지 않았고 옮기거나 또 바꾸지 않은 것) */
  undoable: number
}

/** 이름 바꾼 기록의 묶음 (최근 것 먼저). 기록이 이미 시각 순이라 처음 나온 순서를 따른다 */
export function codeNameBatches(entries: readonly RenameEntry[]): CodeNameBatch[] {
  const map = new Map<string, CodeNameBatch>()
  for (const e of entries) {
    if (!e.batch || e.kind === 'rating' || e.pending) continue
    const b = map.get(e.batch) ?? { batch: e.batch, at: e.at, count: 0, undoable: 0 }
    b.at = Math.max(b.at, e.at)
    b.count++
    if (!e.undone && !e.moved) b.undoable++
    map.set(e.batch, b)
  }
  return [...map.values()]
}

/** 묶음째 되돌리기 전에 묻는 글 */
export function undoBatchText(b: CodeNameBatch): string {
  return [
    `품번 이름으로 한 번에 바꾼 ${n(b.count)}개 중 ${n(b.undoable)}개를 원래 이름으로 되돌릴까요?`,
    '',
    '· 같은 이름 자막도 함께 되돌립니다. 원래 이름에 그새 다른 파일이 생겼으면 덮어쓰지 않고 그 파일은 그대로 둡니다.',
    '· 이름을 바꾼 뒤 옮겼거나 또 바꾼 파일은 되돌리지 않습니다.',
  ].join('\n')
}

/** 끊긴 묶음에서 판단하지 못해 남은 진행 기록을 버리기 전에 묻는 글 */
export function discardPendingText(e: RenameEntry): string {
  const name = (p: string) => p.split(/[\\/]/).pop()
  return [
    `끝나지 않은 품번 이름 바꾸기 기록을 버릴까요?`,
    `${name(e.from)} → ${name(e.to)}`,
    '',
    '· 앱이 다시 켤 때 이 파일이 바뀌었는지 판단하지 못해 남긴 기록입니다. 이 기록이 남아 있는 동안 품번 이름으로 바꾸기를 할 수 없습니다.',
    '· 파일은 건드리지 않습니다. 먼저 탐색기에서 그 폴더의 영상·자막 이름이 어떻게 되어 있는지 확인해 주세요.',
    '· 버리면 이 이름 바꾸기는 앱에서 되돌릴 수 없습니다.',
  ].join('\n')
}

/** 묶음째 되돌린 뒤의 알림 */
export function undoBatchSummary(r: CodeNameUndoResult): string {
  const parts = [r.undone ? `원래 이름으로 되돌렸습니다: ${n(r.undone)}개` : '되돌린 파일이 없습니다']
  if (r.failed.length)
    parts.push(`되돌리지 못한 것 ${n(r.failed.length)}개: ${r.failed[0].name} — ${r.failed[0].reason}${r.failed.length > 1 ? ` 외 ${n(r.failed.length - 1)}개` : ''}`)
  return parts.join(' · ')
}
