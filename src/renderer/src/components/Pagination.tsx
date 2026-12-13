import { useState } from 'react'

/** 목록 머리말의 작은 쪽 이동: 보일지, "현재/전체" 글, 이전·다음을 누를 수 있는지 (아래 Pagination과 같은 끝 규칙) */
export function pageStep(page: number, pages: number, hasMore = false): { shown: boolean; text: string; prev: boolean; next: boolean } {
  const known = Math.max(pages, page)
  const limit = hasMore ? known + 1 : known
  return { shown: known > 1 || hasMore, text: `${page.toLocaleString()} / ${known.toLocaleString()}${hasMore ? '+' : ''}쪽`, prev: page > 1, next: page < limit }
}

/** 목록 위 머리말에 두는 작은 쪽 이동 (긴 쪽을 끝까지 내리지 않고 넘긴다). 아래의 Pagination은 그대로 둔다 */
export function PageStep({ page, pages, onPage, hasMore = false }: { page: number; pages: number; onPage(p: number): void; hasMore?: boolean }) {
  const s = pageStep(page, pages, hasMore)
  if (!s.shown) return null
  return (
    <nav className="page-step" aria-label="쪽 이동">
      <button className="btn small" disabled={!s.prev} onClick={() => onPage(page - 1)} title="이전 쪽">
        이전
      </button>
      <span className="muted small">{s.text}</span>
      <button className="btn small" disabled={!s.next} onClick={() => onPage(page + 1)} title="다음 쪽">
        다음
      </button>
    </nav>
  )
}

/**
 * 쪽 이동. hasMore면 끝을 아직 모르는 목록이라(쪽수 조건 검색) 마지막 쪽 너머로도 "다음"을 누를 수 있다.
 */
export function Pagination({ page, pages, onPage, hasMore = false }: { page: number; pages: number; onPage(p: number): void; hasMore?: boolean }) {
  const [jump, setJump] = useState('')
  const known = Math.max(pages, page)
  if (known <= 1 && !hasMore) return null
  const nums: (number | '…')[] = []
  const win = 2
  nums.push(1)
  if (page - win > 2) nums.push('…')
  for (let i = Math.max(2, page - win); i <= Math.min(known - 1, page + win); i++) nums.push(i)
  if (page + win < known - 1) nums.push('…')
  if (known > 1) nums.push(known)
  const limit = hasMore ? known + 1 : known

  return (
    <nav className="pagination">
      <button className="btn small" disabled={page <= 1} onClick={() => onPage(page - 1)}>
        이전
      </button>
      {nums.map((n, i) =>
        n === '…' ? (
          <span key={`e${i}`} className="muted">
            …
          </span>
        ) : (
          <button key={n} className={`btn small${n === page ? ' primary' : ''}`} onClick={() => onPage(n)}>
            {n}
          </button>
        ),
      )}
      {hasMore && (
        <span className="muted" title="끝을 아직 모릅니다">
          …
        </span>
      )}
      <button className="btn small" disabled={page >= limit} onClick={() => onPage(page + 1)}>
        다음
      </button>
      <form
        className="jump"
        onSubmit={(e) => {
          e.preventDefault()
          const n = Number(jump)
          if (n >= 1 && n <= limit) onPage(n)
          setJump('')
        }}
      >
        <input value={jump} onChange={(e) => setJump(e.target.value.replace(/\D/g, ''))} placeholder="쪽" />
      </form>
    </nav>
  )
}
