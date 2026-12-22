import { join, basename, extname } from 'node:path'
import { readFileSync, statSync, existsSync } from 'node:fs'
import { gzipSync } from 'node:zlib'
import { assets, content, sha, json, write } from './io.mjs'
import { importMap, mapLimit } from '@ra2remake/view/apps/import/maps.js'
import { buildWorld } from '@ra2remake/mechanics/apps/rules/world.js'
import { compose } from '@ra2remake/engine/packages/content/index.js'
import { scenario } from '@ra2remake/engine/apps/play.js'
import { mapLayer, modRoot, packageDir } from '@ra2remake/game/node.js'
export const userRoot = join(content, 'library')
export const community = 'community-maps'
export const logicRoot = join(modRoot, community)
export const stockFiles = ['ra2', 'yr', 'official-maps']
export const stockIndex = () => stockFiles.flatMap((k) => json(join(modRoot, k, 'maps/index.json')))
export function context(media = assets) {
  const atlas = json(join(media, 'ra2/metadata/atlas.json'))
  const yr = join(media, 'yr/metadata/rulesmd.ini.json')
  const rules = ['mechanics', 'ra2', 'yr-mechanics', 'yr'].flatMap((n, i) => {
    const file = join(packageDir(modRoot, n), 'simulation.json')
    return i >= 2 && !existsSync(file) ? [] : [json(file)]
  })
  const metadata = existsSync(yr) && rules.length === 4 ? yr : join(media, 'ra2/metadata/rules.ini.json')
  const overlays = Object.values(new Map(json(metadata)).get('overlaytypes'))
  return { atlas, overlays, rules, prepared: compose(rules, true) }
}
export function validate(ctx, logic, entry, full) {
  const players = Array.from({ length: entry.lobby?.maxPlayers ?? entry.players }, (_, i) =>
    i % 2 ? 'russians' : 'americans',
  )
  const w = buildWorld(
    { field: logic, layers: [...ctx.rules, mapLayer(entry)], warnings: [] },
    entry,
    { countries: players },
    undefined,
    ctx.prepared,
  )
  if (full) {
    const match = scenario(w.packs, w.id, true).start(42)
    try {
      match.advanceBlock(1)
    } finally {
      match.close()
    }
  }
  return w.warnings
}
export function locations(isMod) {
  return isMod
    ? { logic: logicRoot, scenes: join(logicRoot, 'scenes'), sourcePack: 'ww:' + community }
    : { logic: userRoot, scenes: join(userRoot, 'display', 'maps'), sourcePack: 'user' }
}
export function publish(index, items) {
  const byId = new Map((existsSync(index) ? json(index) : []).map((e) => [e.hash, e]))
  for (const entry of items) byId.set(entry.hash, entry)
  write(index, JSON.stringify([...byId.values()]), true)
}
export function convert(
  ctx,
  bytes,
  options,
  { isMod = false, full = true, replace = false, stock, dest = locations(isMod), archive = true } = {},
) {
  const hash = sha(bytes)
  const { entry, logic, scene } = importMap(bytes, hash, ctx, options)
  const { status, players } = entry
  const result = { hash, name: entry.name, status, players, warnings: entry.warnings, playable: false }
  if (status === 'campaign' || status === 'coop' || status === 'unsupported') {
    result.reason = status === 'unsupported' ? 'MISSING_STARTS' : status.toUpperCase()
  } else {
    try {
      const diagnostics = validate(ctx, logic, entry, full)
      result.diagnostics = diagnostics
      result.playable = true
    } catch (err) {
      result.reason = err.message
    }
  }
  const file = hash + '.json.gz'
  if (stock) {
    // Rebuild the paired scene under the content pack even on a clean install.
    write(join(assets, stock.sourcePack.slice(3), 'maps', file), gzipSync(JSON.stringify(scene)))
  }
  if (result.playable) {
    const packed = gzipSync(JSON.stringify(logic), { level: 2 })
    const target = join(dest.logic, 'maps', file)
    const fresh = write(target, packed, replace)
    write(join(dest.scenes, file), gzipSync(JSON.stringify(scene), { level: 2 }), replace)
    result.entry = {
      ...entry,
      sourcePack: dest.sourcePack,
      checksum: sha(fresh ? packed : readFileSync(target)),
    }
  }
  // Retain the source so newer versions can recover ignored map rules.
  const raw = join(dest.logic, 'archive', hash + '.map.gz')
  if (archive && !existsSync(raw)) write(raw, gzipSync(bytes, { level: 1 }))
  return result
}
export function fileMap(ctx, item, opts) {
  if (statSync(item.file).size > mapLimit) throw Error('MAP_FILE_TOO_LARGE')
  const bytes = readFileSync(item.file)
  if (sha(bytes) !== item.hash) throw Error('SOURCE_CHANGED')
  try {
    return convert(ctx, bytes, item.options, { ...opts, stock: item.stock })
  } catch (error) {
    if (typeof error.code === 'string' && /^E[A-Z]+$/.test(error.code)) throw error
    write(
      join(locations(opts.isMod).logic, 'archive', item.hash + '.map.gz'),
      gzipSync(bytes, { level: 1 }),
    )
    return {
      hash: item.hash,
      name: item.options.name,
      playable: false,
      status: 'invalid',
      reason: error.message,
    }
  }
}
export function userImport(ctx, bytes, filename) {
  const name = basename(filename, extname(filename)).slice(0, 160)
  const item = convert(ctx, bytes, { name, edition: 'user' })
  if (item.entry) publish(join(userRoot, 'maps/index.json'), [item.entry])
  else publish(join(userRoot, 'archive/index.json'), [item])
  return item
}
