import { useEffect, useState } from 'react'
import type { SearchAlertStatus } from '@shared/searchAlerts'
import { errMsg } from './util'

/** 가려진 검색 화면은 알림이 바뀌어도 조회하지 않고 다시 보일 때 받는다. */
export function useSearchAlerts(active: boolean) {
  const [alerts, setAlerts] = useState<SearchAlertStatus[]>([])
  const [error, setError] = useState('')
  useEffect(() => {
    if (!active) return
    let seq = 0
    const load = () => {
      const current = ++seq
      window.api.savedSearches.alertStatus().then(
        (r) => {
          if (current === seq) {
            setAlerts(r)
            setError('')
          }
        },
        (e) => current === seq && setError(errMsg(e)),
      )
    }
    const off = window.api.savedSearches.onChanged(load)
    load()
    return () => {
      seq++
      off()
    }
  }, [active])
  return { alerts, setAlerts, error }
}
