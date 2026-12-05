import test from 'node:test';
import assert from 'node:assert/strict';
import {recognizeMissingPages,needsElectricityOcr,completeDualVatElectricity} from '../public/ocr-pipeline.js';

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


test('incomplete cost-table OCR is retried on a focused crop while keeping the original period',async()=>{
 const pageTexts=[''];
 const parameterModes=[];
 let recognized=0,terminated=0;
 const createWorker=async()=>({
  async recognize(page){
   recognized++;
   if(page==='full')return {data:{text:'Periode 2 1-1-2025 tot 7-8-2025\nSpecificatie\nTotaal gas € 465,59'}};
   return {data:{text:'Omschrijving Aantal Prijs exci. btw Prijs incl. btw Bedrag excl. btw Bedrag incl. btw\nLevering gas\nEnkel 269 m3 € 0,3354 € 0,4059 € 90,23 € 109,18\nTotaal gas € 384,78 € 465,59'}};
  },
  async setParameters(value){parameterModes.push(value.tessedit_pageseg_mode);},
  async terminate(){terminated++;}
 });
 const result=await recognizeMissingPages(['full'],pageTexts,{
  createWorker,
  filterText:lines=>lines.join('\n'),
  cropForRetry:async page=>page==='full'?'crop':null
 });
 assert.equal(result.success,1);
 assert.equal(result.failed,0);
 assert.equal(result.workerCount,1);
 assert.equal(recognized,2);
 assert.equal(terminated,1);
 assert.deepEqual(parameterModes,[4,3]);
 assert.ok(pageTexts[0].includes('Periode 2 1-1-2025 tot 7-8-2025'));
 assert.ok(pageTexts[0].includes('Enkel 269 m3'));
 assert.equal((pageTexts[0].match(/Totaal gas/g)||[]).length,1);
});

test('gas OCR retries six rows when VAT columns are incomplete',async()=>{
 const head='Specificatie\nOmschrijving Aantal Prijs excl. btw Prijs incl. btw Bedrag excl. btw Bedrag incl. btw\nLevering gas\n';
 const labels=['Enkel','Vaste leveringskosten','CO2 investeringsbijdrage','Regiotoeslag','Energiebelasting','Netbeheerkosten'];
 const first=head+labels.map(x=>x+' 10 m3 € 10,00').join('\n')+'\nTotaal gas € 60,00';
 const second=head+labels.map(x=>x+' 10 m3 € 1,0000 € 1,2100 € 10,00 € 12,10').join('\n')+'\nTotaal gas € 60,00 € 72,60';
 const pageTexts=[''];let calls=0;
 await recognizeMissingPages(['full'],pageTexts,{createWorker:async()=>({recognize:async p=>{calls++;return {data:{text:p==='full'?first:second}}},terminate:async()=>{}}),filterText:lines=>lines.join('\n'),cropForRetry:async()=> 'crop'});
 assert.equal(calls,2);assert.match(pageTexts[0],/72,60/);
});

test('incomplete electricity cost tables trigger OCR but complete dual-VAT tables do not',async()=>{
 const incomplete='Omschrijving Aantal Prijs incl. BTW Bedrag incl. BTW\nLevering elektriciteit\nEnkel 100 kWh € 12,10\n=Totaal elektriciteit € 12,10';
 assert.equal(needsElectricityOcr(incomplete),true);
 const complete=[
  'Omschrijving Aantal Prijs excl. BTW Prijs incl. BTW Bedrag excl. BTW Bedrag incl. BTW',
  'Levering elektriciteit',
  'Enkel 100 kWh € 0,1000 € 0,1210 € 10,00 € 12,10',
  'Vaste leveringskosten 100 dagen € 0,1000 € 0,1210 € 10,00 € 12,10',
  'Energiebelasting 100 kWh € 0,1000 € 0,1210 € 10,00 € 12,10',
  'Netbeheerkosten 100 dagen € 0,1000 € 0,1210 € 10,00 € 12,10',
  '= Totaal elektriciteit € 40,00 € 48,40'
 ].join('\n');
 assert.equal(completeDualVatElectricity(complete),true);
 assert.equal(needsElectricityOcr(complete),false);
});
test('existing digital electricity text with missing VAT columns is retried and merged with OCR',async()=>{
 const pageTexts=['Periode 1 1-1-2025 tot 1-7-2025\nOmschrijving Aantal Prijs incl. BTW Bedrag incl. BTW\nLevering elektriciteit\n=Totaal elektriciteit € 12,10'];
 let calls=0;
 const result=await recognizeMissingPages(['page'],pageTexts,{
  createWorker:async()=>({recognize:async()=>{calls++;return {data:{text:'Enkel 100 kWh € 0,1000 € 0,1210 € 10,00 € 12,10'}}},terminate:async()=>{}}),
  filterText:lines=>lines.join('\n')
 });
 assert.equal(calls,1);
 assert.equal(result.success,1);
 assert.match(pageTexts[0],/Periode 1 1-1-2025/);
 assert.match(pageTexts[0],/Enkel 100 kWh/);
});
