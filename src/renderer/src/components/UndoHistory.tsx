// 되돌리기의 공통 입구. 기록 화면과 기존 옮긴 기록 창만 연다.
import { useRouter } from '../router'
import { openMoveLog } from './MoveDialog'
import { Icon } from './Icon'

export function UndoHistory() {
  const { replace } = useRouter()
  const links = [
    { label: '평점 기록', note: '파일 이름의 ㅁ을 바꾼 기록', open: () => replace({ name: 'videos', tab: 'review', record: 'rating' }) },
    {
      label: '이름 바꾸기 기록',
      note: '검수·직접 지정으로 품번을 고친 기록과 품번 이름으로 바꾼 기록 (묶음째 되돌리기 포함)',
      open: () => replace({ name: 'videos', tab: 'review', record: 'rename' }),
    },
    { label: '옮긴 기록', note: '한 번에 옮긴 묶음과 끊긴 옮기기 기록', open: openMoveLog },
    {
      label: '중복 정리 기록',
      note: '남긴 파일의 자리를 되돌리는 기록. 휴지통으로 보낸 파일은 윈도우 휴지통에서 복원합니다.',
      open: () => replace({ name: 'videos', tab: 'dups', record: 'dedupe' }),
    },
  ]
  return (
    <div>
      <p className="muted small">기록을 열어 내용을 확인한 뒤 기존 되돌리기 버튼으로 되돌립니다.</p>
      {links.map((link) => (
        <section className="root-card" key={link.label}>
          <div className="rc-head">
            <Icon name="history" size={20} />
            <strong>{link.label}</strong>
            <div className="spacer" />
            <button className="btn small" onClick={link.open}>
              {link.label} 보기
            </button>
          </div>
          <p className="muted small">{link.note}</p>
        </section>
      ))}
    </div>
  )
}
