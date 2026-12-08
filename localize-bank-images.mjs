import {readFile,writeFile,mkdir} from 'node:fs/promises'
import {createHash} from 'node:crypto'

// Run from the project root after preparing a Bank Corner paper.
const file=process.argv[2]
if(!file) throw Error('Usage: node localize-bank-images.mjs src/data/bank-paper.json')
const paper=JSON.parse(await readFile(file,'utf8'))
if(!/^[a-z0-9_-]+$/i.test(paper.id)) throw Error('Invalid paper ID')
const cache=new Map()
const formats={'image/png':'.png','image/jpeg':'.jpg','image/webp':'.webp','image/gif':'.gif','image/avif':'.avif'}
for(const q of paper.questions){
 for(const image of [...(q.images??[]),...(q.solutionImages??[])]){
  const src=image.src
  if(/^\/bank\/images\/[\w/-]+\.\w+$/.test(src)){
   await readFile('public'+src)
   continue
  }
  if(!cache.has(src)){
   let bytes,ext
   const embedded=/^data:(image\/[a-z]+);base64,([a-zA-Z0-9+/=\s]+)$/.exec(src)
   if(embedded){
    ext=formats[embedded[1]]
    bytes=Buffer.from(embedded[2],'base64')
   }else{
   const url=new URL(src)
   if(url.protocol!=='https:'||url.hostname!=='storage.googleapis.com'||!url.pathname.startsWith('/tb-img/')) throw Error('Unsupported image source')
   const response=await fetch(url,{redirect:'error',signal:AbortSignal.timeout(30000)})
   ext=formats[response.headers.get('content-type')?.split(';')[0]]
   if(!response.ok||!ext) throw Error('Cannot download image: '+src)
   bytes=Buffer.from(await response.arrayBuffer())
   }
   if(!ext)throw Error("Unsupported image format")
   if(!bytes.length) throw Error('Empty image')
   const dir='/bank/images/'+paper.id
   const path=dir+'/'+createHash('sha256').update(bytes).digest('hex')+ext
   await mkdir('public'+dir,{recursive:true})
   await writeFile('public'+path,bytes)
   cache.set(src,path)
  }
  image.src=cache.get(src)
 }
}
await writeFile(file,JSON.stringify(paper,null,2)+'\n')


