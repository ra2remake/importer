import type { MapEntry } from '@ra2remake/game/node.js'

export function loadModMaps(
  providers: ReadonlyMap<string, string>,
  media: string,
  warnings: string[],
): MapEntry[]
