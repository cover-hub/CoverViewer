// 고프레임 재생 (소유자 결정 2026-10-17, SVP는 쓰지 않는다): CoverViewer\tools\hfr의 mpv + VapourSynth + vs-mlrt(RIFE, TensorRT)로
// 30fps 안팎의 영상을 2배로 만들어 본다. 기본 재생(PotPlayer)은 그대로 두고, 이 재생만 따로 연 mpv 창에서 한다.
// 도구는 설치하지 않고 tools\hfr에 휴대용으로 둔다. 엔진·CUDA 캐시·임시 파일·mpv 로그도 그 폴더 안에만 쓴다 (%APPDATA%·%TEMP%에 남기지 않게).
// 모델은 RIFE v4.25다. v4.4·v4.6은 이 PC(TensorRT 10.16, RTX 50 계열)에서 fp16·fp32 모두 보간 프레임이 격자무늬로 깨졌다 (v4.10·v4.25·v4.25 lite는 정상, 2026-10-17).
// 모델을 바꾸면 보간 프레임을 그림으로 뽑아 원본과 비교한다 (속도만 재면 깨진 것을 놓친다).
// 측정(2026-10-17, RTX 5070 Ti, v4.25): 출력 1080p 약 200fps, 720p 430fps, SD 1,000fps, 4K는 1080p로 줄여 190fps. 엔진은 크기 칸마다 처음 한 번 약 50초.
import { spawn as nodeSpawn, type ChildProcess, type SpawnOptions } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'

export type SpawnFn = (command: string, args: string[], options: SpawnOptions) => ChildProcess

/** tools\hfr 안에서 쓰는 것 (모두 있어야 고프레임 재생을 보인다) */
export interface HfrPaths {
  dir: string
  mpv: string
  vsscript: string
}

/** 앱이 쓰는 보간 스크립트의 파일 이름 (tools\hfr 안, 재생할 때마다 같은 내용으로 맞춘다) */
export const HFR_SCRIPT_NAME = 'coverviewer.vpy'
/** 마지막 고프레임 재생의 mpv 로그 (재생마다 새로 쓴다) */
export const HFR_LOG_NAME = 'last-play.log'

/** 도구가 다 있으면 경로를, 하나라도 없으면 null (그때는 단추를 보이지 않는다) */
export function findHfr(dir: string): HfrPaths | null {
  const mpv = path.join(dir, 'mpv', 'mpv.exe')
  const vsscript = path.join(dir, 'vs', 'Lib', 'site-packages', 'vapoursynth', 'vsscript.dll')
  const need = [
    mpv,
    vsscript,
    path.join(dir, 'mlrt', 'vstrt.dll'),
    path.join(dir, 'mlrt', 'vsmlrt-cuda'),
    path.join(dir, 'mlrt', 'models', 'rife', 'rife_v4.4.onnx'),
    path.join(dir, 'scripts', 'vsmlrt.py'),
  ]
  return need.every((p) => fs.existsSync(p)) ? { dir, mpv, vsscript } : null
}

