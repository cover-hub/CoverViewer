// 작품 데이터베이스 워커. 검색(몇 ms~수백 ms)과 덤프 가져오기(1~2분)가 화면과 이미지 처리를 막지 않게 따로 돈다.
// 검색용 하나는 계속 켜 두고, 가져오기용은 가져올 때만 따로 띄운다. 하는 일은 workerMethods.ts에 있고 여기는 메시지만 넘긴다.
import { parentPort } from 'node:worker_threads'
import { answer, createCatalogMethods, type WorkerRequest } from './workerMethods'

const post = (reply: unknown) => parentPort!.postMessage(reply)
const methods = createCatalogMethods((progress) => post({ type: 'progress', progress }))

parentPort!.on('message', (m: WorkerRequest) => answer(methods, m, post))
