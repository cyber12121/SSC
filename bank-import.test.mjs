import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import {spawnSync} from 'node:child_process'
import {join} from 'node:path'
import {tmpdir} from 'node:os'

test('review, count guard, overrides, local images, duplicate import and invalid keys',()=>{
 const root=fs.mkdtempSync(join(tmpdir(),'bank-test-'))
 const path=p=>join(root,p)
 const read=p=>JSON.parse(fs.readFileSync(path(p)))
 const write=(p,x)=>fs.writeFileSync(path(p),JSON.stringify(x))
 fs.mkdirSync(path('src/data'),{recursive:true})
 for(const p of ['bank-import.mjs','localize-bank-images.mjs','src/data/bank-syllabus.json','src/data/bank-sbi-2026.json'])fs.copyFileSync(p,path(p))
 const image=fs.readFileSync('public/bank/images/sbi-po-2026-08-01-shift-1/companies.png')
 const row={section:'Quantitative Aptitude',question:'The bar graph shows sales.\nQuestion:\nWhich is largest?',options:{A:'1',B:'2',C:'3',D:'4',E:'5'},correctOption:'E',solution:'Five is largest.',images:[{src:'data:image/png;base64,'+image.toString('base64')}]}
 const rows=[row,{...row,question:'Compare the quantities'}]
 write('input.json',{bank_name:'Test',questions:rows})
 const run=(count,publish=true)=>spawnSync(process.execPath,['bank-import.mjs','input.json','test',String(count),...(publish?['--publish']:[])],{cwd:root,encoding:'utf8'})
 assert.equal(run(2,false).status,0)
 const review=read('scratch/bank/test/exceptions.json')
 assert.equal(review.groups.length,1)
 assert.ok(!JSON.stringify(review).includes('base64'))
 write('scratch/bank/test/labels.json',{[review.groups[0].group]:['Modern Math','Comparison']})
 assert.notEqual(run(3).status,0)
 assert.ok(!fs.existsSync(path('src/data/bank-papers/test.json')))
 const result=run(2)
 assert.equal(result.status,0,result.stderr)
 const paper=read('src/data/bank-papers/test.json')
 assert.equal(paper.questions[0].passage,'The bar graph shows sales.')
 assert.equal(paper.questions[1].subtopic,'Comparison')
 const [one,two]=paper.questions.map(q=>q.images[0].src)
 assert.equal(one,two)
 assert.deepEqual(fs.readFileSync(path('public'+one)),image)
 assert.match(run(2).stdout,/Already imported/)
 rows[0].correctOption='N/A'
 write('input.json',rows)
 assert.notEqual(run(2).status,0)
 assert.match(read('scratch/bank/test/exceptions.json').issues[0].reason,/key/)
})