// mpv의 vapoursynth 필터가 video_in·container_fps를 넣어 준다. 40fps를 넘거나 fps를 모르면 그대로 보낸다.
// 크기를 세 칸으로 묶어 엔진을 세 개만 쓴다 (칸보다 작으면 여백을 붙였다가 잘라 낸다). 1920×1088보다 크면(4K 등) 먼저 줄인다.
// 장면이 바뀌는 곳은 섞지 않는다: 줄인 회색 화면의 평균 차이로 _SceneChangeNext를 붙인다 (VapourSynth에 misc 플러그인이 없다).
export const HFR_SCRIPT = `# CoverViewer 고프레임 재생 (mpv --vf=vapoursynth). 앱이 재생할 때마다 같은 내용으로 다시 쓴다. 고치려면 src/main/videos/hfr.ts를 고친다.
import os
import sys

HFR = os.environ.get('COVER_HFR_DIR') or os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HFR, 'scripts'))
_dll = os.add_dll_directory(os.path.join(HFR, 'mlrt', 'vsmlrt-cuda'))
import vapoursynth as vs

core = vs.core
if not hasattr(core, 'trt'):
    core.std.LoadPlugin(os.path.join(HFR, 'mlrt', 'vstrt.dll'))
import vsmlrt

BUCKETS = ((768, 512), (1280, 736), (1920, 1088))
SCENE_DIFF = 0.12


def scene_marks(src, rgb):
    small = core.resize.Bilinear(src, 160, 90, format=vs.GRAY8)
    stats = core.std.PlaneStats(small, small[1:] + small[-1])

    def mark(n, f):
        out = f[0].copy()
        out.props['_SceneChangeNext'] = 1 if f[1].props['PlaneStatsDiff'] > SCENE_DIFF else 0
        return out

    return core.std.ModifyFrame(rgb, [rgb, stats], mark)


def interpolate(clip):
    w, h = clip.width, clip.height
    if w > 1920 or h > 1088:
        s = min(1920 / w, 1088 / h)
        w, h = int(w * s) // 2 * 2, int(h * s) // 2 * 2
        clip = core.resize.Bicubic(clip, width=w, height=h)
    matrix = '709' if h >= 600 else '170m'
    bw, bh = next(b for b in BUCKETS if w <= b[0] and h <= b[1])
    rgb = core.resize.Bicubic(clip, format=vs.RGBH, matrix_in_s=matrix)
    rgb = core.std.AddBorders(rgb, right=bw - w, bottom=bh - h)
    rgb = scene_marks(clip, rgb)
    backend = vsmlrt.Backend.TRT(
        fp16=True, output_format=1, num_streams=2, use_cuda_graph=True, workspace=1024, engine_folder=os.path.join(HFR, 'engines')
    )
    out = vsmlrt.RIFE(rgb, multi=2, model=vsmlrt.RIFEModel.v4_25, backend=backend)
    out = core.std.CropAbs(out, width=w, height=h)
    return core.resize.Bicubic(out, format=vs.YUV420P8, matrix_s=matrix)


fps = float(globals().get('container_fps') or 0)
clip = video_in
if 0 < fps <= 40:
    clip = interpolate(core.std.AssumeFPS(clip, fpsnum=round(fps * 1001), fpsden=1001))
clip.set_output()
`

/** 스크립트를 tools\hfr에 맞춰 둔다 (내용이 같으면 쓰지 않는다) */
export function writeHfrScript(dir: string): void {
  const file = path.join(dir, HFR_SCRIPT_NAME)
  let now: string | null = null
  try {
    now = fs.readFileSync(file, 'utf8')
  } catch {
    // 없으면 새로 쓴다
  }
  if (now !== HFR_SCRIPT) fs.writeFileSync(file, HFR_SCRIPT, 'utf8')
}

/** mpv 인수. 스크립트는 작업 폴더(tools\hfr) 기준 이름으로 준다 (필터 인수 안에서 C:의 쌍점이 구분자가 되므로) */
export function hfrArgs(file: string): string[] {
  return [
    '--no-config',
    '--force-window=immediate',
    // 제목의 파일 이름은 mpv가 채운다 (mpv의 속성 펼치기)
    '--title=고프레임 · $' + '{filename}',
    '--hwdec=auto-copy',
    `--vf=vapoursynth=file=${HFR_SCRIPT_NAME}:buffered-frames=8:concurrent-frames=4`,
    '--save-position-on-quit=no',
    '--resume-playback=no',
    `--log-file=${HFR_LOG_NAME}`,
    '--',
    file,
  ]
}

/** mpv와 VapourSynth·TensorRT가 쓰는 자리를 모두 tools\hfr 안으로 */
export function hfrEnv(p: HfrPaths, base: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const temp = path.join(p.dir, 'temp')
  return {
    ...base,
    COVER_HFR_DIR: p.dir,
    VSSCRIPT_PATH: p.vsscript,
    CUDA_CACHE_PATH: path.join(p.dir, 'cuda-cache'),
    TEMP: temp,
    TMP: temp,
    APPDATA: path.join(p.dir, 'profile', 'Roaming'),
    LOCALAPPDATA: path.join(p.dir, 'profile', 'Local'),
    PYTHONDONTWRITEBYTECODE: '1',
  }
}

/** mpv를 따로 띄운다 (앱과 떨어져 계속 돈다). 뜨지 못하면 예외. */
export function playHfr(p: HfrPaths, file: string, spawn: SpawnFn = nodeSpawn): Promise<void> {
  writeHfrScript(p.dir)
  for (const d of ['temp', 'cuda-cache', 'engines', path.join('profile', 'Roaming'), path.join('profile', 'Local')]) fs.mkdirSync(path.join(p.dir, d), { recursive: true })
  return new Promise((resolve, reject) => {
    let child: ChildProcess
    try {
      child = spawn(p.mpv, hfrArgs(file), { cwd: p.dir, env: hfrEnv(p, process.env), detached: true, stdio: 'ignore' })
    } catch (e) {
      reject(e)
      return
    }
    child.once('error', reject)
    child.once('spawn', () => {
      child.unref()
      resolve()
    })
  })
}
