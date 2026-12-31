import test from 'node:test'
import assert from 'node:assert/strict'
import { readdirSync } from 'node:fs'
import images from '../public/card-images.ts'

test('card images resolve to local files with exact casing', () => {
  const root = new URL('../public/cards/', import.meta.url)
  const files = new Set()
  for (const dir of readdirSync(root)) {
    for (const name of readdirSync(new URL(dir + '/', root))) {
      files.add('/cards/' + encodeURIComponent(dir) + '/' + name)
    }
  }
  assert.ok(files.size)
  for (const [id, path] of Object.entries(images)) {
    assert.ok(files.has(path), id + ' missing ' + path)
  }
})
