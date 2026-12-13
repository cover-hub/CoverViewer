// 내 영상의 정렬 막대: 순서 단추들과 오름/내림 단추 (작품 탭·폴더별·품번 없음이 같이 쓴다). 순서·방향 계산은 sortView.ts.
import { dirLabel, dirTitle, type SortDir } from '../sortView'

export function SortBar<S extends string>({
  options,
  sort,
  dir,
  onSort,
  onDir,
}: {
  options: readonly (readonly [S, string])[]
  sort: S
  dir: SortDir
  onSort(s: S): void
  onDir(): void
}) {
  return (
    <>
      <div className="seg-group sub">
        {options.map(([s, label]) => (
          <button key={s} className={sort === s ? 'on' : ''} onClick={() => onSort(s)}>
            {label}
          </button>
        ))}
      </div>
      <button className="btn small ghost" title={dirTitle(dir)} onClick={onDir}>
        {dirLabel(dir)}
      </button>
    </>
  )
}
