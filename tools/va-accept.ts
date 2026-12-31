// Run from the repository root. Commit only after all checks succeed.
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
const git = (args: string[], input?: string) => execFileSync('git', args, { encoding: 'utf8', input })
const files = [
  'server/src/game.ts',
  'server/src/match.ts',
  'server/src/va.ts',
  'server/src/effect-engine.ts',
  'server/src/effect-templates.ts',
  'server/test/effect-templates.test.ts',
  'server/src/effect-selectors.ts',
  'server/src/va-effects.ts',
  'server/test/effect-engine.test.ts',
  'server/src/va-catalog.ts',
  'server/test/match.test.ts',
  'server/test/va.test.ts',
  'docs/features/effects/va-plan.md',
  'docs/features/effects/va-index.md',
  'docs/features/effects/design.md',
  'docs/REGRESSION.md',
  'docs/ARCHITECTURE.md',
  'docs/MVP.md',
  'tools/room-client.ts',
  'tools/va-browser.ts',
  'tools/va-steps.ts',
  'tools/va-accept.ts',
]
const partial = ['client/public/arena.css', 'client/public/practice.ts']
function selected(rebase = false) {
  return partial
    .map((file) => {
      const [header, ...hunks] = git(['diff', '--no-color', '--no-ext-diff', '-U0', '--', file]).split(
        /(?=^@@ -)/m,
      )
      const keep = hunks.filter((h) =>
        h
          .split('\n')
          .some(
            (line) =>
              line.startsWith('+') &&
              /vaChoices|\bskill\b|g\.prompt|snapshot\.va|VA 卡片效果|全部属于 VA/.test(line),
          ),
      )
      let shift = 0
      if (rebase)
        for (let i = 0; i < keep.length; i++) {
          keep[i] = keep[i].replace(
            /^@@ -(\d+)(,\d+)? \+\d+(,\d+)? @@/,
            (_, start, minus = '', plus = '') => {
              const removed = minus ? Number(minus.slice(1)) : 1,
                added = plus ? Number(plus.slice(1)) : 1
              const position = Number(start) + shift + Number(!removed) - Number(!added)
              shift += added - removed
              return '@@ -' + start + minus + ' +' + position + plus + ' @@'
            },
          )
        }
      return keep.length ? header + keep.join('') : ''
    })
    .join('')
}
const fingerprint = () =>
  createHash('sha256')
    .update(git(['rev-parse', 'HEAD']))
    .update(selected())
    .update(JSON.stringify(files.map((f) => readFileSync(f, 'utf8'))))
    .digest('hex')
const before = fingerprint()
const patch = selected()
if (patch) git(['apply', '--reverse', '--check', '--unidiff-zero', '-'], patch)
console.log('VA files:', files.join(', '))
if (patch) console.log(git(['apply', '--numstat', '--unidiff-zero', '-'], patch))
if (process.argv.includes('--plan')) process.exit(0)
for (const cwd of ['server', 'client']) {
  execFileSync(process.execPath, ['--test'], { cwd, stdio: 'inherit' })
}
execFileSync(process.execPath, ['server/tools/catalog.ts'], { stdio: 'inherit' })
execFileSync(process.execPath, ['tools/va-browser.ts'], { stdio: 'inherit' })
if (process.argv.includes('--commit')) {
  if (before !== fingerprint() || git(['diff', '--cached', '--name-only']).trim())
    throw Error('Files changed or index already staged. Review manually.')
  if (patch) git(['apply', '--cached', '--unidiff-zero', '-'], selected(true))
  git(['add', '--', ...files])
  const staged = git(['diff', '--cached', '--name-only']).trim().split('\n')
  if (staged.some((f) => ![...files, ...partial].includes(f)))
    throw Error('Unexpected staged file, commit stopped')
  git(['diff', '--cached', '--check'])
  console.log(git(['commit', '-m', '接入 VA 练习卡效、可恢复选择与浏览器交互回归']))
  console.log(git(['log', '-1', '--oneline']))
}
