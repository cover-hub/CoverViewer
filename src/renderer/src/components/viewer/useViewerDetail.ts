import { useEffect, useState } from 'react'
import type { WorkDetail } from '@shared/types'
import { loadDetail } from '../../store'
import { errMsg } from '../../util'

/** 늦게 도착한 다른 작품의 정보는 버리고, 실패한 작품은 그 자리에서 다시 읽는다. */
export function useViewerDetail(id: number | null, code: string) {
  const key = `${id}:${code}`
  const [attempt, retryDetail] = useState(0)
  const [result, setResult] = useState<{ key: string; attempt: number; detail: WorkDetail | null; error: string | null } | null>(null)
  useEffect(() => {
    if (id === null) return
    let alive = true
    loadDetail(id).then(
      (detail) => alive && setResult({ key, attempt, detail, error: detail ? null : '작품 정보를 찾지 못했습니다' }),
      (e) => alive && setResult({ key, attempt, detail: null, error: errMsg(e) }),
    )
    return () => {
      alive = false
    }
  }, [id, key, attempt])
  const current = result?.key === key && result.attempt === attempt ? result : null
  return { detail: current?.detail ?? null, detailError: current?.error ?? null, detailLoading: id !== null && !current, retryDetail }
}
