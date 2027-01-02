import sharp from 'sharp'
import { availableParallelism } from 'node:os'
import { mkdirSync, existsSync, readFileSync, writeFileSync, renameSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import images from '../client/public/card-images.ts'
import { cardVersion, cardWidths, webpPath } from '../client/web/card-paths.ts'

const root = resolve('artifacts/webp')
const manifest = resolve(root, 'versions.json')
const previous: Record<string, string> = existsSync(manifest) ? JSON.parse(readFileSync(manifest, 'utf8')) : {}
const versions: Record<string, string> = {}
const paths = [...new Set(Object.values(images))]
const quality = { 180: 76, 360: 85, 720: 92 }
const directories = new Set<string>()
let processed = 0
let changed = 0
sharp.concurrency(1)
sharp.cache(false)

async function worker() {
  for (;;) {
    const path = paths.pop()
    if (!path) return
    const source = resolve('client/public', decodeURIComponent(path.slice(1)))
    const version = cardVersion(source)
    const outputs = cardWidths.map((width) => resolve(root, decodeURIComponent(webpPath(path, width).slice(1))))
    if (previous[path] !== version || !outputs.every(existsSync)) {
      const { data, info } = await sharp(source).raw().toBuffer({ resolveWithObject: true })
      for (const [index, width] of cardWidths.entries()) {
        const target = outputs[index]
        const dir = dirname(target)
        if (!directories.has(dir)) {
          mkdirSync(dir, { recursive: true })
          directories.add(dir)
        }
        const temp = target + '.' + process.pid + '.tmp'
        await sharp(data, { raw: info }).resize({ width, withoutEnlargement: true })
          .webp({ quality: quality[width], effort: 1 }).toFile(temp)
        renameSync(temp, target)
      }
      changed++
    }
    versions[path] = version
    if (++processed % 2000 === 0) console.log('已检查', processed)
  }
}

await Promise.all(Array.from({ length: Math.min(10, availableParallelism()) }, worker))
const temp = manifest + '.' + process.pid
writeFileSync(temp, JSON.stringify(versions))
renameSync(temp, manifest)
console.log('卡图', processed, '更新', changed)
