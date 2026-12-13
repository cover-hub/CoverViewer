import { useEffect, useRef, useState } from 'react'
import type { useViewerActions, ViewerPaging } from '../../store'
import { pageToLoad } from '../../viewerLogic'
import { errMsg } from '../../util'

export function useViewerPages(index: number, count: number, paging: ViewerPaging | null, mergeViewerPage: ReturnType<typeof useViewerActions>['mergeViewerPage']) {
  // 쪽을 넘는 뷰어: 쪽의 끝 작품에 닿으면 다음(이전) 쪽의 작품 정보를 불러 이어 붙인다. 표지는 미리 받지 않는다 (그 작품을 볼 때 받는다)
  const loading = useRef<{ id: string; promise: ReturnType<NonNullable<typeof paging>['load']> } | null>(null)
  const [failure, setFailure] = useState<{ id: string; message: string } | null>(null)
  const [pageRetry, retryPage] = useState(0)
  const need = paging ? pageToLoad(index, count, paging) : null
  const id = need && paging ? `${paging.key}:${need.dir}:${need.page}` : null
  useEffect(() => {
    if (!paging || !need || !id) return
    let alive = true
    setFailure(null)
    const promise = loading.current?.id === id ? loading.current.promise : paging.load(need.page)
    loading.current = { id, promise }
    promise
      .then((list) => {
        if (alive) mergeViewerPage(paging.key, need, list)
      })
      .catch((e) => {
        if (alive) setFailure({ id, message: `${need.dir === 'next' ? '다음' : '이전'} 쪽을 읽지 못했습니다: ${errMsg(e)}` })
      })
      .finally(() => {
        if (loading.current?.promise === promise) loading.current = null
      })
    return () => {
      alive = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [index, count, paging?.key, paging?.first, paging?.last, pageRetry])

  return { retryPage, pageError: failure?.id === id ? failure.message : null }
}
