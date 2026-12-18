/** MP02 — storage-plane bootstrap, verified catalog registration and endpoint index.
 * No token persistence; public media requests never carry credentials.
 * Transfers run in destination GitHub Actions, not the user's browser.
 */
import { STORAGE_TARGETS, validateCatalog, validateEntry, keyOf, resolveSource, validId } from './media-catalog.js';

export const OWNER = 'jacobabrahammartin';
export const CONTROL = 'JAMosMediaPlayer';
export const BASE = new URL('https://' + OWNER + '.github.io/' + CONTROL + '/');
export const KINDS = Object.freeze(['audio', 'video']);
const WORKFLOW = '.github/workflows/mp02-migrate.yml';
const API = 'https://api.github.com';
const HASH = /^[a-f0-9]{64}$/;
const GIT = /^[a-f0-9]{40}$/;
const require = (condition, message) => { if (!condition) throw new Error(message); };
const textEncoder = new TextEncoder();
const pretty = value => JSON.stringify(value, null, 2) + '\n';
const fromBase64 = value => new TextDecoder('utf-8', {fatal:true}).decode(Uint8Array.from(atob(value.replace(/\s/g,'')), c=>c.charCodeAt(0)));
const toBase64 = value => {
  const bytes = textEncoder.encode(value);
  let result = '';
  for (let offset = 0; offset < bytes.length; offset += 16384) result += String.fromCharCode(...bytes.subarray(offset, offset+16384));
  return btoa(result);
};
export const repoPath = kind => {
  require(KINDS.includes(kind), 'Invalid storage kind.');
  return '/repos/' + OWNER + '/' + STORAGE_TARGETS[kind].repository;
};
export const targetRoot = kind => new URL('../' + STORAGE_TARGETS[kind].repository + '/', BASE);
export const shareURL = entry => new URL(entry.kind === 'audio' ? 'audio.html?a=' + entry.id : '?v=' + entry.id, BASE).href;
export const directURL = entry => resolveSource(entry.sources[0], BASE);

// #region Immutable inventory and manifests
export function validateInventory(plan) {
  require(plan?.schemaVersion === 1 && plan.pass === 'MP02' && plan.source?.repository === OWNER+'/JamOS-XR' && GIT.test(plan.source.ref), 'Invalid MP02 source inventory.');
  require(Array.isArray(plan.entries) && Array.isArray(plan.pending) && Array.isArray(plan.excluded), 'Incomplete inventory.');
  const seen = new Set();
  for (const item of [...plan.entries,...plan.pending]) {
    require(KINDS.includes(item.kind) && validId(item.id) && ['shared','web','xr','unassigned'].includes(item.scope), 'Invalid inventory identity.');
    require(typeof item.title === 'string' && item.title.trim() && item.title.length <= 150, 'Invalid inventory title.');
    require(typeof item.localPath === 'string' && !item.localPath.startsWith('/') && !item.localPath.includes('\\') && !item.localPath.split('/').some(s=>!s||s==='.'||s==='..'), 'Invalid local path.');
    require(!seen.has(keyOf(item)), 'Duplicate inventory identity.'); seen.add(keyOf(item));
  }
  for (const item of plan.entries) require(GIT.test(item.gitBlob) && item.sourcePath === 'site/'+item.localPath && Number.isSafeInteger(item.bytes) && item.bytes>0 && item.bytes<100*1024*1024 && (!item.sha256||HASH.test(item.sha256)), 'Invalid pinned blob.');
  return plan;
}

