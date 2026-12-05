import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const html=readFileSync(new URL('../public/index.html',import.meta.url),'utf8');
const start=html.indexOf('    const results=new Array(pages.length);');
const end=html.indexOf('    if(payload.analysis',start);
assert.ok(start>=0&&end>start);
const run=Function('pages','pageTexts','send','statusBox','conversionNotes','return (async()=>{'+html.slice(start,end)+';return {results,payload};})()');
test('browser processes at most three pages concurrently and preserves page order',async()=>{
 const pages=Array.from({length:9},(_,i)=>String(i));
 let active=0,peak=0,calls=[];
 const send=async body=>{
  calls.push(body.mode);
  if(body.mode==='merge')return {analysis:{},merged:body.results};
  active++;peak=Math.max(peak,active);
  await new Promise(resolve=>setTimeout(resolve,Number(body.pages[0])%3===0?8:1));
  active--;
  return {pageResult:JSON.stringify({page_type:'electricity_costs',page:Number(body.pages[0]),pdf_cost_rows_verified:false})};
 };
 const notes=[];
 const r=await run(pages,pages.map(()=>''),send,{},notes);
 assert.equal(peak,3);
 assert.deepEqual(r.payload.merged.map(JSON.parse).map(p=>p.page),[0,1,2,3,4,5,6,7,8]);
 assert.equal(calls.length,12);
 assert.equal(calls.filter(x=>x==='retry_costs').length,2);
 assert.equal(calls.at(-1),'merge');
 assert.equal(notes.length,1);
});
test('transient retries count against the same budget; merge retains a slot',async()=>{
 const pages=Array.from({length:9},(_,i)=>String(i));let failed=false,calls=[];
 const send=async body=>{
  calls.push(body.mode);
  if(body.mode==='merge')return {analysis:{}};
  if(body.mode==='page'&&body.pages[0]==='0'&&!failed){failed=true;const e=new Error('temporary');e.status=502;throw e;}
  return {pageResult:JSON.stringify({page_type:'gas_costs',pdf_cost_rows_verified:false})};
 };
 await run(pages,pages.map(()=>''),send,{},[]);
 assert.equal(calls.length,12);
 assert.equal(calls.filter(x=>x==='page').length,10);
 assert.equal(calls.filter(x=>x==='retry_costs').length,1);
 assert.equal(calls.at(-1),'merge');
});

test('eleven pages allow two retries plus a final merge',async()=>{
 const pages=Array.from({length:11},(_,i)=>String(i)),calls=[];
 const send=async body=>{
  calls.push(body.mode);
  if(body.mode==='merge')return {analysis:{},merged:body.results};
  return {pageResult:JSON.stringify({page_type:'electricity_costs',page:Number(body.pages[0]),pdf_cost_rows_verified:false})};
 };
 const r=await run(pages,pages.map(()=>''),send,{},[]);
 assert.equal(r.payload.merged.length,11);
 assert.equal(calls.filter(x=>x==='retry_costs').length,2);
 assert.equal(calls.length,14);
 assert.equal(calls.at(-1),'merge');
});


test('limited retries prioritize conflicting and empty tables over partial tables',async()=>{
 const pages=Array.from({length:11},(_,i)=>String(i)),retried=[];
 const send=async body=>{
  if(body.mode==='merge')return {analysis:{}};
  const i=Number(body.pages[0]);
  if(body.mode==='retry_costs')retried.push(i);
  return {pageResult:JSON.stringify({page_type:'electricity_costs',cost_rows:i===9?[]:[{}],cost_conflict:i===10,pdf_cost_rows_verified:false})};
 };
 await run(pages,pages.map(()=>''),send,{},[]);
 assert.deepEqual(retried,[10,9]);
});
