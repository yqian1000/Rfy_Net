// Run from the repository root. Commit only after all checks succeed.
import {execFileSync} from 'node:child_process'
import {readFileSync} from 'node:fs'
import {createHash} from 'node:crypto'
const git=(args,input)=>execFileSync('git',args,{encoding:'utf8',input})
const files=['server/src/game.js','server/src/practice.js','server/src/va.js',
 'server/test/game.test.js','server/test/va.test.js','docs/features/effects/va-plan.md',
 'docs/features/effects/va-index.md','docs/features/effects/design.md','docs/REGRESSION.md',
 'docs/ARCHITECTURE.md','docs/MVP.md','tools/va-browser.mjs','tools/va-steps.mjs','tools/va-accept.mjs']
const partial=['client/public/arena.css','client/public/practice.js']
function selected(rebase=false){
 return partial.map(file=>{
 const [header,...hunks]=git(['diff','--no-color','--no-ext-diff','-U0','--',file]).split(/(?=^@@ -)/m)
 const keep=hunks.filter(h=>h.split('\n').some(line=>line.startsWith('+')&&/vaChoices|\bskill\b|g\.prompt|snapshot\.va|VA 卡片效果|全部属于 VA/.test(line)))
 let shift=0
 if(rebase)for(let i=0;i<keep.length;i++){
   keep[i]=keep[i].replace(/^@@ -(\d+)(,\d+)? \+\d+(,\d+)? @@/,(_,start,minus='',plus='')=>{
     const removed=minus?Number(minus.slice(1)):1,added=plus?Number(plus.slice(1)):1
     const position=Number(start)+shift+Number(!removed)-Number(!added)
     shift+=added-removed
     return '@@ -'+start+minus+' +'+position+plus+' @@'
   })
 }
 return keep.length?header+keep.join(''):''
 }).join('')
}
const fingerprint=()=>createHash('sha256').update(git(['rev-parse','HEAD'])).update(selected()).update(JSON.stringify(files.map(f=>readFileSync(f,'utf8')))).digest('hex')
const before=fingerprint()
const patch=selected()
if(patch)git(['apply','--reverse','--check','--unidiff-zero','-'],patch)
console.log('VA files:',files.join(', '))
if(patch)console.log(git(['apply','--numstat','--unidiff-zero','-'],patch))
if(process.argv.includes('--plan'))process.exit(0)
for(const cwd of ['server','client']){
 execFileSync(process.execPath,['--test'],{cwd,stdio:'inherit'})
}
execFileSync(process.execPath,['server/tools/catalog.mjs'],{stdio:'inherit'})
execFileSync(process.execPath,['tools/va-browser.mjs'],{stdio:'inherit'})
if(process.argv.includes('--commit')){
 if(before!==fingerprint()||git(['diff','--cached','--name-only']).trim())throw Error('Files changed or index already staged. Review manually.')
 if(patch)git(['apply','--cached','--unidiff-zero','-'],selected(true))
 git(['add','--',...files])
 const staged=git(['diff','--cached','--name-only']).trim().split('\n')
 if(staged.some(f=>![...files,...partial].includes(f)))throw Error('Unexpected staged file, commit stopped')
 git(['diff','--cached','--check'])
 console.log(git(['commit','-m','接入 VA 练习卡效、可恢复选择与浏览器交互回归']))
 console.log(git(['log','-1','--oneline']))
}