export function validateStorageManifest(plan, kind, manifest) {
  validateInventory(plan);
  require(KINDS.includes(kind) && manifest?.schemaVersion===1 && manifest.pass==='MP02' && manifest.kind===kind && manifest.source?.repository===plan.source.repository && manifest.source.ref===plan.source.ref && Array.isArray(manifest.entries), 'Storage manifest does not match the pinned migration.');
  const found=new Map();
  for (const entry of manifest.entries) {
    validateEntry(entry);
    require(entry.kind===kind && !entry.legacy && entry.sources.length===1 && entry.sources[0].target===kind && entry.sources[0].format===(kind==='audio'?'mp3':'mp4'), 'Invalid storage source.');
    require(!found.has(entry.id),'Duplicate storage entry.'); found.set(entry.id,entry);
  }
  return plan.entries.filter(item=>item.kind===kind).map(item=>{
    const entry=found.get(item.id), source=entry?.sources[0];
    require(entry && entry.title===item.title && entry.scope===item.scope && entry.localPath===item.localPath &&
      entry.sourceBlob===item.gitBlob && entry.sourceRef===plan.source.ref && entry.revision===item.gitBlob &&
      source.path===`streams/${kind}/${item.id}/${item.gitBlob}/${kind==='audio'?'track.mp3':'video.mp4'}` &&
      source.bytes===item.bytes && (!item.sha256||source.sha256===item.sha256) &&
      (item.preserveLocal!==true||entry.preserveLocal===true), 'Storage metadata mismatch: '+item.id);
    return entry;
  });
}

export function mergeRegistered(catalog, incoming) {
  validateCatalog(catalog);
  const byKey=new Map(catalog.entries.map(e=>[keyOf(e),e]));
  for (const entry of incoming) {
    validateEntry(entry);
    const previous=byKey.get(keyOf(entry));
    // The MP01 Start pilot is promoted only if the byte-identical original is verified.
    const pilot = previous?.id==='start' && previous.kind==='audio' && previous.sources[0].target===undefined &&
      previous.sources[0].sha256===entry.sources[0].sha256;
    require(!previous || JSON.stringify(previous)===JSON.stringify(entry) || pilot,
      'Existing catalog ID conflicts with migration: '+keyOf(entry));
    byKey.set(keyOf(entry),entry);
  }
  return validateCatalog({...catalog,entries:[...byKey.values()]});
}

export async function verifyProgressive(entry, fetcher=globalThis.fetch.bind(globalThis)) {
  const source=entry.sources[0], url=directURL(entry);
  const expectedType=entry.kind==='audio'?'audio/':'video/';
  for (const offset of [0,source.bytes-1]) {
    const response=await fetcher(url,{method:'GET',headers:{Range:`bytes=${offset}-${offset}`},cache:'no-store',redirect:'error',credentials:'omit',signal:AbortSignal.timeout(20000)});
    const range=response.headers.get('content-range')??'', mime=response.headers.get('content-type')??'';
    try {
      require(response.status===206 && range===`bytes ${offset}-${offset}/${source.bytes}` && mime.toLowerCase().startsWith(expectedType), 'Hosted byte range or MIME type failed: '+keyOf(entry));
      const advertised=response.headers.get('content-length');
      require(advertised===null||advertised==='1','Incorrect response length.');
      const data=await response.arrayBuffer();
      require(data.byteLength===1,'Range did not return exactly one byte: '+keyOf(entry));
    } finally { if (!response.bodyUsed) await response.body?.cancel(); }
  }
  return entry;
}
// #endregion

