// "지금 달"을 상태로 갖는 훅. 앱을 켜 둔 채 달이 바뀌면 값이 바뀌어 useMemo가 다시 계산한다.
import { useEffect, useState } from 'react'
import { monthStartOf, nextWait } from './videoStatsView'

/** 이번 달 1일 0시(ms). 달이 바뀔 때만 값이 바뀐다 */
export function useMonthStart(): number {
  const [start, setStart] = useState(() => monthStartOf(new Date()))
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined
    // 값이 같으면 setState가 다시 그리지 않는다
    const sync = () => setStart(monthStartOf(new Date()))
    const arm = () => {
      clearTimeout(timer)
      timer = setTimeout(
        () => {
          sync()
          arm()
        },
        nextWait(new Date()) + 50,
      )
    }
    // 절전·창 숨김 뒤에는 타이머가 늦을 수 있어 다시 보일 때 확인한다
    const onVisible = () => {
      if (document.visibilityState !== 'visible') return
      sync()
      arm()
    }
    arm()
    document.addEventListener('visibilitychange', onVisible)
    window.addEventListener('focus', onVisible)
    return () => {
      clearTimeout(timer)
      document.removeEventListener('visibilitychange', onVisible)
      window.removeEventListener('focus', onVisible)
    }
  }, [])
  return start
}
