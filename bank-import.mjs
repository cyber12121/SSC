import fs from 'node:fs'
import {createHash} from 'node:crypto'
import {execFileSync} from 'node:child_process'
const read=p=>JSON.parse(fs.readFileSync(p,'utf8').replace(/^\uFEFF/,''))
const json=x=>JSON.stringify(x,null,2)+'\n'
const hash=x=>createHash('sha256').update(x).digest('hex')
const {syllabus}=read('src/data/bank-syllabus.json')
const [file,id,count,mode]=process.argv.slice(2)
if(!file||!/^([a-z0-9]+-)*[a-z0-9]+$/.test(id)||!(Number(count)>0))throw Error('Usage: npm run bank:import -- FILE PAPER-ID EXPECTED-COUNT [--publish]')
const input=read(file),rows=input.questions??input
if(!Array.isArray(rows)||!rows.length)throw Error('Expected Testbook questions')
const dir='scratch/bank/'+id
fs.mkdirSync(dir,{recursive:true})
const corrections=dir+'/labels.json'
const overrides=fs.existsSync(corrections)?read(corrections):{}
const rules={
 English:[
 [/table has two columns/i,6,'Phrase matching'],[/grammatically\/contextually incorrect/i,3,'Error detection'],
 [/five scattered segments/i,2,'Sentence fragment arrangement'],[/six sentences.*arrang/is,2,'Paragraph ordering'],
 [/interchang|word swap/i,8,'Word interchange'],[/contains an error|error.free/i,3,'Error detection'],
 [/most effective word/i,7,'Fillers'],[/accompanied by three sentences/i,9,'Word usage'],
 [/replace the underlined phrase/i,4,'Phrase replacement'],[/words have been deleted/i,1,'Cloze test'],
 [/read the (given )?passage/i,0,'Passage questions']],
 Quant:[
 [/following number series/i,1,'Missing term'],[/income of.*expenditure/is,3,'Income and expenditure'],
 [/bar graph/i,10,'Bar graph'],[/line graph/i,10,'Line graph'],[/pie chart/i,10,'Pie chart'],
 [/wrong term/i,1,'Wrong term'],[/downstream|upstream/i,7,'Boats and streams'],
 [/cuboid/i,8,'Cuboid'],[/simple interest|compound interest/i,4,'Interest'],
 [/shopkeeper/i,4,'Profit and loss'],[/milk and water/i,5,'Mixtures'],
 [/complete (a |the )?work/i,6,'Time and work'],[/started a business/i,3,'Partnership and profit sharing'],
 [/age ratio/i,3,'Age ratios'],[/average of/i,5,'Averages'],[/train|stations/i,7,'Trains']],
 Reasoning:[
 [/added to all the digits/i,9,'Digit operations'],[/blood relation|family members|generations of a family/i,6,'Family relationships'],
 [/circular table|around a circle/i,0,'Circular seating'],[/parallel rows/i,0,'Parallel rows'],
 [/flat.?\d|flats/i,1,'Floors and flats'],[/boxes.*stack/is,1,'Box stacking'],
 [/designation|senior to/i,1,'Designation hierarchy with attributes'],
 [/different months/i,1,'Month scheduling with attributes'],[/code language/i,4,'Letter coding'],
 [/different ages/i,8,'Age comparison'],[/pairs of letters/i,9,'Letter pairs']]
}
const issues=[],groups=new Map(),seen=new Set(),known=new Map()
const root='src/data/bank-papers'
const previous=['src/data/bank-sbi-2026.json',...(fs.existsSync(root)?fs.readdirSync(root).filter(n=>n.endsWith('.json')).map(n=>root+'/'+n):[])].map(read)
const norm=s=>s.replace(/\s+/g,' ').trim()
const key=q=>hash(JSON.stringify([q.section,norm(q.passage),norm(q.text),q.options])).slice(0,24)
for(const p of previous)for(const q of p.questions)known.set(key(q),[q.topic,q.subtopic])
const questions=rows.map((r,i)=>{
 const raw=r.section||r.subject||''
 const section=/english/i.test(raw)?'English':/quant|numerical|data analysis/i.test(raw)?'Quant':/reasoning|computer/i.test(raw)?'Reasoning':''
 const parts=(r.question??r.questionText??'').split(/\r?\nQuestion:\s*/i)
 const text=parts.pop().trim(),passage=parts.join('\n').replace(/^Comprehension:\(Que No\. [^)]+\)/i,'').trim()
 const options=Array.from('ABCDE',k=>String(r.options?.[k]??'').trim())
 const answer=Array.from('ABCDE').indexOf(r.correctOption)
 const solutionImages=(r.solutionImages||[]).map(({src,alt})=>({src,alt:alt||'',type:'img'}))
 const q={section,passage,text,options,answer,solution:r.solution?.trim()||'',avg:r.avgTime||'—',images:(r.images||[]).map(({src,alt})=>({src,alt:alt||'',type:'img'})),...(solutionImages.length?{solutionImages}:{})}
 const k=key(q),g=hash(section+'|'+norm(passage||text)).slice(0,16)
 const flag=reason=>issues.push({row:i+1,reason})
 if(!section||!text||!q.solution||answer<0||options.includes('')||new Set(options).size!==5)flag('Check section, stem, solution, five distinct choices and key')
 if(seen.has(k))flag('Duplicate question')
 seen.add(k)
 if(/^(Comprehension:)/i.test(text))flag('Check passage split')
 if(/(?:bar|line) graph|pie chart/i.test(passage)&&!q.images.length&&!passage.includes('| ---'))flag('Check missing figure')
 const matches=(rules[section]||[]).filter(([re])=>re.test(passage||text))
 const guess=matches.length===1?[syllabus[section][matches[0][1]],matches[0][2]]:[]
 const [topic,subtopic]=overrides[k]??overrides[g]??known.get(k)??guess
 Object.assign(q,{topic,subtopic})
 if(!syllabus[section]?.includes(topic)||!subtopic?.trim())flag('Needs classification')
 if(!groups.has(g))groups.set(g,{group:g,section,preview:norm(passage||text).slice(0,135),rows:[]})
 groups.get(g).rows.push({row:i+1,key:k,topic,subtopic})
 return q
})
if(rows.length!==Number(count))issues.push({reason:'Expected '+count+' questions, found '+rows.length})
const title=input.bank_name?.replace(/ Question Bank$/,'')||rows[0].testName||id
const summary={title,counts:Object.fromEntries(Object.keys(syllabus).map(s=>[s,questions.filter(q=>q.section===s).length])),classified:questions.filter(q=>q.topic&&q.subtopic).length,images:new Set(questions.flatMap(q=>q.images.map(i=>i.src))).size,issues:issues.length}
fs.writeFileSync(dir+'/review.json',json({summary,issues,groups:[...groups.values()]}))
const flagged=new Set(issues.map(x=>x.row))
fs.writeFileSync(dir+'/exceptions.json',json({issues,groups:[...groups.values()].filter(g=>g.rows.some(r=>flagged.has(r.row)))}))
console.log(summary,dir+'/review.json')
if(mode!=='--publish')process.exit(0)
if(issues.length)throw Error('Resolve review items before publishing')
const paper={id,title,questions}
const draft=dir+'/paper.json'
fs.writeFileSync(draft,json(paper))
execFileSync(process.execPath,['localize-bank-images.mjs',draft],{stdio:'inherit'})
const result=read(draft)
for(const old of previous){
 if(old.id===id&&json(old)===json(result)){console.log('Already imported');process.exit(0)}
 if(old.id===id||old.questions.map(key).join()===questions.map(key).join())throw Error('Existing paper or ID. Preserve attempts and inspect differences.')
}
fs.mkdirSync(root,{recursive:true})
fs.writeFileSync(root+'/'+id+'.json',json(result),{flag:'wx'})
console.log('Added',id)
