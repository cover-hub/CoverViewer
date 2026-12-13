import { useState } from 'react'
import type { PersonKind } from '@shared/types'
import { useApp } from '../store'

/**
 * 한글 이름 고치기. 고친 이름은 data\names-ko.json에 저장되고 그 이름으로도 검색된다.
 * 비우거나 "자동 이름으로"를 누르면 가나로 만든 이름으로 돌아간다.
 */
export function NameEditor({ kind, id, auto, original, onClose }: { kind: PersonKind; id: number; auto: string | null; original: string; onClose(): void }) {
  const { names, setName, toast } = useApp()
  const mine = names.get(`${kind}:${id}`) ?? null
  const [value, setValue] = useState(mine ?? auto ?? '')

  const save = async (name: string | null) => {
    await setName(kind, id, name)
    toast(name ? `"${name}"(으)로 고쳤습니다` : '자동 이름으로 되돌렸습니다')
    onClose()
  }

  return (
    <form
      className="name-edit"
      onClick={(e) => e.stopPropagation()}
      onSubmit={(e) => {
        e.preventDefault()
        const v = value.trim()
        void save(v && v !== auto ? v : null)
      }}
    >
      <div className="name-edit-row">
        <input autoFocus value={value} maxLength={100} placeholder="한글 이름" onChange={(e) => setValue(e.target.value)} onKeyDown={(e) => e.key === 'Escape' && onClose()} />
        <button className="btn small primary" type="submit">
          저장
        </button>
        {mine && (
          <button className="btn small" type="button" onClick={() => void save(null)}>
            자동 이름으로
          </button>
        )}
        <button className="btn small ghost" type="button" onClick={onClose}>
          취소
        </button>
      </div>
      <span className="muted small">
        {original}
        {auto ? ` · 자동: ${auto}` : ''} · 고친 이름으로도 검색됩니다
      </span>
    </form>
  )
}
