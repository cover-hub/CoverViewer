import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { App } from './App'
import './styles/index.css'

// 파일이나 주소를 창에 끌어다 놓으면 브라우저가 그 파일로 이동해 버린다. 앱은 놓기를 받지 않으므로 막는다.
// 입력칸 안에서 글자를 끌어 옮기는 것은 그대로 둔다 (파일은 입력칸 위에서도 막는다).
const blockDrop = (e: DragEvent) => {
  const hasFiles = e.dataTransfer?.types.includes('Files')
  if (!hasFiles && e.target instanceof Element && e.target.closest('input, textarea, [contenteditable]')) return
  e.preventDefault()
}
document.addEventListener('dragover', blockDrop)
document.addEventListener('drop', blockDrop)

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
