// 화면 한 장의 그리기 오류를 잡아 빈 창 대신 짧은 안내와 "다시 시도"를 보인다. 오류가 없으면 children만 그린다 (DOM 그대로).
import { Component, type ErrorInfo, type ReactNode } from 'react'
import { errMsg } from '../util'

interface State {
  error: unknown
  failed: boolean
}

export class ErrorBoundary extends Component<{ children: ReactNode }, State> {
  state: State = { error: null, failed: false }

  static getDerivedStateFromError(error: unknown): State {
    return { error, failed: true }
  }

  componentDidCatch(error: unknown, info: ErrorInfo): void {
    console.error('화면 오류', error, info.componentStack)
  }

  render(): ReactNode {
    if (!this.state.failed) return this.props.children
    return (
      <div className="empty">
        <p>이 화면을 그리다 오류가 났습니다.</p>
        <p className="muted small">{errMsg(this.state.error)}</p>
        <button className="btn small" onClick={() => this.setState({ error: null, failed: false })}>
          다시 시도
        </button>
      </div>
    )
  }
}
