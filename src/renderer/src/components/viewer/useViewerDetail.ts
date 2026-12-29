import { useEffect, useRef, useState } from 'react'
import type { WorkDetail } from '@shared/types'
import { clearDetailCache, loadDetail } from '../../store'
import { errMsg } from '../../util'

const MOVED = '작품 데이터가 새로 바뀌어 작품 번호가 달라졌습니다. 다시 찾습니다'

/**
 * 늦게 도착한 다른 작품의 정보는 버리고, 실패한 작품은 그 자리에서 다시 읽는다.
 * 품번이 다른 정보가 오면 작품 데이터가 바뀌어 번호가 밀린 것이라 쓰지 않고, 뷰어의 번호를 다시 찾게 한 뒤(relocate) 한 번 더 읽는다.
 */
export function useViewerDetail(id: number | null, code: string, relocate: () => Promise<void>) {
  const key = `${id}:${code}`
  const [attempt, retryDetail] = useState(0)
  const [result, setResult] = useState<{ key: string; attempt: number; detail: WorkDetail | null; error: string | null; moved?: boolean } | null>(null)
  useEffect(() => {
    if (id === null) return
    let alive = true
    loadDetail(id).then(
      (detail) => {
        if (!alive) return
        if (detail && detail.code !== code) setResult({ key, attempt, detail: null, error: MOVED, moved: true })
        else setResult({ key, attempt, detail, error: detail ? null : '작품 정보를 찾지 못했습니다' })
      },
      (e) => alive && setResult({ key, attempt, detail: null, error: errMsg(e) }),
    )
    return () => {
      alive = false
    }
  }, [id, code, key, attempt])
  const current = result?.key === key && result.attempt === attempt ? result : null
  const moved = !!current?.moved
  /** 저절로 다시 찾는 것은 같은 번호에 한 번만 (다시 찾아도 같은 답이면 되풀이하지 않는다) */
  const relocated = useRef<string | null>(null)
  useEffect(() => {
    if (!moved || relocated.current === key) return
    relocated.current = key
    let alive = true
    clearDetailCache()
    relocate().then(
      () => alive && retryDetail((n) => n + 1),
      () => {
        // 다시 시도 단추로 또 찾을 수 있게 둔다
        if (relocated.current === key) relocated.current = null
      },
    )
    return () => {
      alive = false
    }
  }, [moved, key, relocate])
  return { detail: current?.detail ?? null, detailError: current?.error ?? null, detailLoading: id !== null && !current, retryDetail }
}
