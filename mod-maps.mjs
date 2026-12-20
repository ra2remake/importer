import { existsSync, lstatSync, readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { modMapCache } from '@ra2remake/game/node.js'
import { initializeModMaps } from '@ra2remake/view/apps/import/mod-maps.js'
import { mapLimit } from '@ra2remake/view/apps/import/maps.js'
import { context, convert } from './maps.mjs'
import { json, sha, write } from './io.mjs'

function* sources(dir) {
  if (!lstatSync(dir, { throwIfNoEntry: false })?.isDirectory()) return
  for (const item of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, item.name)
    if (item.isDirectory()) yield* sources(path)
    if (!item.isFile()) continue
    yield {
      name: item.name,
      read() {
        if (lstatSync(path).size > mapLimit) throw Error('MAP_FILE_TOO_LARGE')
        const bytes = readFileSync(path)
        return { hash: sha(bytes), bytes }
      },
    }
  }
}

export function loadModMaps(providers, media, warnings) {
  let ctx
  const entries = []
  for (const [owner, dir] of providers) {
    try {
      const logic = modMapCache(owner)
      const dest = { logic, scenes: join(logic, 'scenes'), sourcePack: owner }
      const index = join(logic, 'maps/index.json')
      let previous = []
      try {
        if (existsSync(index)) previous = json(index).filter((m) => m.sourcePack === owner)
      } catch {
        warnings.push(owner + ' · INVALID_MAP_CACHE')
      }
      const active = initializeModMaps(
        sources(join(dir, 'maps')),
        previous,
        (m) =>
          existsSync(join(logic, 'maps', m.hash + '.json.gz')) &&
          existsSync(join(dest.scenes, m.hash + '.json.gz')),
        (bytes, name) => {
          ctx ??= context(media)
          const result = convert(
            ctx,
            bytes,
            { name, edition: owner },
            { dest, replace: true, archive: false },
          )
          if (!result.entry) throw Error(result.reason)
          return result.entry
        },
        (name, error) => {
          console.warn(owner, name, error.message)
          warnings.push(owner + ' · INVALID_MAP ' + name)
        },
      )
      if (JSON.stringify(active) !== JSON.stringify(previous)) write(index, JSON.stringify(active), true)
      // A developer may move a raw entry into the editable index or remove it
      // there. Keep the original file so an updated version can be re-imported.
      const file = join(dir, 'package.json')
      const archived = existsSync(file) ? json(file)?.ra2remake?.indexedSources : undefined
      const handled = new Set(Array.isArray(archived) ? archived : [])
      for (const entry of active) if (!handled.has(entry.hash)) entries.push({ ...entry, imported: true })
    } catch (error) {
      console.warn(owner, error.message)
      warnings.push(owner + ' · MAP_IMPORT_FAILED')
    }
  }
  return entries
}
