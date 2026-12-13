// 옮긴 기록 창: 끝나지 않은 옮기기 진행 기록 (MoveDialog).
import type { MoveJournalInfo } from '@shared/videoTypes'

const STEP_LABEL: Record<string, string> = {
  rename: '같은 드라이브에서 이름 바꾸는 중이었음',
  copy: '복사하는 중이었음 (원본은 그대로)',
  delete: '복사·비교를 마치고 원본을 지우는 중이었음',
}

/**
 * 끝나지 않은 옮기기 기록: 무엇이 남았고 왜 정리하지 못했는지, "기록만 버리기".
 * 원본을 지운 뒤(delete)의 임시 파일은 하나뿐인 복사본이라 지우지 말라고 알린다. 드라이브만 기다리는 기록은 버튼을 접어 둔다 (연결하면 알아서 정리된다).
 */
export function JournalBox({ journal, onDiscard }: { journal: MoveJournalInfo; onDiscard(): void }) {
  const button = journal.canDiscard && (
    <button className="btn small danger" onClick={onDiscard}>
      기록만 버리기
    </button>
  )
  return (
    <div className="move-journal">
      <p>
        <b>끝나지 않은 옮기기 기록이 있습니다</b> <span className="muted small">({STEP_LABEL[journal.step] ?? journal.step})</span>
      </p>
      <p className="small">
        {journal.from} → {journal.to}
      </p>
      <p className="small warn-text">{journal.problem}</p>
      {journal.temps.length > 0 &&
        (journal.step === 'delete' ? (
          <p className="small warn-text">
            옮길 곳 폴더의 {journal.temps.join(', ')}은(는) 원본을 지운 뒤의 <b>하나뿐인 복사본</b>입니다. 지우지 마세요
          </p>
        ) : (
          <p className="small muted">옮길 곳 폴더의 임시 파일: {journal.temps.join(', ')} (앱이 만든 복사본입니다. 원본은 그대로입니다)</p>
        ))}
      <p className="small muted">이 기록이 있는 동안에는 새로 옮기지 않습니다.</p>
      {journal.onlyOffline ? (
        <>
          <p className="small">드라이브를 연결하면 다음 옮기기 전에 앱이 알아서 정리합니다.</p>
          <details>
            <summary className="small muted">드라이브를 다시 연결할 수 없으면</summary>
            {/* 하나뿐인 복사본일 수 있는 파일이 빠진 드라이브에 남는 기록(stranded)은 버릴 수 있어도 주의 글로 보이고, 버릴 때 두 번 묻는다 */}
            <p className={`small ${journal.canDiscard && !journal.stranded ? 'muted' : 'warn-text'}`}>{journal.discardNote}</p>
            {button}
          </details>
        </>
      ) : (
        <>
          <p className={`small ${journal.canDiscard ? 'muted' : 'warn-text'}`}>{journal.canDiscard ? `"기록만 버리기": ${journal.discardNote}` : journal.discardNote}</p>
          {button}
        </>
      )}
    </div>
  )
}
