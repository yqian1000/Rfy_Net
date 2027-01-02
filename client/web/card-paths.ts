import { statSync } from 'node:fs'

export const cardWidths = [180, 360, 720] as const

export function webpPath(path: string, width: number) {
  return path.replace(/^\/cards\//, '/cards/' + width + '/').replace(/\.png$/, '.webp')
}

export function cardVersion(source: URL | string) {
  const { size, mtimeMs } = statSync(source)
  return Math.trunc(mtimeMs).toString(36) + '-' + size.toString(36)
}
