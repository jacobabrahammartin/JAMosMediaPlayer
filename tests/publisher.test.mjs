import {readFile,writeFile,unlink,mkdtemp,rm} from 'node:fs/promises';
import {execFileSync} from 'node:child_process';
import {tmpdir} from 'node:os';
import {createHash} from 'node:crypto';
import assert from 'node:assert/strict';
import {pathToFileURL,fileURLToPath} from 'node:url';
import path from 'node:path';
const root=fileURLToPath(new URL('../',import.meta.url));
const body=await readFile(path.join(root,'developer.html'),'utf8');
const source=body.split('<script type="module">')[1].split('</script>')[0];
const temp=path.join(root,'.publisher-test.mjs');
const catalog=JSON.parse(await readFile(path.join(root,'media-catalog.json'),'utf8'));
const pilot=catalog.entries.find(e=>e.kind==='audio'&&e.id==='start');
const audioPath=path.join(root,pilot.sources[0].path);
const audio=await readFile(audioPath);
const scratch=await mkdtemp(path.join(tmpdir(),'jamos-publisher-'));
const zipPath=path.join(scratch,'pilot.zip');
execFileSync('python',[path.join(root,'tools/media_pipeline.py'),'prepare',audioPath,zipPath,'--kind','audio','--id','start','--title','Start','--scope','web']);
const zip=await readFile(zipPath);
const elements=new Map();
globalThis.document={getElementById:id=>{
 if(!elements.has(id))elements.set(id,{value:'',textContent:'',hidden:false,disabled:false,files:[],addEventListener(){}});
 return elements.get(id);
},createElement: type=>{
 assert.equal(type,'audio');let value='';return {duration:78.889796,onloadedmetadata:null,onerror:null,preload:'',set src(v){value=v;queueMicrotask(()=>this.onloadedmetadata?.())},get src(){return value},removeAttribute(){value=''},load(){}};
}};
globalThis.window={addEventListener(){}};
globalThis.FileReader=class {readAsDataURL(blob){blob.arrayBuffer().then(b=>{this.result='data:application/octet-stream;base64,'+Buffer.from(b).toString('base64');this.onload()}).catch(()=>this.onerror())}};
const oldsha='a'.repeat(40),oldtree='b'.repeat(40),newtree='c'.repeat(40),newsha='d'.repeat(40);
const prior=Buffer.from(JSON.stringify(catalog));
let records=[],blobs=new Map(), updates=0;
globalThis.fetch=async (url,opts={})=>{
 const p=String(url).split('/repos/jacobabrahammartin/JAMosMediaPlayer')[1],body=opts.body?JSON.parse(opts.body):null;
 let result;
 if(p==='/git/ref/heads/main')result={object:{sha:oldsha}};
 else if(p==='/git/commits/'+oldsha)result={tree:{sha:oldtree}};
 else if(p==='/git/trees/'+oldtree+'?recursive=1')result={truncated:false,tree:[{path:'media-catalog.json',type:'blob',size:prior.length}]};
 else if(p==='/contents/media-catalog.json?ref=main')result={content:prior.toString('base64')};
 else if(p==='/git/blobs'){const bytes=Buffer.from(body.content,'base64'),sha=createHash('sha1').update('blob '+bytes.length+'\0').update(bytes).digest('hex');blobs.set(sha,bytes);result={sha}}
 else if(p==='/git/trees'){records=body.tree;result={sha:newtree}}
 else if(p==='/git/trees/'+newtree+'?recursive=1')result={truncated:false,tree:records};
 else if(p==='/git/commits')result={sha:newsha};
 else if(p==='/git/refs/heads/main'){assert.equal(body.force,false);updates++;result={object:{sha:newsha}}}
 else throw Error('Unexpected API '+p);
 return new Response(JSON.stringify(result),{status:200,headers:{'Content-Type':'application/json'}});
};
try{
 await writeFile(temp,source+'\nexport {buildStreamPackage, publish};\n');
 const {buildStreamPackage,publish}=await import(pathToFileURL(temp));
 const result=await buildStreamPackage(new File([zip],'start-mp01.zip'));
 assert.equal(result.entry.id,'start');assert.deepEqual(Buffer.from([...result.files.values()][0]),audio);
 const bad=Buffer.from(zip);bad[bad.length-1]^=255;await assert.rejects(buildStreamPackage(new File([bad],'bad.zip')));
 const el=id=>document.getElementById(id);
 el('token').value='MOCK-CREDENTIAL';el('kind').value='audio';el('title').value='Test independent audio';el('slug').value='test-independent-audio';el('scope').value='web';el('file').files=[new File([audio],'start.mp3')];
 await publish();
 assert.equal(updates,1);assert.equal(records.length,2);
 const upload=records.find(e=>e.path.endsWith('track.mp3'));
 assert.deepEqual(blobs.get(upload.sha),audio);
 const updated=JSON.parse(blobs.get(records.find(e=>e.path==='media-catalog.json').sha));
 assert.equal(updated.entries.length,catalog.entries.length+1);
 console.log('PASS original MP3 browser publisher transaction; exact bytes, verified tree and one non-forced branch update (mock GitHub).');
 console.log('PASS Python-to-browser ZIP compatibility and invalid ZIP rejection.');
}finally{await unlink(temp).catch(()=>{});await rm(scratch,{recursive:true,force:true})}
