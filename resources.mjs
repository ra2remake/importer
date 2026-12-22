import { readFileSync, readdirSync, existsSync, statSync } from 'node:fs'
import { modRoot } from '@ra2remake/game/node.js'
import { createHash } from 'node:crypto'
import { join, resolve } from 'node:path'
import { importResources, classify } from '@ra2remake/view/apps/import/resources.js'
import { appearances } from '@ra2remake/view/apps/import/appearances.js'
import { parseIni } from '@ra2remake/view/apps/import/ww.js'
import { theaterInfo, theaters } from '@ra2remake/view/apps/import/battlefield.js'
import { loadReader } from './reader.mjs'
import { strings } from './strings.mjs'
import { root, content, assets, sha, json, write, main } from './io.mjs'
import { isDeepStrictEqual } from 'node:util'
function inputs(dir) {
  const files = new Map()
  for (const folder of [dir, join(dir, 'YR'), join(dir, 'Resources/thememd')]) {
    if (existsSync(folder))
      for (const f of readdirSync(folder, { withFileTypes: true }))
        if (f.isFile()) files.set(f.name.toLowerCase(), join(folder, f.name))
  }
  return (name) => {
    const path = files.get(name)
    if (!path) return
    if (statSync(path).size > 1024 ** 3) throw Error('MIX_LIMIT')
    // Give the reader an exact byte range, including for small archives.
    return readFileSync(path)
  }
}
export function extract(dir, target = assets, stock = join(content, 'stock')) {
  const modes = json(new URL('modes.json', import.meta.url))
  const filenames = readFileSync(new URL('filenames.txt', import.meta.url), 'utf8').split(/\r?\n/)
  const media = { ra2: new Map(), yr: new Map() },
    source = new Map(),
    maps = [],
    seen = new Set()
  const stats = importResources(
    {
      get: inputs(dir),
      reader: loadReader(),
      names: filenames,
      verify: (bytes, expected) => createHash('sha1').update(bytes).digest().equals(expected),
    },
    ({ name, data, edition, archive }) => {
      const category = archive === 'music' ? 'music' : classify(name)
      if (category) media[edition].set(name, { data, category })
      source.set(name, data)
      if (/\.(map|yrm|mpr)$/.test(name)) {
        const hash = sha(data)
        if (!seen.has(hash)) {
          seen.add(hash)
          maps.push({ name, hash, archive, data })
        }
      }
    },
  )
  function ini(file) {
    const bytes = source.get(file)
    if (!bytes) throw Error('MISSING_ASSET ' + file)
    return parseIni(bytes.toString('latin1'))
  }
  const atlas = {}
  for (const [id, [ext, file, letter]] of Object.entries(theaters))
    atlas[id] = theaterInfo(ini(file), ext, letter, (n) => source.get(n))
  const labels = {},
    pkt = {},
    output = []
  const add = (key, data) =>
    output.push([
      key,
      typeof data === 'object' && !ArrayBuffer.isView(data) ? JSON.stringify(data) : data,
    ])
  add('ra2/metadata/atlas.json', atlas)
  for (const edition of ['ra2', 'yr']) {
    const ext = edition === 'yr' ? 'md' : ''
    const rules = ini('rules' + ext + '.ini')
    const localized = strings(source.get('ra2' + ext + '.csf'))
    const presentation = appearances(rules, ini('art' + ext + '.ini'), localized)
    Object.assign(presentation, modes[edition])
    labels[edition] = presentation
    const table = source.has('missions' + ext + '.pkt') ? ini('missions' + ext + '.pkt') : new Map()
    pkt[edition] = Object.fromEntries(
      [...table].map(([k, r]) => [k, { ...r, title: localized.get(r.description?.toLowerCase()) }]),
    )
    const { id, version } = json(join(modRoot, edition, 'simulation.json'))
    const requires = { [id]: version }
    if (ext) {
      requires['ww:ra2:view'] = json(join(modRoot, 'ra2/simulation.json')).version
      for (const [key, value] of Object.entries(presentation))
        if (isDeepStrictEqual(value, labels.ra2[key])) delete presentation[key]
    }
    add(edition + '/metadata/rules' + ext + '.ini.json', [...rules])
    add(edition + '/presentation.json', {
      id: id + ':view',
      version,
      viewOnly: true,
      requires,
      presentation,
    })
    const files = { art: [], sound: [], music: [] }
    for (const [name, { data, category }] of media[edition]) {
      files[category].push(name)
      add(edition + '/assets/' + category + '/' + name, data)
    }
    add(edition + '/resources.json', files)
  }
  // Validate all seven input packages before creating any media.
  let installed = 0
  for (const [path, data] of output) if (write(join(target, path), data)) installed++
  for (const { hash, data } of maps) write(join(stock, hash + '.map'), data)
  write(join(stock, 'index.json'), JSON.stringify({ pkt, maps: maps.map(({ data, ...m }) => m) }), true)
  return {
    ...stats,
    installed,
    files: output.length,
    maps: maps.length,
    music: [...media.ra2.values(), ...media.yr.values()].filter((m) => m.category === 'music').length,
  }
}
export async function installResources(dir) {
  const result = extract(dir)
  const { context, stockIndex } = await import('./maps.mjs')
  const { importMap } = await import('@ra2remake/view/apps/import/maps.js')
  const { gzipSync } = await import('node:zlib')
  const ctx = context()
  let scenes = 0,
    missing = 0,
    restored = 0,
    mismatched = 0
  for (const entry of stockIndex()) {
    const file = join(content, 'stock', entry.hash + '.map')
    if (!existsSync(file)) {
      missing++
      continue
    }
    const bytes = readFileSync(file)
    if (sha(bytes) !== entry.hash) {
      mismatched++
      continue
    }
    const { scene, logic } = importMap(bytes, entry.hash, ctx, {
      name: entry.name,
      official: true,
      limit: entry.players,
    })
    // Keep both halves of each stock map in the private media tree.
    const target = join(assets, entry.sourcePack.slice(3), 'logic', entry.hash + '.json.gz')
    if (!existsSync(target) || sha(readFileSync(target)) !== entry.checksum) {
      const packed = gzipSync(JSON.stringify(logic))
      if (sha(packed) !== entry.checksum) {
        mismatched++
        continue
      }
      if (write(target, packed, true)) restored++
    }
    if (
      write(
        join(assets, entry.sourcePack.slice(3), 'maps', entry.hash + '.json.gz'),
        gzipSync(JSON.stringify(scene)),
      )
    )
      scenes++
  }
  return { ...result, scenes, missing, restored, mismatched }
}
if (main(import.meta.url)) {
  const game = resolve(process.argv[2] ?? process.env.RTS_GAME ?? join(root, '../game'))
  console.log(await installResources(game))
}
