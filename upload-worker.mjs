import { workerData, parentPort } from 'node:worker_threads'
import { join, basename, extname } from 'node:path'
import { readFileSync, existsSync } from 'node:fs'
import { installResources } from './resources.mjs'
import { convert, context, publish, userRoot } from './maps.mjs'
import { sha, json } from './io.mjs'
const { dir, kind, files } = workerData
const result = { imported: 0, archived: 0, duplicates: 0, failed: 0, details: [] }
if (kind === 'resources') {
  const {
    installed,
    scenes,
    music,
    missing,
    restored,
    mismatched,
    files: count,
  } = await installResources(dir)
  result.imported = installed + scenes + restored
  if (mismatched) result.details.push('STOCK_DIGEST_MISMATCH ' + mismatched)
  result.duplicates = count - installed
  result.music = music
  if (missing) result.details.push('MISSING_STOCK_MAPS ' + missing)
} else {
  const ctx = context(),
    index = join(userRoot, 'maps/index.json')
  const seen = new Set(existsSync(index) ? json(index).map((e) => e.hash) : [])
  const playable = [],
    archive = []
  for (const [i, f] of files.entries()) {
    try {
      const bytes = readFileSync(join(dir, String(i)))
      const hash = sha(bytes)
      if (
        seen.has(hash) &&
        (playable.some((e) => e.hash === hash) ||
          (existsSync(join(userRoot, 'maps', hash + '.json.gz')) &&
            existsSync(join(userRoot, 'display/maps', hash + '.json.gz'))))
      ) {
        result.duplicates++
        continue
      }
      const name = basename(f.name, extname(f.name))
      const item = convert(ctx, bytes, { name, edition: 'user' })
      if (item.playable) {
        playable.push(item.entry)
        seen.add(hash)
        result.imported++
      } else {
        result.archived++
        archive.push(item)
        result.details.push(f.name + ' · ' + item.reason)
      }
    } catch (error) {
      result.failed++
      result.details.push(f.name + ' · ' + (error.code ?? error.message).slice(0, 120))
    }
  }
  if (playable.length) publish(index, playable)
  if (archive.length) publish(join(userRoot, 'archive/index.json'), archive)
}
parentPort.postMessage(result)
