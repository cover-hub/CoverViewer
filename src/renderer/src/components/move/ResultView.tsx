// 옮기기 창: 옮긴(되돌린) 결과 (MoveDialog).
import type { MoveResult } from '@shared/videoTypes'

export function ResultView({ result: r, undo, where }: { result: MoveResult; undo: boolean; where: string | null }) {
  const verb = undo ? '원래 폴더로 되돌렸습니다' : '옮겼습니다'
  return (
    <div className="move-result">
      <p>
        {r.moved ? (
          <>
            <b>{r.moved.toLocaleString()}개</b>를 {where ? `${where}(으)로 ` : ''}
            {verb}
            {r.copied > 0 && ` (다른 드라이브 ${r.copied}개: 복사하고 끝까지 비교한 뒤 원본을 지웠습니다)`}
          </>
        ) : (
          `${undo ? '되돌린' : '옮긴'} 파일이 없습니다`
        )}
      </p>
      {r.cancelled > 0 && <p className="muted">취소해서 {r.cancelled}개는 옮기지 않았습니다 (원본은 그대로, 복사하던 것은 복사본만 지웠습니다).</p>}
      {r.failed.length > 0 && (
        <>
          <p className="warn-text">옮기지 않은 것 {r.failed.length}개:</p>
          <ul>
            {r.failed.map((f, i) => (
              <li key={i}>
                {f.name} — {f.reason}
              </li>
            ))}
          </ul>
        </>
      )}
      {r.warnings.length > 0 && (
        <>
          <p className="muted">알릴 것:</p>
          <ul>
            {r.warnings.map((w, i) => (
              <li key={i}>{w}</li>
            ))}
          </ul>
        </>
      )}
    </div>
  )
}
