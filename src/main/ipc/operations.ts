// 기존 처리기의 앞뒤에서 결과만 남긴다. 파일 작업과 그 검사·확인은 기존 처리기가 그대로 맡는다.
import type { Api } from '@shared/api'
import type { VideosApi } from '@shared/videoApi'
import type { OperationInput, OperationTarget } from '@shared/operations'
import type { OperationLog } from '../operations'
import type { Handlers } from './register'

export function operationHandlers(log: OperationLog): Pick<Handlers<Api>, 'operations'> {
  return { operations: { list: () => log.snapshot() } }
}

/** 실패해도 원래 오류와 결과를 바꾸지 않는다. 취소(null)는 기록하지 않는다. */
export function loggedOperation<A extends unknown[], R>(
  log: OperationLog,
  source: string,
  target: OperationTarget,
  run: (...args: A) => R | Promise<R>,
  success?: (result: R) => Pick<OperationInput, 'message' | 'level'> | null,
): (...args: A) => Promise<R> {
  return async (...args) => {
    try {
      const result = await run(...args)
      try {
        const entry = success?.(result)
        if (entry) recordOperation(log, { ...entry, source, target })
      } catch {
        /* 결과를 꾸미지 못해도 끝난 작업은 성공으로 돌려준다. */
      }
      return result
    } catch (e) {
      recordOperation(log, { level: 'error', source, target, message: e instanceof Error ? e.message : String(e) })
      throw e
    }
  }
}

/** 결과 기록은 관찰만 한다. 기록 오류로 이미 끝난 파일 작업의 결과나 원래 오류를 바꾸지 않는다. */
export function recordOperation(log: Pick<OperationLog, 'add'>, entry: OperationInput): void {
  try {
    log.add(entry)
  } catch {
    /* 저장 문제는 로그의 현재 문제 표시와 app.log에서 확인한다. */
  }
}

/** 여러 파일 결과의 실패와 경고도 모두 남긴다. 결과 한 건의 글자 수는 저장소가 제한한다. */
export function fileResultMessage(summary: string, result: { failed?: { name: string; reason: string }[]; warnings?: string[] }): Pick<OperationInput, 'message' | 'level'> {
  const failed = result.failed ?? []
  const warnings = result.warnings ?? []
  return {
    level: failed.length ? 'error' : warnings.length ? 'warning' : 'success',
    message: [summary, ...failed.map((f) => `${f.name}: ${f.reason}`), ...warnings].join('\n'),
  }
}

export function loggedVideoHandlers(h: Handlers<VideosApi>, log: OperationLog): Handlers<VideosApi> {
  return {
    ...h,
    assign: loggedOperation(log, '품번 직접 지정', 'review', h.assign, (r) => fileResultMessage(`작품 연결 ${r.linked}개 · 이름 바꿈 ${r.renamed}개 · 이름 유지 ${r.kept}개`, r)),
    accept: loggedOperation(log, '검수', 'review', h.accept, (r) => fileResultMessage(`작품 연결 ${r.linked}개 · 이름 바꿈 ${r.renamed}개 · 이름 유지 ${r.kept}개`, r)),
    reject: loggedOperation(log, '검수 후보 제외', 'review', h.reject, () => ({ level: 'success', message: '고른 검수 후보를 제외했습니다.' })),
    setRating: loggedOperation(log, '평점', 'works', h.setRating, (r) =>
      fileResultMessage(`평점 변경 ${r.changed}개${r.queued ? ` · 파일이 풀리기를 기다림 ${r.queued}개` : ''}`, r),
    ),
    undoRename: loggedOperation(log, '이름 바꾸기 되돌리기', 'folders', h.undoRename, () => ({ level: 'success', message: '고른 이름 바꾸기를 되돌렸습니다.' })),
    codeNames: loggedOperation(log, '품번 이름으로 바꾸기', 'folders', h.codeNames, (r) => fileResultMessage(`이름 바꿈 ${r.renamed}개 · 자막 ${r.subs}개`, r)),
    discardCodeNamePending: loggedOperation(log, '품번 이름 진행 기록 버리기', 'folders', h.discardCodeNamePending, () => ({
      level: 'success',
      message: '진행 기록만 버렸습니다 (파일은 그대로).',
    })),
    undoCodeNames: loggedOperation(log, '품번 이름 묶음 되돌리기', 'folders', h.undoCodeNames, (r) => fileResultMessage(`되돌림 ${r.undone}개`, r)),
    trash: loggedOperation(log, '휴지통', 'works', h.trash, (r) =>
      fileResultMessage(`휴지통으로 영상 ${r.trashed}개 · 자막 ${r.subs}개${r.queued ? ` · 파일이 풀리기를 기다림 ${r.queued}개` : ''}`, r),
    ),
    dedupe: loggedOperation(log, '중복 정리', 'works', h.dedupe, (r) => fileResultMessage(`${r.name}을 남기고 ${r.trashed}개를 휴지통으로 보냈습니다.`, r)),
    discardDedupeJournal: loggedOperation(log, '중복 정리 진행 기록 버리기', 'works', h.discardDedupeJournal, (message) => ({ level: 'success', message })),
    undoDedupe: loggedOperation(log, '중복 정리 되돌리기', 'folders', h.undoDedupe, () => ({ level: 'success', message: '고른 중복 정리를 되돌렸습니다.' })),
    move: loggedOperation(log, '옮기기', 'works', h.move, (r) => fileResultMessage(`옮김 ${r.moved}개 · 취소 ${r.cancelled}개`, r)),
    undoMove: loggedOperation(log, '옮기기 되돌리기', 'folders', h.undoMove, (r) => fileResultMessage(`되돌림 ${r.moved}개 · 취소 ${r.cancelled}개`, r)),
    play: loggedOperation(log, '재생', 'works', h.play),
    playHfr: loggedOperation(log, '고프레임 재생', 'works', h.playHfr),
    playlist: loggedOperation(log, '이어서 재생', 'works', h.playlist),
    makeSubtitles: loggedOperation(log, '자막 만들기', 'works', h.makeSubtitles),
  }
}
