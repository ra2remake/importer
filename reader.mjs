import { createRequire } from 'node:module'
const require = createRequire(import.meta.url)
export function loadReader() {
  const { MixFile } = require('./dist/data/MixFile.js')
  const { DataStream } = require('./dist/data/DataStream.js')
  const { MixEntry } = require('./dist/data/MixEntry.js')
  return {
    id: (name) => MixEntry.hashFilename(name) >>> 0,
    entries(bytes) {
      if (bytes.length < 6) throw Error('Truncated MIX')
      const log = console.log
      let mix
      try {
        console.log = () => {}
        mix = new MixFile(new DataStream(bytes))
      } finally {
        console.log = log
      }
      if (!mix.index.size || mix.dataStart <= 0) throw Error('Invalid MIX header')
      return [...mix.index.values()].map(({ hash, offset, length }) => {
        const start = mix.dataStart + offset
        if (
          !Number.isSafeInteger(start) ||
          start < mix.dataStart ||
          !Number.isSafeInteger(length) ||
          length < 0 ||
          start + length > bytes.length
        )
          throw Error('Entry outside MIX')
        return { id: hash >>> 0, start, length }
      })
    },
  }
}
