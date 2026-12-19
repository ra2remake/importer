import { check } from '@ra2remake/engine/packages/contracts/data.js'

// CSF stores UTF-16LE strings with every byte inverted. String keys are ASCII.
export function strings(bytes) {
  const names = new Map()
  if (!bytes) return names
  check(bytes.length >= 24 && bytes.toString('ascii', 0, 4) === ' FSC', 'BAD_CSF')
  let offset = 24
  function number() {
    const n = bytes.readUInt32LE(offset)
    offset += 4
    return n
  }
  function take(n) {
    check(offset + n <= bytes.length, 'TRUNCATED_CSF')
    offset += n
    return bytes.subarray(offset - n, offset)
  }
  const count = bytes.readUInt32LE(8)
  for (let i = 0; i < count; i++) {
    check(take(4).toString('ascii') === ' LBL', 'BAD_LABEL')
    const total = number(),
      key = take(number()).toString('ascii').toLowerCase()
    for (let j = 0; j < total; j++) {
      const type = take(4).toString('ascii')
      check(type === ' RTS' || type === 'WRTS', 'BAD_STRING')
      const data = Buffer.from(take(2 * number()))
      for (let n = 0; n < data.length; n++) data[n] = 255 - data[n]
      names.set(key, data.toString('utf16le').replaceAll('\0', '').trim())
      if (type === 'WRTS') take(number())
    }
  }
  return names
}
