import { createHash, randomUUID } from 'node:crypto'
import { dirname, join, resolve } from 'node:path'
import {
  mkdirSync,
  readFileSync,
  writeFileSync,
  renameSync,
  existsSync,
  unlinkSync,
  linkSync,
} from 'node:fs'
import { fileURLToPath } from 'node:url'
export const root = fileURLToPath(new URL('../', import.meta.url))
export const content = resolve(process.env.RTS_USER_DATA ?? join(root, '.local'))
export const assets = resolve(process.env.RTS_ASSETS ?? join(root, 'assets'))
export const sha = (data) => createHash('sha256').update(data).digest('hex')
export const json = (file) => JSON.parse(readFileSync(file, 'utf8'))
export function write(file, data, replace = false) {
  if (!replace && existsSync(file)) return false
  mkdirSync(dirname(file), { recursive: true })
  const tmp = file + '.' + randomUUID() + '.tmp'
  try {
    writeFileSync(tmp, data, { flag: 'wx' })
    if (replace) renameSync(tmp, file)
    else linkSync(tmp, file)
    return true
  } catch (err) {
    if (!replace && err.code === 'EEXIST') return false
    throw err
  } finally {
    if (existsSync(tmp)) unlinkSync(tmp)
  }
}
export const main = (url) => !!process.argv[1] && fileURLToPath(url) === resolve(process.argv[1])
