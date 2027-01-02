import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readdirSync, renameSync, rmSync, statSync } from 'node:fs'
import { resolve } from 'node:path'
import images from '../client/public/card-images.ts'
import { cardWidths, webpPath } from '../client/web/card-paths.ts'

const args = process.argv.slice(2)
if (args.some((arg) => arg !== '--cards')) throw Error('用法：npm run pack:release -- [--cards]')

const root = resolve('artifacts/releases')
mkdirSync(root, { recursive: true })
const staging = mkdtempSync(resolve(root, '.building-'))
process.on('exit', () => {
  for (const name of ['web.tar', 'service.tar', 'cards.tar'])
    rmSync(resolve(staging, name), { force: true })
})
const destination = resolve(root, new Date().toISOString().replaceAll(':', '-') + '-' + staging.slice(-6))

function archive(name: string, files: string[]) {
  const output = resolve(staging, name)
  execFileSync('tar', ['-cf', output, ...files], { stdio: 'inherit' })
  console.log(name, (statSync(output).size / 1e6).toFixed(2), 'MB')
}

const assets = readdirSync('client/public').filter((name) => /\.(css|png|svg)$/.test(name))
for (const name of ['index.html', 'app.js', 'card-images.js']) statSync(resolve('client/dist', name))
archive('web.tar', ['-C', resolve('client/dist'), '.', '-C', resolve('client/public'), ...assets])

archive('service.tar', [
  'package.json', 'package-lock.json', 'client/package.json', 'admin/package.json', 'admin/dist',
  'server/package.json', 'server/.env.example', 'server/admin.json.example',
  ...readdirSync('server/src').filter((name) => name.endsWith('.ts')).map((name) => 'server/src/' + name),
  ...readdirSync('server/data').filter((name) => !name.startsWith('.')).map((name) => 'server/data/' + name + '/cards.json'),
  ...readdirSync('server/rules').filter((name) => name.endsWith('.json')).map((name) => 'server/rules/' + name),
  'packages/contracts/index.ts', 'packages/contracts/package.json',
  'packages/deck-rules/index.ts', 'packages/deck-rules/package.json',
])

if (args.includes('--cards')) {
  const paths = [...new Set(Object.values(images))].flatMap((path) =>
    cardWidths.map((width) => webpPath(path, width).slice(1)))
  if (paths.some((path) => !/^cards\/\d+\/[\w-]+\/[\w-]+\.webp$/.test(path)))
    throw Error('卡图索引路径异常')
  const output = resolve(staging, 'cards.tar')
  execFileSync('tar', ['-cf', output, '-T', '-'], {
    cwd: resolve('artifacts/webp'),
    input: paths.join('\n') + '\n',
  })
  console.log('cards.tar', paths.length, '张', (statSync(output).size / 1e6).toFixed(2), 'MB')
}
renameSync(staging, destination)
console.log('发布目录', destination)
