import { Worker } from 'node:worker_threads'
import { join } from 'node:path'
import { mkdirSync, mkdtempSync, rmSync, openSync, closeSync, writeSync } from 'node:fs'
import { content } from './io.mjs'
import { planImport } from '@ra2remake/view/apps/import/transfer.js'
const maxTotal = 2 * 1024 ** 3
async function receive(req, kind, dir) {
  // A four-byte length, a bounded JSON directory, then concatenated file data.
  // Only allowlisted archive names and generated ordinals reach disk.
  const total = Number(req.headers['content-length'])
  if (!Number.isSafeInteger(total) || total <= 4 || total > maxTotal) throw Error('IMPORT_SIZE')
  let buffer = Buffer.alloc(4),
    offset = 0,
    files,
    index = 0,
    fd
  try {
    for await (const chunk of req) {
      let p = 0
      while (p < chunk.length) {
        if (!files) {
          const n = Math.min(buffer.length - offset, chunk.length - p)
          chunk.copy(buffer, offset, p, p + n)
          p += n
          offset += n
          if (offset !== buffer.length) continue
          if (buffer.length === 4) {
            const length = buffer.readUInt32LE()
            if (length < 5 || length > 512 * 1024) throw Error('IMPORT_HEADER')
            buffer = Buffer.alloc(length)
            offset = 0
            continue
          }
          const entries = JSON.parse(buffer.toString())
          if (
            !Array.isArray(entries) ||
            !entries.length ||
            entries.length > 512 ||
            entries.some(
              (f) =>
                typeof f?.name !== 'string' ||
                !Number.isSafeInteger(f.size) ||
                f.size < 1 ||
                f.size > 1024 ** 3,
            )
          )
            throw Error('IMPORT_HEADER')
          files = planImport(
            kind,
            entries.map(({ name, size }) => ({ name, size })),
          )
          if (
            files.length !== entries.length ||
            files.reduce((a, f) => a + f.size, buffer.length + 4) !== total
          )
            throw Error('IMPORT_SIZE')
          offset = 0
          continue
        }
        if (index >= files.length) throw Error('IMPORT_SIZE')
        const file = files[index]
        if (fd === undefined)
          fd = openSync(join(dir, kind === 'maps' ? String(index) : file.name.toLowerCase()), 'wx')
        const n = writeSync(fd, chunk, p, Math.min(file.size - offset, chunk.length - p))
        if (n <= 0) throw Error('IMPORT_IO')
        p += n
        offset += n
        if (offset === file.size) {
          closeSync(fd)
          fd = undefined
          index++
          offset = 0
        }
      }
    }
    if (!files || index !== files.length) throw Error('IMPORT_TRUNCATED')
    return files
  } finally {
    if (fd !== undefined) closeSync(fd)
  }
}
let busy = false
export async function handleImport(req, res, kind, reset) {
  function reply(status, data) {
    res.writeHead(status, {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
    })
    res.end(JSON.stringify(data))
  }
  if (req.headers.origin !== 'http://' + req.headers.host || req.headers['x-rts-import'] !== '1')
    return reply(403, { error: 'IMPORT_ORIGIN' })
  if (busy) return reply(409, { error: 'IMPORT_BUSY' })
  busy = true
  let dir
  try {
    mkdirSync(content, { recursive: true })
    dir = mkdtempSync(join(content, 'upload-'))
    const files = await receive(req, kind, dir)
    const result = await new Promise((ok, fail) => {
      const worker = new Worker(new URL('./upload-worker.mjs', import.meta.url), {
        workerData: { dir, kind, files },
      })
      worker.once('message', ok)
      worker.once('error', fail)
      worker.once('exit', () => fail(Error('IMPORT_WORKER_EXIT')))
    })
    reset()
    reply(200, result)
  } catch (e) {
    console.warn('Import', e.message)
    const code = String(e.code ?? e.message)
    reply(422, { error: /^[A-Z_]+(?: [a-z0-9.]+)?$/.test(code) ? code : 'IMPORT_FAILED' })
  } finally {
    busy = false
    if (dir) rmSync(dir, { force: true, recursive: true, maxRetries: 4, retryDelay: 150 })
  }
}
