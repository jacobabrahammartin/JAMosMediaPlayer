import {test} from "node:test";
import assert from "node:assert/strict";
import {validateEntry,validateCatalog,mergeEntry,findMedia,resolveSource} from "../media-catalog.js";
import {readFileSync} from "node:fs";
const catalog=JSON.parse(readFileSync(new URL("../media-catalog.json",import.meta.url)));
const original=findMedia(catalog,"audio","start");
const copy=()=>structuredClone(original);
test("legacy presentations and pilot audio coexist",()=>{
 assert.equal(validateCatalog(catalog).entries.length,3);
 assert.equal(findMedia(catalog,"video","polydeck-strata-presentation").legacy,true);
 assert.equal(original.scope,"web");
});
test("metadata and source traversal rejected",()=>{
 for(const path of ["../track.mp3","https://other.test/x.mp3","streams/audio/start/../track.mp3","streams/video/start/x/track.mp3","streams/audio/start/"+original.revision+"/evil.js"]){
  const item=copy();item.sources[0].path=path;assert.throws(()=>validateEntry(item));
 }
 assert.throws(()=>validateEntry({...copy(),scope:"everything"}));
 assert.throws(()=>validateEntry({...copy(),revision:"../new"}));
 assert.throws(()=>validateEntry({...copy(),sources:[{...copy().sources[0],sha256:"fake"}]}));
});
test("duplicate keys rejected; kind namespaces independent",()=>{
 assert.throws(()=>validateCatalog({...catalog,entries:[...catalog.entries,copy()]}));
 const item=copy(),rev="next-revision";item.revision=rev;item.sources[0].path=`streams/audio/start/${rev}/track.mp3`;
 const merged=mergeEntry(catalog,item);assert.equal(merged.entries.length,3);assert.equal(findMedia(merged,"audio","start").revision,rev);assert.equal(original.revision,copy().revision);
 assert.throws(()=>mergeEntry(catalog,copy()));
});
test("same origin host subpath remains intact",()=>{
 const result=resolveSource(original.sources[0],new URL("https://jacobabrahammartin.github.io/JAMosMediaPlayer/"));
 assert.match(result,/^https:\/\/jacobabrahammartin.github.io\/JAMosMediaPlayer\/streams\/audio\/start\//);
 assert.throws(()=>resolveSource({path:"../bad.mp3"}));
});
