// 품번 이름으로 바꾸기의 화면 쪽 (codeNameView.ts, 순수 모듈): 확인 글·알림 글, 확인 흐름(정확히 true일 때만 다음으로, qBittorrent 추가 확인),
// 묶음째 되돌리기 목록.
import { describe, expect, it } from 'vitest'
import type { CodeNamePlan, CodeNameRequest, RenameEntry } from '@shared/videoTypes'
import {
  codeNameBatches,
  codeNameNoneText,
  codeNamePlanText,
  codeNameRowsText,
  codeNameSummary,
  codeNameTorrentText,
  runCodeNameFlow,
  undoBatchSummary,
  undoBatchText,
} from '../../src/renderer/src/codeNameView'

const PLAN: CodeNamePlan = {
  token: 'a'.repeat(20),
  label: 'My Book (E:) › 배우',
  total: 30,
  count: 12,
  more: 3,
  torrent: 2,
  subs: 4,
  examples: [{ from: 'site.com@miae092fhd ㅁㅁ.mp4', to: 'MIAE-092 ㅁㅁ.mp4' }],
  skipped: [
    { reason: 'nocode', count: 10, examples: ['a.mp4', 'b.mp4'] },
    { reason: 'exists', count: 1, examples: ['site800.com@SSIS-001.mp4'] },
  ],
  rows: [],
}

function flow(answers: boolean[], plan: CodeNamePlan = PLAN, qbitConfirm = true) {
  const asked: string[] = []
  const sent: CodeNameRequest[] = []
  const toasts: string[] = []
  const done = runCodeNameFlow(
    { root: 'r1', rel: '배우' },
    {
      qbitConfirm,
      plan: async () => plan,
      confirm: async (text) => {
        asked.push(text)
        return answers.shift() ?? false
      },
      run: async (req) => {
        sent.push(req)
        return { batch: 'b1', renamed: 12, subs: 4, failed: [], warnings: [] }
      },
      toast: (t) => toasts.push(t),
    },
  )
  return { done, asked, sent, toasts }
}

