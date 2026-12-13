// 품번 주소 버튼: 설정에 넣은 주소 틀마다 "이 품번을 그 사이트에서 열기" 버튼. 누르면 기본 브라우저로 열기만 한다 (앱은 그 사이트에 요청하지 않는다).
// 주소는 main이 설정의 틀과 품번으로 만든다 (화면은 몇 번째 틀인지와 품번만 보낸다).
import { useEffect, useRef, useState } from 'react'
import { codeUrlLabel } from '@shared/codeUrl'
import { useApp } from '../store'
import { errMsg } from '../util'
import { Icon } from './Icon'

function useOpenCodeUrl(code: string) {
  const { toast } = useApp()
  return async (index: number) => {
    try {
      if (!(await window.api.app.openCodeUrl(index, code))) toast('주소를 만들지 못했습니다. 설정의 품번 주소를 확인해 주세요')
    } catch (e) {
      toast(`열지 못했습니다: ${errMsg(e)}`)
    }
  }
}

/** 카드의 아이콘 버튼. 주소 틀이 하나면 바로 열고, 여럿이면 작은 목록에서 고른다 */
export function CodeLinkIcon({ code }: { code: string }) {
  const { settings } = useApp()
  const urls = settings.codeUrls
  const open = useOpenCodeUrl(code)
  const [menu, setMenu] = useState(false)
  const box = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!menu) return
    const off = (e: PointerEvent) => {
      if (!box.current?.contains(e.target as Node)) setMenu(false)
    }
    document.addEventListener('pointerdown', off, true)
    return () => document.removeEventListener('pointerdown', off, true)
  }, [menu])
  if (!urls.length) return null
  return (
    <div className="code-link" ref={box}>
      <button
        className={`icon-btn${menu ? ' on' : ''}`}
        title={urls.length === 1 ? `${codeUrlLabel(urls[0])}에서 ${code} 열기 (기본 브라우저)` : `${code}를 주소 버튼으로 열기 (기본 브라우저)`}
        onClick={() => (urls.length === 1 ? void open(0) : setMenu((v) => !v))}
      >
        <Icon name="external" size={17} />
      </button>
      {menu && (
        <div className="code-link-menu">
          {urls.map((u, i) => (
            <button
              key={u}
              className="btn small"
              title={`${code}를 ${codeUrlLabel(u)}에서 열기`}
              onClick={() => {
                setMenu(false)
                void open(i)
              }}
            >
              {codeUrlLabel(u)}
            </button>
          ))}
        </div>
      )}
    </div>
  )
}

/** 뷰어의 버튼들: 주소 틀마다 하나 (이름은 주소의 사이트 이름) */
export function CodeLinkButtons({ code }: { code: string }) {
  const { settings } = useApp()
  const open = useOpenCodeUrl(code)
  return (
    <>
      {settings.codeUrls.map((u, i) => (
        <button key={u} className="btn small" title={`${code}를 ${codeUrlLabel(u)}에서 열기 (기본 브라우저)`} onClick={() => void open(i)}>
          <Icon name="external" size={15} /> {codeUrlLabel(u)}
        </button>
      ))}
    </>
  )
}
