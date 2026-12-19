import { workerData, parentPort } from 'node:worker_threads'
import { context, fileMap } from './maps.mjs'
const ctx = context()
parentPort.on('message', (item) => parentPort.postMessage(fileMap(ctx, item, workerData)))
