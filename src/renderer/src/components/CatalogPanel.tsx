import { useState } from 'react'
import { DUMPS_PAGE } from '@shared/dumps'
import type { CatalogJob } from '@shared/types'
import { useApp } from '../store'
import { errMsg, formatBytes } from '../util'
import { Icon } from './Icon'

const PHASE_LABEL: Record<CatalogJob['phase'], string> = {
  check: '확인',
  download: '받기',
  import: '읽기',
  index: '정리',
  swap: '교체',
  done: '완료',
  error: '실패',
  canceled: '취소',
}

export function jobBusy(job: CatalogJob | null | undefined): boolean {
  return !!job && !['done', 'error', 'canceled'].includes(job.phase)
}

function percent(job: CatalogJob): number | null {
  if (!job.total) return null
  return Math.min(100, Math.round((job.bytes / job.total) * 100))
}

export function JobProgress({ job }: { job: CatalogJob }) {
  const busy = jobBusy(job)
  const pct = percent(job)
  return (
    <div className={`job job-${job.phase}`}>
      <div className="job-line">
        <span className="job-phase">{PHASE_LABEL[job.phase]}</span>
        <span className="job-msg">{job.message}</span>
        {busy && pct !== null && <span className="muted small">{pct}%</span>}
        {busy && job.phase === 'download' && job.total > 0 && (
          <span className="muted small">
            {formatBytes(job.bytes)} / {formatBytes(job.total)}
          </span>
        )}
        {busy && job.phase !== 'swap' && (
          <button className="btn small" onClick={() => window.api.catalog.cancel()}>
            취소
          </button>
        )}
      </div>
      {busy && (
        <div className={`progress${pct === null ? ' indeterminate' : ''}`}>
          <div style={{ width: pct === null ? '35%' : `${pct}%` }} />
        </div>
      )}
    </div>
  )
}

/** 사이트가 앱의 요청을 거부했을 때(403): 브라우저로 받아 파일로 넣는 길 */
export function BrowserDownloadHint() {
  const { catalog } = useApp()
  const actions = useCatalogActions()
  if (catalog?.checkFailed !== 'blocked') return null
  const busy = jobBusy(catalog.job)
  return (
    <div className="notice">
      <Icon name="database" size={16} /> 사이트가 앱의 요청을 막고 있습니다. 브라우저에서 맨 위(최신) 파일을 받은 뒤, 압축을 풀지 말고 그대로 가져오세요.
      <button className="btn small primary" title={DUMPS_PAGE} onClick={() => window.api.app.openExternal(DUMPS_PAGE)}>
        1. 브라우저에서 받기
      </button>
      <button className="btn small" disabled={busy} onClick={() => actions.importFile()}>
        2. 받은 파일 가져오기
      </button>
    </div>
  )
}

function useCatalogActions() {
  const { toast } = useApp()
  const run = (fn: () => Promise<void>) => fn().catch((e) => toast(errMsg(e)))
  return {
    update: (force = false) => run(() => window.api.catalog.update(force)),
    importFile: () => run(() => window.api.catalog.importFile()),
    check: () => run(() => window.api.catalog.check()),
  }
}

/** 작품 데이터가 없을 때 첫 화면 안내 (compact면 한 줄) */
export function CatalogSetup({ compact = false }: { compact?: boolean }) {
  const { catalog } = useApp()
  const actions = useCatalogActions()
  const job = catalog?.job ?? null
  const busy = jobBusy(job)
  if (compact)
    return (
      <>
        <div className="notice">
          <Icon name="database" size={16} /> 작품 데이터가 없어 품번 검색만 됩니다.
          <button className="btn small primary" disabled={busy} onClick={() => actions.update()}>
            데이터 받기
          </button>
          {job && <JobProgress job={job} />}
        </div>
        <BrowserDownloadHint />
      </>
    )
  return (
    <section className="setup">
      <Icon name="database" size={40} />
      <h2>작품 데이터를 받아 주세요</h2>
      <p>
        r18.dev가 매주 공개하는 FANZA 작품 데이터를 한 번 받아 PC에 넣습니다. 그 뒤로 배우·제목·장르·제작사 검색은 <b>인터넷 요청 없이 PC 안에서</b> 합니다.
      </p>
      <ul className="setup-facts">
        <li>받는 파일: r18.dev 공개 덤프 1개 ({catalog?.latest?.sizeText ?? '약 260MB'}, CC0)</li>
        <li>사이트를 한 쪽씩 긁어 오지 않고, 사이트가 프로그램용으로 공개한 파일을 한 번만 받습니다</li>
        <li>넣는 데 1~2분, 디스크 약 1.1GB</li>
      </ul>
      <div className="row-btns">
        <button className="btn big primary" disabled={busy} onClick={() => actions.update()}>
          <Icon name="download" size={18} /> 데이터 받기
        </button>
        <button className="btn big" disabled={busy} onClick={() => actions.importFile()} title="r18dotdev_dump_날짜.sql.gz 파일">
          <Icon name="folder" size={18} /> 이미 받은 파일 선택
        </button>
      </div>
      {job && <JobProgress job={job} />}
      <BrowserDownloadHint />
      <p className="muted small">품번은 데이터 없이도 바로 됩니다: SSIS-001 · SSIS-001~050 · 품번 목록 붙여 넣기</p>
    </section>
  )
}

export function UpdateBanner() {
  const { catalog } = useApp()
  const actions = useCatalogActions()
  const [hidden, setHidden] = useState(false)
  if (hidden || !catalog?.latest?.date) return null
  const job = catalog.job
  return (
    <div className="notice">
      <Icon name="database" size={16} /> 새 작품 데이터가 있습니다 ({catalog.latest.date}, 지금 {catalog.dumpDate}).
      <button className="btn small primary" disabled={jobBusy(job)} onClick={() => actions.update()}>
        업데이트
      </button>
      <button className="btn small ghost" onClick={() => setHidden(true)}>
        나중에
      </button>
      {job && jobBusy(job) && <JobProgress job={job} />}
    </div>
  )
}

export { useCatalogActions }
