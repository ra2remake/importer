import { join, basename, extname, resolve, relative } from 'node:path'
import { Worker } from 'node:worker_threads'
import { availableParallelism } from 'node:os'
import { readFileSync, readdirSync, existsSync, statSync } from 'node:fs'
import { root, assets, content, write, sha, json, main } from './io.mjs'
import { stockIndex, locations, publish } from './maps.mjs'
import { parseIni } from '@ra2remake/view/apps/import/ww.js'
import { mapLimit } from '@ra2remake/view/apps/import/maps.js'
function* visit(dir) {
  if (!existsSync(dir)) return
  for (const entry of readdirSync(dir, { withFileTypes: true }).sort((a, b) =>
    a.name.localeCompare(b.name, 'en'),
  )) {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) yield* visit(path)
    else if (entry.isFile() && /\.(map|yrm|mpr)$/i.test(entry.name)) yield path
  }
}
function descriptions(game) {
  const index = new Map()
  const dir = join(game, 'Maps/Multi')
  if (!existsSync(dir)) return index
  for (const name of readdirSync(dir).sort()) {
    if (!/^mpmaps.*\.ini$/i.test(name)) continue
    for (const [path, row] of parseIni(readFileSync(join(dir, name), 'utf8'))) {
      if (row.description) index.set(path.replaceAll('\\', '/'), row)
    }
  }
  return index
}
export function files(game, stage) {
  if (!existsSync(join(game, 'Maps')) && stage === 'community') throw Error('MISSING_MAP_DIRECTORY')
  const index = descriptions(game)
  const stock = join(content, 'stock'),
    official = json(join(stock, 'index.json'))
  const known = new Map(stockIndex().map((m) => [m.hash, m]))
  const seen = new Set(),
    items = [],
    copies = [],
    errors = []
  function add(file, rel, mix) {
    const bundled = !!mix || /^Maps\/Multi\/Standard\//i.test(rel)
    const name = basename(rel, extname(rel))
    if (statSync(file).size > mapLimit) {
      errors.push({ rel, reason: 'MAP_FILE_TOO_LARGE' })
      return
    }
    const hash = mix?.hash ?? sha(readFileSync(file))
    const target = bundled ? 'stock' : 'community'
    const duplicate = seen.has(hash)
    seen.add(hash)
    if (stage !== target) return
    if (duplicate) {
      copies.push({ rel, hash })
      return
    }
    const origin = mix
      ? 'mix'
      : /^(Maps\/CP|Mod&AI|Resources\/MissionCache)\//i.test(rel)
        ? 'mission'
        : 'multi'
    const p = mix
      ? 'maps/multi/standard/' + name.toLowerCase()
      : rel.toLowerCase().replace(/\.[^.]+$/, '')
    const row = index.get(p)
    const base = official.pkt.ra2[name] ?? official.pkt.ra2[name.replace(/^x/, '')]
    const pkt = bundled ? (official.pkt.yr[name] ?? base) : null
    const builtin = known.get(hash)
    const title =
      builtin?.title ?? row?.description?.replace(/^\[\d+\]\s*/, '').trim() ?? pkt?.title ?? name
    const options = {
      name,
      title,
      path: rel,
      origin,
      official: bundled,
      edition: builtin?.mapMod ?? (bundled ? (base ? 'ra2' : 'yr') : 'community'),
      limit: Number(pkt?.maxplayers) || Number(row?.maxplayers) || undefined,
      modes: pkt?.gamemode ?? row?.gamemodes,
    }
    items.push({ rel, hash, file, stock: builtin, options })
  }
  for (const m of official.maps) add(join(stock, m.hash + '.map'), m.name, m)
  const standard = join(game, 'Maps/Multi/Standard')
  for (const file of visit(standard)) add(file, relative(game, file).replaceAll('\\', '/'))
  if (stage === 'community')
    for (const folder of ['Maps', 'Mod&AI', 'Resources']) {
      for (const file of visit(join(game, folder))) {
        const rel = relative(game, file).replaceAll('\\', '/')
        if (/^Maps\/Multi\/Standard\//i.test(rel)) continue
        add(file, rel)
      }
    }
  return { items, copies, errors }
}
export async function batch(
  game,
  stage,
  { full = true, threads = Math.min(10, availableParallelism()), replace = false } = {},
) {
  if (!['stock', 'community'].includes(stage)) throw Error('UNKNOWN_STAGE')
  const isMod = stage === 'community'
  const { items, copies, errors } = files(game, stage)
  if (!items.length) throw Error('NO_MAP_INPUTS')
  const dest = locations(isMod)
  const results = new Array(items.length)
  console.log(stage, items.length, 'unique files,', copies.length, 'duplicates,', threads, 'workers')
  let next = 0,
    done = 0
  await Promise.all(
    Array.from(
      { length: threads },
      () =>
        new Promise((succeed, fail) => {
          const worker = new Worker(new URL('./worker.mjs', import.meta.url), {
            workerData: { isMod, full, replace },
          })
          let id
          function request() {
            id = next++
            if (id >= items.length) {
              worker.terminate().then(succeed, fail)
              return
            }
            worker.postMessage(items[id])
          }
          worker.on('error', fail)
          worker.on('message', (result) => {
            results[id] = { ...result, rel: items[id].rel }
            if (++done % 500 === 0) console.log(stage, done, '/', items.length)
            request()
          })
          request()
        }),
    ),
  )
  const ok = results.filter((x) => x.playable),
    other = results.filter((x) => !x.playable)
  const by = (rows, key) =>
    Object.fromEntries(
      Object.entries(Object.groupBy(rows, key))
        .map(([k, a]) => [k, a.length])
        .sort((a, b) => b[1] - a[1]),
    )
  const summary = {
    stage,
    full,
    files: items.length + copies.length + errors.length,
    unique: items.length,
    duplicates: copies.length,
    playable: ok.length,
    archived: other.length,
    invalidFiles: errors.length,
    categories: by(results, (r) => r.status),
    reasons: by(other, (r) => r.reason.split(' ')[0]),
    warnings: by(
      ok.flatMap((r) => r.warnings),
      (s) => s.split(' ')[0],
    ),
    diagnostics: by(
      ok.flatMap((r) => r.diagnostics),
      (s) => s.split(' ')[0],
    ),
  }
  const save = (sub, rows) => {
    const path = join(dest.logic, sub, 'index.json')
    if (isMod) write(path, JSON.stringify(rows), true)
    else publish(path, rows)
  }
  save(
    'maps',
    ok.map((r) => r.entry),
  )
  save('archive', other)
  const report = { summary, copies, errors, results: results.map(({ entry, ...r }) => r) }
  write(join(content, 'reports', stage + '.json'), JSON.stringify(report), true)
  console.log(JSON.stringify(summary))
  return summary
}
if (main(import.meta.url)) {
  const stage = process.argv[2] ?? 'stock'
  const game = resolve(process.argv[3] ?? process.env.RTS_GAME ?? join(root, '../game'))
  await batch(game, stage, {
    full: !process.argv.includes('--quick'),
    replace: process.argv.includes('--refresh'),
  })
}
