// 쪽 단위 목록을 뷰어에 고정한다. 화면의 정렬·조건은 연 시점 그대로 쓰며 표지는 여기서 받지 않는다.
import type { WorkSummary } from '@shared/types'
import { emptySummary } from './videoFormat'
import type { PageSpan } from './viewerLogic'

export interface GridPaging {
  key: string
  page: number
  pages: number
  load(page: number): Promise<WorkSummary[]>
  onClose?(page: number): boolean | void
}

/** 끝에 닿으면 작품 요약만 이어 붙인다. 표지·번역 요청은 뷰어의 기존 범위를 따른다. */
export interface ViewerPaging extends PageSpan {
  /** 늦게 온 응답을 다른 목록에 붙이지 않게 구별한다. */
  key: string
  load(page: number): Promise<WorkSummary[]>
  /** 쪽 경계의 중복 품번을 빼도 작품이 처음 들어온 쪽을 기억한다. */
  pageByCode: ReadonlyMap<string, number>
  /** 닫으면 뒤 목록이 보던 쪽을 따른다. 라우터의 쪽을 바꿨으면 true. */
  onClose?(page: number): boolean | void
}

export function toViewerPaging(p: GridPaging, items: WorkSummary[]): ViewerPaging {
  return { key: p.key, first: p.page, last: p.page, pages: p.pages, load: p.load, pageByCode: new Map(items.map((item) => [item.code, p.page])), onClose: p.onClose }
}

/** byCodes 응답 순서나 데이터 밖 품번 때문에 원래 목록의 순서·개수가 달라지지 않게 한다. */
export function orderedWorks(codes: readonly string[], found: readonly WorkSummary[]): WorkSummary[] {
  const byCode = new Map(found.map((w) => [w.code, w]))
  return codes.map((c) => byCode.get(c) ?? emptySummary(c))
}

/** 이미 정렬·거르기를 마친 품번 목록. 다음 쪽의 요약만 읽고 지금 쪽은 바꾸지 않는다. */
export function codePaging(
  codes: readonly string[],
  perPage: number,
  page: number,
  load: (codes: string[]) => Promise<WorkSummary[]>,
  onClose: (page: number) => void,
): GridPaging {
  const snapshot = [...codes]
  return {
    key: JSON.stringify(['codes', perPage, snapshot]),
    page,
    pages: Math.max(1, Math.ceil(snapshot.length / perPage)),
    load: async (p) => {
      const slice = snapshot.slice((p - 1) * perPage, p * perPage)
      return orderedWorks(slice, await load(slice))
    },
    onClose,
  }
}

/** 팔로우 소식은 화면의 묶음 순서대로 잇고 여러 묶음에 겹친 작품은 한 번만 본다. */
export function followViewerItems(groups: readonly { items: WorkSummary[] }[]): WorkSummary[] {
  return [...new Map(groups.flatMap((g) => g.items).map((w) => [w.code, w])).values()]
}

/** 현재 작품 둘레 구간을 가운데 쪽으로 두고, 양옆은 같은 크기의 구간으로 읽는다. */
export function datedPaging(total: number, offset: number, length: number): { page: number; pages: number; range(page: number): { offset: number; limit: number } } | null {
  if (!length || total <= length) return null
  const before = Math.ceil(offset / length)
  const after = Math.ceil((total - offset - length) / length)
  return {
    page: before + 1,
    pages: before + 1 + after,
    range: (p) => {
      const start = offset + (p - before - 1) * length
      const from = Math.max(0, start)
      return { offset: from, limit: Math.max(0, Math.min(total, start + length) - from) }
    },
  }
}
