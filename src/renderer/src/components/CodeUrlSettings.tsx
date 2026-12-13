// 설정 › 품번 주소 버튼: 소유자가 주소 틀을 직접 넣는다 (한 줄에 하나, {code} 자리에 품번). 앱에 들어 있는 주소는 없다.
import { CODE_URL_MAX, parseCodeUrlLines } from '@shared/codeUrl'
import { useApp } from '../store'
import { useTabScope, useTabValue } from '../tabState'

export function CodeUrlSection() {
  const { settings: s, updateSettings: set } = useApp()
  const saved = s.codeUrls.join('\n')
  // 입력 중인 글은 이 칸이 들고 있고, 칸을 벗어날 때(쓸 수 있을 때만) 저장한다
  const [draft, setDraft] = useTabValue<string | null>(useTabScope(), 'codeUrlsDraft', null, (v) => (typeof v === 'string' ? v : null))
  const text = draft ?? saved
  const parsed = parseCodeUrlLines(text)
  const invalid = parsed.bad.length > 0 || parsed.tooMany
  return (
    <section className="card-box">
      <h3>품번 주소 버튼</h3>
      <div className="row">
        <label>주소 틀</label>
        <div className="row-value column grow">
          <textarea
            className="grow-input"
            rows={3}
            spellCheck={false}
            value={text}
            placeholder={'한 줄에 하나 · 예: https://example.invalid/search?q={code}'}
            onChange={(e) => setDraft(e.target.value)}
            onBlur={() => {
              if (draft === null) return
              if (!invalid) {
                if (parsed.urls.join('\n') !== saved) void set({ codeUrls: parsed.urls })
                setDraft(null)
              }
            }}
          />
          {parsed.bad.length > 0 && (
            <span className="err small">
              {parsed.bad.join('·')}번째 줄을 쓸 수 없습니다: http(s)로 시작하고 {'{code}'}가 들어가야 하며, 사이트 이름 자리에는 {'{code}'}를 넣을 수 없습니다
            </span>
          )}
          {parsed.tooMany && <span className="err small">주소는 {CODE_URL_MAX}개까지 넣을 수 있습니다</span>}
          <span className="muted small">
            넣으면 카드(마우스를 올렸을 때)와 뷰어에 버튼이 생기고, 누르면 그 품번(예: SSIS-001)을 {'{code}'} 자리에 넣은 주소를 기본 브라우저로 엽니다. 주소는 직접 넣습니다 (앱에
            들어 있는 주소는 없습니다). 앱은 그 사이트에 요청하지 않고 브라우저로 열기만 합니다. 칸을 벗어나면 저장됩니다.
          </span>
        </div>
      </div>
    </section>
  )
}