// #region GitHub control-plane transactions
export class GitHub {
  #token;
  #fetch;
  constructor(token, fetcher=globalThis.fetch) {
    require(typeof token==='string' && token.trim().length>0,'Enter your GitHub token locally.');
    this.#token=token.trim();
    // Window.fetch is a Web IDL method. Storing it directly and invoking it as
    // this.#fetch would bind the GitHub instance, causing Illegal invocation.
    this.#fetch=fetcher.bind(globalThis);
  }
  destroy(){ this.#token=''; }
  async request(path, method='GET', body, allow404=false) {
    require(path.startsWith('/') && !path.startsWith('//') && !path.includes('\\'),'Unsafe API path.');
    require(this.#token,'Connection closed.');
    const response=await this.#fetch(API+path,{method,headers:{Authorization:'Bearer '+this.#token,Accept:'application/vnd.github+json','Content-Type':'application/json','X-GitHub-Api-Version':'2022-11-28'},...(body===undefined?{}:{body:JSON.stringify(body)}),redirect:'error',cache:'no-store',signal:AbortSignal.timeout(60000)});
    if(allow404 && response.status===404)return null;
    if(!response.ok) {
      // Never print response bodies: no credential or arbitrary server data in UI.
      const hint=response.status===401?'GitHub rejected this credential. Enter a valid, unexpired token.':response.status===403?'GitHub denied the operation. Check repository access and the required write permissions.':'Check token permissions or repository state.';
      throw Error(method+' '+path+' returned HTTP '+response.status+'. '+hint);
    }
    return response.status===204?null:response.json();
  }
  async checkOwner(){
    const user=await this.request('/user');
    require(user.login?.toLowerCase()===OWNER,'Token must belong to '+OWNER+'.');
    const repo=await this.request('/repos/'+OWNER+'/'+CONTROL);
    require(repo.permissions?.push,'Token cannot update the control-plane catalog.');
    return user.login;
  }
  async getFile(repo,path){
    return this.request(repo+'/contents/'+path+'?ref=main','GET',undefined,true);
  }
  async ensureTarget(kind, assets, report=()=>{}) {
    const repo=repoPath(kind), name=STORAGE_TARGETS[kind].repository;
    let info=await this.request(repo,'GET',undefined,true), created=false;
    if(!info){
      report('Creating public storage repository '+name+'…');
      info=await this.request('/user/repos','POST',{name,private:false,auto_init:true,description:'JAMos '+kind+' storage — MP02 immutable streamed media',has_issues:false,has_projects:false,has_wiki:false});
      created=true;
    }
    require(info.full_name?.toLowerCase()===(OWNER+'/'+name).toLowerCase() && info.private===false && info.default_branch==='main' && info.permissions?.push!==false,'Unexpected storage repository. No changes made.');
    const marker=await this.getFile(repo,'mp02/storage.json');
    const expectedMarker={schemaVersion:1,owner:OWNER,control:CONTROL,kind};
    if(marker){
      const existing=JSON.parse(fromBase64(marker.content));
      require(JSON.stringify(existing)===JSON.stringify(expectedMarker),'Existing repository belongs to a different deployment.');
    } else {
      const listing=await this.request(repo+'/contents?ref=main');
      require(Array.isArray(listing) && listing.every(item=>item.type==='file' && ['README.md'].includes(item.name)), 'Refusing to initialize a nonempty unmarked repository.');
    }
    const desired={
      'mp02/storage.json':pretty(expectedMarker),
      'mp02/inventory.json':assets.inventory,
      'mp02/migrate.py':assets.python,
      [WORKFLOW]:assets.workflow.replaceAll('__STORAGE_KIND__',kind),
      '.nojekyll':'',
    };
    const changes=[];
    for (const [path,content] of Object.entries(desired)) {
      const old=await this.getFile(repo,path);
      if(!old || fromBase64(old.content)!==content)changes.push({path,mode:'100644',type:'blob',content});
    }
    if(changes.length){
      // One commit, using the current branch as a lease. Never force an update.
      const head=await this.request(repo+'/git/ref/heads/main');
      const parent=head.object.sha;
      const commit=await this.request(repo+'/git/commits/'+parent);
      const tree=await this.request(repo+'/git/trees','POST',{base_tree:commit.tree.sha,tree:changes});
      const next=await this.request(repo+'/git/commits','POST',{message:'MP02: initialize '+kind+' storage',tree:tree.sha,parents:[parent]});
      await this.request(repo+'/git/refs/heads/main','PATCH',{sha:next.sha,force:false});
    }
    const pages=await this.request(repo+'/pages','GET',undefined,true);
    if(!pages){
      report('Enabling GitHub Actions Pages for '+name+'…');
      await this.request(repo+'/pages','POST',{build_type:'workflow'});
    } else require(pages.build_type==='workflow','Existing Pages source is not GitHub Actions; refusing to change it automatically.');
    report((created?'Created ':'Initialized ')+name+'.');
    return {kind,repo,name,updated:created||changes.length>0||!pages};
  }
  async status(kind) {
    const repo=repoPath(kind);
    const info=await this.request(repo,'GET',undefined,true);
    if(!info)return {kind,state:'not-created'};
    const runs=await this.request(repo+'/actions/workflows/mp02-migrate.yml/runs?per_page=5','GET',undefined,true);
    const latest=runs?.workflow_runs?.[0];
    return {kind,state:latest?.status==='completed'?latest.conclusion:latest?.status??'initialized',run:latest?.html_url??null};
  }
  async dispatch(kind, updated=false){
    const state=await this.status(kind);
    if(state.state==='success'&&!updated)return state;
    if(['queued','in_progress','waiting','requested','pending'].includes(state.state))return state;
    await this.request(repoPath(kind)+'/actions/workflows/mp02-migrate.yml/dispatches','POST',{ref:'main',inputs:{mode:'migrate'}});
    return {kind,state:'dispatched'};
  }
  async register(entries){
    const repo='/repos/'+OWNER+'/'+CONTROL;
    const old=await this.getFile(repo,'media-catalog.json');
    require(old?.sha,'Control catalog unavailable.');
    const catalog=validateCatalog(JSON.parse(fromBase64(old.content)));
    const merged=mergeRegistered(catalog,entries);
    if(JSON.stringify(merged)===JSON.stringify(catalog))return {changed:false,catalog};
    const result=await this.request(repo+'/contents/media-catalog.json','PUT',{message:'MP02: register individually verified audio/video streams',content:toBase64(pretty(merged)),sha:old.sha,branch:'main'});
    return {changed:true,commit:result?.commit?.sha,catalog:merged};
  }
}
// #endregion

// #region Public UI (one task at a time; no media preload)
const getPublic=async url=>{
  const response=await fetch(url,{cache:'no-store',redirect:'error',credentials:'omit',signal:AbortSignal.timeout(20000)});
  require(response.ok,'Not yet available: '+new URL(url).pathname+' (HTTP '+response.status+')');
  return response;
};
const readPublic=async path=>(await getPublic(new URL(path,BASE))).text();
export async function loadBootstrap() {
  const [inventory,python,workflow]=await Promise.all(['mp02/inventory.json','mp02/migrate.py','mp02/storage-workflow.yml'].map(readPublic));
  const plan=validateInventory(JSON.parse(inventory));
  require(workflow.includes('__STORAGE_KIND__')&&python.includes('def migrate('),'Bootstrap files not present.');
  return {plan,inventory,python,workflow};
}
export function attachUI() {
  const $=id=>document.getElementById(id);
  let plan, phase='idle';
  const report=message=>{$('status').textContent=message;const setup=$('setupStatus');if(setup)setup.textContent=message;};
  const controls=['initialize','check','register','refresh','clear'];
  function busy(value){phase=value;controls.forEach(id=>{$(id).disabled=value!=='idle';});$('token').disabled=value!=='idle';}
  const task=fn=>async()=>{if(phase!=='idle')return;busy('running');try{await fn();}catch(error){report(error instanceof Error?error.message:'Operation failed.');}finally{busy('idle');}};
  const authed=async fn=>{const api=new GitHub($('token').value);try{await api.checkOwner();return await fn(api);}finally{api.destroy();}};
  function link(href,label){const a=document.createElement('a');a.href=href;a.textContent=label;a.target='_blank';a.rel='noopener noreferrer';return a;}
  const textNode=(tag,text)=>{const node=document.createElement(tag);node.textContent=text;return node;};
  function showStates(states){
    $('targets').replaceChildren(...states.map(({kind,state,run})=>{
      const li=document.createElement('li');li.append(textNode('strong',kind.toUpperCase()+': '),document.createTextNode(state+' '));
      li.append(link('https://github.com/'+OWNER+'/'+STORAGE_TARGETS[kind].repository+'/actions','Actions'));
      if(typeof run==='string' && run.startsWith('https://github.com/'+OWNER+'/'+STORAGE_TARGETS[kind].repository+'/actions/'))li.append(document.createTextNode(' · '),link(run,'Latest run'));
      return li;
    }));
  }
  async function refresh(){
    plan=plan??(await loadBootstrap()).plan;
    const catalog=validateCatalog(JSON.parse(await readPublic('media-catalog.json')));
    const index=new Map(catalog.entries.map(entry=>[keyOf(entry),entry]));
    const count=plan.entries.filter(item=>index.get(keyOf(item))?.sources[0]?.target===item.kind).length;
    $('count').textContent=count+' / '+plan.entries.length+' source files registered in public catalog';
    $('inventory').replaceChildren(...[...plan.entries,...plan.pending].map(item=>{
      const li=document.createElement('li'),entry=index.get(keyOf(item));
      li.append(textNode('strong',item.title),textNode('small',item.kind+' · '+item.scope+' · '+item.localPath));
      if(entry){
        const label=entry.sources[0].target===item.kind?'Hosted':'Existing pilot';
        li.append(textNode('span',label+' · '),link(directURL(entry),'Direct stream'),document.createTextNode(' · '),link(shareURL(entry),'Play'));
      }else li.append(textNode('span',item.reason?'Pending original file':'Awaiting verified migration'));
      return li;
    }));
    return count;
  }
  $('initialize').onclick=task(async()=>{
    require(location.origin===BASE.origin && location.pathname.startsWith(BASE.pathname),'Open the live, official JAMos publisher to use your token.');
    const assets=await loadBootstrap();plan=assets.plan;
    await authed(async api=>{
      // Set both targets up first. An error never deletes an initialized target.
      const targets=[];
      for(const kind of KINDS)targets.push(await api.ensureTarget(kind,assets,report));
      const states=[];
      for(const {kind,updated} of targets){
        report('Starting '+kind+' migration on GitHub Actions…');
        states.push(await api.dispatch(kind,updated));
      }
      showStates(states);
    });
    report('Migration dispatched. GitHub now handles the large transfers. Return after both Actions runs succeed, then select Verify & register.');
  });
  $('check').onclick=task(async()=>{await authed(async api=>showStates(await Promise.all(KINDS.map(kind=>api.status(kind)))));report('Storage status updated. Check the Actions links for progress.');});
  $('register').onclick=task(async()=>{
    require(location.origin===BASE.origin && location.pathname.startsWith(BASE.pathname),'Open the live official publisher.');
    plan=plan??(await loadBootstrap()).plan;
    report('Validating both published manifests…');
    const entries=(await Promise.all(KINDS.map(async kind=>validateStorageManifest(plan,kind,await (await getPublic(new URL('storage-manifest.json',targetRoot(kind)))).json())))).flat();
    // Read only two single-byte ranges per file; no large browser downloads.
    let completed=0;
    for(const entry of entries){await verifyProgressive(entry);$('progress').value=++completed/entries.length;report('Verified '+completed+'/'+entries.length+': '+entry.title);}
    const result=await authed(api=>api.register(entries));
    await refresh();
    report(result.changed?'Catalog committed ('+result.commit?.slice(0,12)+'). Wait for Pages to deploy, then Refresh public links.':'All verified media already registered. Refresh public links if deployment is pending.');
  });
  $('refresh').onclick=task(async()=>{await refresh();report('Public catalog refreshed. Only registered assets have playback links.');});
  $('clear').onclick=()=>{$('token').value='';report('Token cleared from this page.');};
  void task(async()=>{await refresh();report('Inventory loaded. Initialize storage with your local GitHub token when ready.');})();
}
if(typeof document!=='undefined' && document.getElementById('initialize'))attachUI();
// #endregion