describe('품번 이름으로 바꾸기 (화면)', () => {
  it('확인 글: 바꿀 수·대상·예·지키는 것·덮어쓰지 않음·되돌리기·한 번의 수·추가 확인·건너뛰는 까닭', () => {
    const text = codeNamePlanText(PLAN)
    expect(text).toContain('"My Book (E:) › 배우" 안의 영상 12개의 이름을 정식 품번으로 바꿀까요? (하위 폴더 포함, 대상 영상 30개)')
    expect(text).toContain('  site.com@miae092fhd ㅁㅁ.mp4 → MIAE-092 ㅁㅁ.mp4')
    expect(text).toContain('  … 외 11개')
    expect(text).toContain('평점 ㅁ(원래 자리)·분할 표시(cd1·cd2)·확장자는 그대로')
    expect(text).toContain('판본 꼬리표(UC·LTX·자막·-C·4K)')
    expect(text).toContain('같은 이름 자막 4개도 함께 바꿉니다')
    expect(text).toContain('덮어쓰지 않고 건너뜁니다')
    expect(text).toContain('남은 3개는 끝난 뒤 다시 누르면')
    expect(text).toContain('qBittorrent 저장 폴더의 파일 2개는 다음에 한 번 더 묻습니다')
    expect(text).toContain('바꾸지 않고 그대로 두는 것 11개:')
    expect(text).toContain('  · 품번 없음 10개 (예: a.mp4, b.mp4)')
    expect(text).toContain('  · 같은 이름의 파일이 이미 있음 1개 (예: site800.com@SSIS-001.mp4)')
    // 설정을 끄면 추가 확인 안내를 넣지 않는다
    expect(codeNamePlanText(PLAN, false)).not.toContain('한 번 더 묻습니다')
    expect(codeNameNoneText({ ...PLAN, count: 0 })).toBe('My Book (E:) › 배우: 품번 이름으로 바꿀 영상이 없습니다 (품번 없음 10개, 같은 이름의 파일이 이미 있음 1개)')
    expect(codeNameTorrentText(2)).toContain('취소하면 이번 작업 전체를 중단합니다')
  })

  it('전체 목록은 이번 대상·다음 묶음·건너뛰는 까닭을 폴더와 함께 보인다', () => {
    const rows: CodeNamePlan['rows'] = [
      { place: '영상 › A', from: 'ssis001.mp4', to: 'SSIS-001.mp4', reason: null },
      { place: '영상 › B', from: 'ssis002.mp4', to: 'SSIS-002.mp4', reason: null, later: true },
      { place: '영상 › C', from: 'clip.mp4', to: null, reason: 'nocode' },
    ]
    expect(codeNameRowsText({ ...PLAN, rows })).toBe(
      '[영상 › A]\nssis001.mp4\n  이번에 바꿈 → SSIS-001.mp4\n\n[영상 › B]\nssis002.mp4\n  다음 묶음 → SSIS-002.mp4\n\n[영상 › C]\nclip.mp4\n  그대로 — 품번 없음',
    )
  })

  it('확인을 모두 받은 때만 보낸다: 화면은 대상·계획 표시·추가 확인만 보낸다', async () => {
    const ok = flow([true, true])
    expect(await ok.done).toBe(true)
    expect(ok.asked).toHaveLength(2)
    expect(ok.asked[1]).toBe(codeNameTorrentText(2))
    expect(ok.sent).toEqual([{ target: { root: 'r1', rel: '배우' }, token: PLAN.token, torrentOk: true }])
    expect(ok.toasts[0]).toBe('품번 이름으로 바꿨습니다: 영상 12개, 자막 4개 (되돌리기 기록에서 되돌릴 수 있습니다)')

    // 첫 확인 취소 · 추가 확인 취소는 아무것도 보내지 않는다
    for (const answers of [[false], [true, false]]) {
      const f = flow(answers)
      expect(await f.done).toBe(false)
      expect(f.sent).toEqual([])
    }
    // 저장 폴더의 파일이 없으면 추가 확인 없이
    const plain = flow([true], { ...PLAN, torrent: 0 })
    expect(await plain.done).toBe(true)
    expect(plain.asked).toHaveLength(1)
    expect(plain.sent[0].torrentOk).toBe(false)
    // 설정을 끄면 추가 확인을 묻지 않고, 승인(torrentOk)으로 보내지도 않는다 (main이 설정을 직접 읽는다)
    const off = flow([true], PLAN, false)
    expect(await off.done).toBe(true)
    expect(off.asked).toHaveLength(1)
    expect(off.sent[0].torrentOk).toBe(false)
    // 바꿀 것이 없으면 묻지 않는다
    const none = flow([true], { ...PLAN, count: 0 })
    expect(await none.done).toBe(false)
    expect(none.asked).toEqual([])
    expect(none.toasts[0]).toContain('바꿀 영상이 없습니다')
  })

  it('결과 알림과 묶음째 되돌리기', () => {
    expect(
      codeNameSummary({
        batch: 'b',
        renamed: 0,
        subs: 0,
        failed: [
          { name: 'a.mp4', reason: '이유' },
          { name: 'b.mp4', reason: '이유' },
        ],
        warnings: [],
      }),
    ).toBe('이름을 바꾼 영상이 없습니다 · 그대로 둔 것 2개: a.mp4 — 이유 외 1개')
    const e = (id: string, batch: string | undefined, at: number, extra: Partial<RenameEntry> = {}): RenameEntry => ({
      id,
      root: 'r1',
      from: 'a',
      to: 'b',
      subs: [],
      at,
      undone: false,
      batch,
      ...extra,
    })
    const batches = codeNameBatches([
      e('1', 'x', 30),
      e('2', 'x', 31, { undone: true }),
      e('3', undefined, 20),
      e('4', 'y', 10, { moved: true }),
      e('5', 'z', 5, { kind: 'rating' }),
    ])
    expect(batches).toEqual([
      { batch: 'x', at: 31, count: 2, undoable: 1 },
      { batch: 'y', at: 10, count: 1, undoable: 0 },
    ])
    expect(undoBatchText(batches[0])).toContain('한 번에 바꾼 2개 중 1개를 원래 이름으로 되돌릴까요?')
    expect(undoBatchSummary({ undone: 3, failed: [] })).toBe('원래 이름으로 되돌렸습니다: 3개')
  })
})
