import { useApp } from '../store'
import { Icon } from './Icon'

/** 이 쪽의 품번을 한 줄씩 클립보드로 복사하는 버튼 (추천 화면. 검색 화면의 쪽 버튼과 같은 글) */
export function CopyCodesButton({ codes }: { codes: string[] }) {
  const { toast } = useApp()
  return (
    <button
      className="btn small"
      disabled={!codes.length}
      title="이 쪽의 품번을 한 줄씩 복사"
      onClick={async () => {
        await window.api.app.copy(codes.join('\n'))
        toast(`품번 ${codes.length}개를 복사했습니다`)
      }}
    >
      <Icon name="copy" size={15} /> 이 쪽 품번 복사
    </button>
  )
}
