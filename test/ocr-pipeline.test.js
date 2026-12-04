import test from 'node:test';
import assert from 'node:assert/strict';
import {recognizeMissingPages} from '../public/ocr-pipeline.js';

const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));

test('OCR processes missing pages with at most two workers and preserves page order',async()=>{
 const pages=Array.from({length:6},(_,i)=>'page-'+i);
 const pageTexts=['already extracted','','text already present','','',''];
 let active=0,peak=0,terminated=0;
 const createWorker=async()=>({
  async recognize(page){
   active++;peak=Math.max(peak,active);
   await wait(page.endsWith('3')?8:2);
   active--;
   return {data:{text:'recognized '+page}};
  },
  async terminate(){terminated++;}
 });
 const result=await recognizeMissingPages(pages,pageTexts,{
  createWorker,filterText:lines=>lines.join('\n'),concurrency:8
 });
 assert.equal(peak,2);
 assert.equal(terminated,2);
 assert.equal(result.workerCount,2);
 assert.equal(result.success,4);
 assert.equal(result.failed,0);
 assert.equal(pageTexts[0],'already extracted');
 assert.equal(pageTexts[2],'text already present');
 assert.equal(pageTexts[1],'recognized page-1');
 assert.equal(pageTexts[3],'recognized page-3');
 assert.equal(pageTexts[4],'recognized page-4');
 assert.equal(pageTexts[5],'recognized page-5');
});

test('OCR continues with one worker when the second worker cannot initialize',async()=>{
 let created=0,terminated=0;
 const createWorker=async()=>{
  created++;
  if(created===2)throw new Error('second worker unavailable');
  return {
   async recognize(page){return {data:{text:'recognized '+page}}},
   async terminate(){terminated++;}
  };
 };
 const pageTexts=['',''];
 const result=await recognizeMissingPages(['a','b'],pageTexts,{
  createWorker,filterText:lines=>lines.join(' '),concurrency:2
 });
 assert.equal(created,2);
 assert.equal(terminated,1);
 assert.equal(result.workerCount,1);
 assert.equal(result.success,2);
 assert.deepEqual(pageTexts,['recognized a','recognized b']);
});

test('OCR counts empty or failed pages without stopping the remaining queue',async()=>{
 const createWorker=async()=>({
  async recognize(page){
   if(page==='bad')throw new Error('temporary OCR error');
   return {data:{text:page==='empty'?'':'useful amount € 12,34'}};
  },
  async terminate(){}
 });
 const pageTexts=['','',''];
 const result=await recognizeMissingPages(['good','bad','empty'],pageTexts,{
  createWorker,filterText:lines=>lines.join(' ')
 });
 assert.equal(result.success,1);
 assert.equal(result.failed,2);
 assert.equal(pageTexts[0],'useful amount € 12,34');
 assert.equal(pageTexts[1],'');
 assert.equal(pageTexts[2],'');
});
