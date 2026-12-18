import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {validateInventory,validateStorageManifest,mergeRegistered,verifyProgressive,GitHub,BASE,directURL,shareURL,repoPath} from '../storage-manager.js';
import {validateEntry,resolveSource} from '../media-catalog.js';
const plan=validateInventory(JSON.parse(readFileSync(new URL('../mp02/inventory.json',import.meta.url))));
const catalog=JSON.parse(readFileSync(new URL('../media-catalog.json',import.meta.url)));
const source=(item)=>({id:item.id,title:item.title,kind:item.kind,scope:item.scope,revision:item.gitBlob,localPath:item.localPath,sourceRef:plan.source.ref,sourceBlob:item.gitBlob,...(item.preserveLocal?{preserveLocal:true}:{}),duration:item.duration??20,sources:[{format:item.kind==='audio'?'mp3':'mp4',target:item.kind,path:`streams/${item.kind}/${item.id}/${item.gitBlob}/${item.kind==='audio'?'track.mp3':'video.mp4'}`,bytes:item.bytes,sha256:item.sha256??(item.id==='start'?catalog.entries.find(e=>e.id==='start').sources[0].sha256:'a'.repeat(64))}]});
const manifest=kind=>({schemaVersion:1,pass:'MP02',kind,source:plan.source,entries:plan.entries.filter(x=>x.kind===kind).map(source)});
const entries=()=>['audio','video'].flatMap(k=>validateStorageManifest(plan,k,manifest(k)));
test('all 36 pinned assets plus four deferred; local sound exclusions',()=>{
 assert.equal(plan.entries.filter(e=>e.kind==='video').length,23);
 assert.equal(plan.entries.filter(e=>e.kind==='audio').length,13);
 assert.equal(plan.pending.length,4);assert.equal(plan.excluded.length,13);
 assert.equal(plan.entries.find(e=>e.id==='boot-tone').preserveLocal,true);
 assert.equal(plan.entries.find(e=>e.id==='tetris-gateway-background').scope,'xr');
 assert.equal(new Set(entries().map(directURL)).size,36);
 assert.equal(new Set(entries().map(shareURL)).size,36);
});
test('explicit sibling targets and legacy URLs preserved',()=>{
 const a=entries()[0];assert.match(directURL(a),/JAMosMediaAudio\/streams\/audio\//);
 assert.match(shareURL(a),/JAMosMediaPlayer\/audio.html\?a=/);
 assert.throws(()=>resolveSource({...a.sources[0],target:'https://evil.test'},BASE));
 assert.throws(()=>resolveSource({...a.sources[0],target:'video'},BASE));
 assert.throws(()=>validateEntry({...a,sources:[{...a.sources[0],target:'video'}]}));
 assert.match(resolveSource(catalog.entries[0].sources[0],BASE),/JAMosMediaPlayer\/media\//);
});
test('manifest scope, identity, hash and complete inventory required',()=>{
 for(const change of [m=>m.entries.pop(),m=>m.entries[0].scope='xr',m=>m.entries[0].sources[0].bytes++,m=>m.entries[0].sourceBlob='b'.repeat(40),m=>m.entries[0].sources[0].sha256='b'.repeat(64)]){
  const m=manifest('video');change(m);assert.throws(()=>validateStorageManifest(plan,'video',m));
 }
});
test('catalog promotion preserves legacy presentations and rejects collisions',()=>{
 const result=mergeRegistered(catalog,entries());
 assert.equal(result.entries.length,38);assert.deepEqual(result.entries.slice(0,2),catalog.entries.slice(0,2));
 assert.equal(result.entries.find(x=>x.id==='start').sources[0].target,'audio');
 assert.deepEqual(mergeRegistered(result,entries()),result);
 const changed=structuredClone(entries());changed[0].title='Conflicting title';
 assert.throws(()=>mergeRegistered(result,changed));
 const fake=structuredClone(entries());fake.find(e=>e.id==='start').sources[0].sha256='f'.repeat(64);
 assert.throws(()=>mergeRegistered(catalog,fake));
});
test('both first and last byte verified without credentials or full-file download',async()=>{
 const e=entries()[0],seen=[];
 const fetcher=async(url,options)=>{
  assert.equal(url,directURL(e));assert.equal(options.credentials,'omit');assert.ok(!options.headers.Authorization);
  const n=Number(options.headers.Range.match(/bytes=(\d+)-/)[1]);seen.push(n);
  return new Response(Uint8Array.of(0),{status:206,headers:{'Content-Range':`bytes ${n}-${n}/${e.sources[0].bytes}`,'Content-Type':'audio/mpeg','Content-Length':'1'}});
 };
 await verifyProgressive(e,fetcher);assert.deepEqual(seen,[0,e.sources[0].bytes-1]);
 await assert.rejects(verifyProgressive(e,async()=>new Response('bad',{status:200})));
});
test('new repo bootstrap, Pages activation, dispatch and atomic registration are bounded',async()=>{
 const repos=new Map(),records=[],central=repoPath('audio').replace('JAMosMediaAudio','JAMosMediaPlayer');
 const sha='a'.repeat(40),base='b'.repeat(40),tree='c'.repeat(40),next='d'.repeat(40);
 const reply=(obj,status=200)=>new Response(status===204?null:JSON.stringify(obj),{status,headers:{'Content-Type':'application/json'}});
 const request=async(url,opts)=>{
   assert.ok(url.startsWith('https://api.github.com/'));assert.equal(opts.headers.Authorization,'Bearer LOCAL-TEST-TOKEN');assert.equal(opts.redirect,'error');
   const p=url.slice('https://api.github.com'.length), body=opts.body?JSON.parse(opts.body):null;
   records.push([opts.method,p,body]);
   if(p==='/user')return reply({login:'jacobabrahammartin'});
   if(p===central)return reply({permissions:{push:true}});
   if(p===central+'/contents/media-catalog.json?ref=main')return reply({sha,content:Buffer.from(JSON.stringify(catalog)).toString('base64')});
   if(p===central+'/contents/media-catalog.json'&&opts.method==='PUT'){assert.equal(body.sha,sha);assert.equal(JSON.parse(Buffer.from(body.content,'base64')).entries.length,38);return reply({commit:{sha:next}});}
   if(p==='/user/repos'){
      const r={name:body.name,full_name:'jacobabrahammartin/'+body.name,private:body.private,default_branch:'main',permissions:{push:true},files:new Map(),pages:false};
      repos.set('/repos/'+r.full_name,r);return reply({...r,files:undefined},201);
   }
   const pair=[...repos].find(([r])=>p===r||p.startsWith(r+'/'));
   if(!pair)return reply({},404);
   const [root,r]=pair,rest=p.slice(root.length);
   if(!rest)return reply({...r,files:undefined});
   if(rest==='/contents?ref=main')return reply([{name:'README.md',type:'file'}]);
   if(rest.startsWith('/contents/')){
      const file=rest.slice('/contents/'.length).split('?')[0];
      return r.files.has(file)?reply({content:Buffer.from(r.files.get(file)).toString('base64')}):reply({},404);
   }
   if(rest==='/git/ref/heads/main')return reply({object:{sha}});
   if(rest==='/git/commits/'+sha)return reply({tree:{sha:base}});
   if(rest==='/git/trees'){assert.equal(body.base_tree,base);body.tree.forEach(x=>r.files.set(x.path,x.content));return reply({sha:tree});}
   if(rest==='/git/commits'){assert.deepEqual(body.parents,[sha]);return reply({sha:next});}
   if(rest==='/git/refs/heads/main'){assert.equal(body.force,false);return reply({object:{sha:next}});}
   if(rest==='/pages'&&opts.method==='GET')return r.pages?reply({build_type:'workflow'}):reply({},404);
   if(rest==='/pages'&&opts.method==='POST'){assert.equal(body.build_type,'workflow');r.pages=true;return reply({},201);}
   if(rest.includes('/runs?'))return reply({workflow_runs:[]});
   if(rest.endsWith('/dispatches')){assert.equal(body.inputs.mode,'migrate');return reply({},204);}
   throw Error('Unexpected '+p);
 };
 const gh=new GitHub('LOCAL-TEST-TOKEN',request);
 await gh.checkOwner();
 const assets={inventory:JSON.stringify(plan),python:'def migrate(): pass',workflow:'kind: __STORAGE_KIND__'};
 for(const kind of ['audio','video']){await gh.ensureTarget(kind,assets);await gh.dispatch(kind);}
 assert.equal(repos.size,2);
 assert.equal(records.filter(x=>x[0]==='POST'&&x[1]==='/user/repos').length,2);
 const commits=records.filter(x=>x[1].endsWith('/git/commits')&&x[0]==='POST').length;
 for(const kind of ['audio','video'])await gh.ensureTarget(kind,assets);
 assert.equal(records.filter(x=>x[1].endsWith('/git/commits')&&x[0]==='POST').length,commits);
 assert.equal((await gh.register(entries())).changed,true);
 gh.destroy();await assert.rejects(gh.checkOwner());
});

test('native Window.fetch receiver is preserved for GitHub API calls',async()=>{
  let observed=0;
  // Browser Web IDL native fetch validates its receiver. Node fetch and arrow
  // mocks are lenient, so explicitly model Chrome's receiver check.
  function windowFetch(url,options){
    if(this!==globalThis)throw new TypeError("Failed to execute 'fetch' on 'Window': Illegal invocation");
    assert.equal(url,'https://api.github.com/user');
    assert.equal(options.method,'GET');
    assert.equal(options.headers.Authorization,'Bearer TEST-RECEIVER-ONLY');
    observed++;
    return Promise.resolve(new Response(JSON.stringify({login:'jacobabrahammartin'}),{status:200}));
  }
  const client=new GitHub('TEST-RECEIVER-ONLY',windowFetch);
  assert.deepEqual(await client.request('/user'),{login:'jacobabrahammartin'});
  assert.equal(observed,1);
  client.destroy();
});
