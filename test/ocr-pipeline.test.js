import test from 'node:test';
import assert from 'node:assert/strict';
import {recognizeMissingPages,needsInvoiceOcr,needsElectricityOcr} from '../public/ocr-pipeline.js';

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


test('empty OCR retry preserves existing PDF evidence without reporting success',async()=>{
 const original=['Omschrijving','Levering gas','Totaal gas € 60,00'].join(String.fromCharCode(10));
 const pageTexts=[original];
 const result=await recognizeMissingPages(['page'],pageTexts,{
  createWorker:async()=>({recognize:async()=>({data:{text:''}}),terminate:async()=>{}}),
  filterText:lines=>lines.join(String.fromCharCode(10))
 });
 assert.equal(result.success,0);
 assert.equal(result.failed,1);
 assert.equal(pageTexts[0],original);
});


const electricHeader='Omschrijving Aantal Prijs excl. btw Prijs incl. btw Bedrag excl. btw Bedrag incl. btw';
const partialElectric=[electricHeader,'Levering elektriciteit','Normaal 100 kWh € 20,00','Totaal elektriciteit € 20,00'].join(String.fromCharCode(10));
const completeElectric=[electricHeader,'Levering elektriciteit','Normaal 100 kWh € 0,2000 € 0,2420 € 20,00 € 24,20','Totaal elektriciteit € 20,00 € 24,20'].join(String.fromCharCode(10));

test('electricity OCR retries incomplete dual VAT tables but skips complete and simple tables',()=>{
 assert.equal(needsElectricityOcr(partialElectric),true);
 assert.equal(needsInvoiceOcr(completeElectric),false);
 assert.equal(needsInvoiceOcr('Omschrijving Bedrag incl. btw'+String.fromCharCode(10)+'Totaal elektriciteit € 20,00'),false);
 assert.equal(needsElectricityOcr([partialElectric,completeElectric].join(String.fromCharCode(10)+'---PDF-LAYOUT---'+String.fromCharCode(10))),false);
});

test('electricity OCR supplements incomplete PDF evidence and skips complete pages',async()=>{
 const pageTexts=[partialElectric,completeElectric];const calls=[];
 const result=await recognizeMissingPages(['incomplete','complete'],pageTexts,{
  createWorker:async()=>({recognize:async page=>{calls.push(page);return {data:{text:completeElectric}}},terminate:async()=>{}}),
  filterText:lines=>lines.join(String.fromCharCode(10))
 });
 assert.deepEqual(calls,['incomplete']);
 assert.equal(result.success,1);
 assert.equal(result.failed,0);
 assert.ok(pageTexts[0].includes(completeElectric));
 assert.equal(pageTexts[1],completeElectric);
});


test('focused electricity OCR replaces incomplete table rows and retains invoice period',async()=>{
 const period='Periode 2 1-1-2025 tot 7-8-2025';
 const pageTexts=[''];const calls=[];
 const result=await recognizeMissingPages(['full'],pageTexts,{
  createWorker:async()=>({recognize:async page=>{calls.push(page);return {data:{text:page==='full'?[period,partialElectric].join(String.fromCharCode(10)):completeElectric}}},terminate:async()=>{}}),
  filterText:lines=>lines.join(String.fromCharCode(10)),cropForRetry:async()=> 'crop'
 });
 assert.deepEqual(calls,['full','crop']);
 assert.equal(result.success,1);
 assert.ok(pageTexts[0].includes(period));
 assert.ok(pageTexts[0].includes(completeElectric));
 assert.equal(needsElectricityOcr(pageTexts[0]),false);
 assert.equal(pageTexts[0].split('Totaal elektriciteit').length,2);
});


test('focused electricity OCR must not discard an existing cost row',async()=>{
 const original=partialElectric.replace('Totaal elektriciteit','Terugleverkosten € 12,00'+String.fromCharCode(10)+'Totaal elektriciteit');
 const pageTexts=[''];const calls=[];
 await recognizeMissingPages(['full'],pageTexts,{
  createWorker:async()=>({recognize:async page=>{calls.push(page);return {data:{text:page==='full'?original:completeElectric}}},terminate:async()=>{}}),
  filterText:lines=>lines.join(String.fromCharCode(10)),cropForRetry:async()=> 'crop'
 });
 assert.deepEqual(calls,['full','crop']);
 assert.equal(pageTexts[0],original);
 assert.ok(pageTexts[0].includes('Terugleverkosten € 12,00'));
});


test('focused gas OCR cannot replace a table when a recognized gas charge disappears',async()=>{
 const nl=String.fromCharCode(10);
 const header='Omschrijving Aantal Prijs excl. btw Prijs incl. btw Bedrag excl. btw Bedrag incl. btw';
 const original=[header,'Levering gas','Enkel 10 m3 € 10,00','Regiotoeslag € 2,00','Totaal gas € 12,00'].join(nl);
 const crop=[header,'Levering gas','Enkel 10 m3 € 1,0000 € 1,2100 € 10,00 € 12,10','Totaal gas € 10,00 € 12,10'].join(nl);
 const pageTexts=[''];const calls=[];
 await recognizeMissingPages(['full'],pageTexts,{
  createWorker:async()=>({recognize:async page=>{calls.push(page);return {data:{text:page==='full'?original:crop}}},terminate:async()=>{}}),
  filterText:lines=>lines.join(nl),cropForRetry:async()=> 'crop'
 });
 assert.deepEqual(calls,['full','crop']);
 assert.equal(pageTexts[0],original);
});


test('focused electricity OCR rejects a crop with a conflicting previously recognized total',async()=>{
 const crop=completeElectric.replace('Totaal elektriciteit € 20,00 € 24,20','Totaal elektriciteit € 30,00 € 36,30');
 const pageTexts=[''];const calls=[];
 await recognizeMissingPages(['full'],pageTexts,{
  createWorker:async()=>({recognize:async page=>{calls.push(page);return {data:{text:page==='full'?partialElectric:crop}}},terminate:async()=>{}}),
  filterText:lines=>lines.join(String.fromCharCode(10)),cropForRetry:async()=> 'crop'
 });
 assert.deepEqual(calls,['full','crop']);
 assert.equal(pageTexts[0],partialElectric);
});


test('focused OCR rejects changed amounts in an already complete cost row',async()=>{
 const nl=String.fromCharCode(10);
 const original=completeElectric.replace('Totaal elektriciteit','Energiebelasting € 5,00'+nl+'Totaal elektriciteit');
 const crop=completeElectric.replace('€ 0,2000 € 0,2420 € 20,00 € 24,20','€ 0,3000 € 0,3630 € 30,00 € 36,30').replace('Totaal elektriciteit','Energiebelasting € 0,0500 € 0,0605 € 5,00 € 6,05'+nl+'Totaal elektriciteit');
 const pageTexts=[''];const calls=[];
 await recognizeMissingPages(['full'],pageTexts,{
  createWorker:async()=>({recognize:async page=>{calls.push(page);return {data:{text:page==='full'?original:crop}}},terminate:async()=>{}}),
  filterText:lines=>lines.join(nl),cropForRetry:async()=> 'crop'
 });
 assert.deepEqual(calls,['full','crop']);
 assert.equal(pageTexts[0],original);
});


test('browser PDF evidence retains electricity tariff rows and dual-column totals',async()=>{
 const {readFileSync}=await import('node:fs');
 const html=readFileSync(new URL('../public/index.html',import.meta.url),'utf8');
 const filter=Function(html.slice(html.indexOf('function filterPdfEvidence('),html.indexOf('async function pdfToDataUrls('))+';return filterPdfEvidence;')();
 const nl=String.fromCharCode(10);
 const rows=[electricHeader,'Levering elektriciteit','Normaal 100 kWh € 0,2000 € 0,2420 € 20,00 € 24,20','Dal 100 kWh € 0,1000 € 0,1210 € 10,00 € 12,10','Totaal stroom € 30,00 € 36,30'];
 assert.equal(filter([...rows,'Klantnummer 123456','Normaal gesproken betaal je € 25,00']),rows.join(nl));
 assert.equal(needsElectricityOcr(filter(rows)),false);
 assert.equal(needsElectricityOcr(filter(rows.map(x=>x.startsWith('Dal ')?'Dal 100 kWh € 10,00':x))),true);
});


test('focused OCR supports Laag tariff and Totaal stroom without losing rows',async()=>{
 const original=partialElectric.replace('Normaal','Laag').replace('Totaal elektriciteit','Totaal stroom');
 const crop=completeElectric.replace('Normaal','Laag').replace('Totaal elektriciteit','Totaal stroom');
 const pageTexts=[''];const calls=[];
 assert.equal(needsElectricityOcr(original),true);
 assert.equal(needsElectricityOcr(crop),false);
 await recognizeMissingPages(['full'],pageTexts,{
  createWorker:async()=>({recognize:async page=>{calls.push(page);return {data:{text:page==='full'?original:crop}}},terminate:async()=>{}}),
  filterText:lines=>lines.join(String.fromCharCode(10)),cropForRetry:async()=> 'crop'
 });
 assert.deepEqual(calls,['full','crop']);
 assert.equal(pageTexts[0],crop);
});


test('gas OCR accepts a complete alternative layout but detects missing tariff columns within a layout',()=>{
 const nl=String.fromCharCode(10);
 const head='Omschrijving Aantal Prijs excl. btw Prijs incl. btw Bedrag excl. btw Bedrag incl. btw';
 const complete=[head,'Levering gas','Enkel 10 m3 € 1,0000 € 1,2100 € 10,00 € 12,10','Regiotoeslag € 0,1000 € 0,1210 € 1,00 € 1,21','Totaal gas € 11,00 € 13,31'].join(nl);
 const incomplete=complete.replace('Regiotoeslag € 0,1000 € 0,1210 € 1,00 € 1,21','Regiotoeslag € 1,00');
 assert.equal(needsInvoiceOcr(incomplete),true);
 assert.equal(needsInvoiceOcr(complete),false);
 assert.equal(needsInvoiceOcr([incomplete,complete].join(nl+'---PDF-LAYOUT---'+nl)),false);
 assert.equal(needsInvoiceOcr(complete.replace('Regiotoeslag','Enkel 10 m3').replace('€ 0,1000 € 0,1210 € 1,00 € 1,21','€ 1,00')),true);
});


test('OCR recognizes explicit EUR columns and protects previously recognized EUR totals',async()=>{
 const original=partialElectric.replaceAll('€','EUR');
 const complete=completeElectric.replaceAll('€','EUR');
 assert.equal(needsElectricityOcr(original),true);
 assert.equal(needsElectricityOcr(complete),false);
 const crop=complete.replace('Totaal elektriciteit EUR 20,00 EUR 24,20','Totaal elektriciteit EUR 30,00 EUR 36,30');
 const pageTexts=[''];const calls=[];
 await recognizeMissingPages(['full'],pageTexts,{
  createWorker:async()=>({recognize:async page=>{calls.push(page);return {data:{text:page==='full'?original:crop}}},terminate:async()=>{}}),
  filterText:lines=>lines.join(String.fromCharCode(10)),cropForRetry:async()=> 'crop'
 });
 assert.deepEqual(calls,['full','crop']);
 assert.equal(pageTexts[0],original);
});


test('browser PDF evidence preserves explicit EUR electricity and gas cost columns',async()=>{
 const {readFileSync}=await import('node:fs');
 const html=readFileSync(new URL('../public/index.html',import.meta.url),'utf8');
 const filter=Function(html.slice(html.indexOf('function filterPdfEvidence('),html.indexOf('async function pdfToDataUrls('))+';return filterPdfEvidence;')();
 const nl=String.fromCharCode(10);
 const electric=[electricHeader,'Levering elektriciteit','Normaal 100 kWh EUR 0,2000 EUR 0,2420 EUR 20,00 EUR 24,20','Energiebelasting 100 kWh EUR 0,0500 EUR 0,0605 EUR 5,00 EUR 6,05','Totaal elektriciteit EUR 25,00 EUR 30,25'];
 const gas=[electricHeader,'Levering gas','Enkel 10 m3 EUR 1,0000 EUR 1,2100 EUR 10,00 EUR 12,10','Regiotoeslag EUR 0,1000 EUR 0,1210 EUR 1,00 EUR 1,21','Totaal gas EUR 11,00 EUR 13,31'];
 for(const rows of [electric,gas]){
  assert.equal(filter([...rows,'Klantnummer 123456','Normaal gesproken betaal je EUR 25,00']),rows.join(nl));
  assert.equal(needsInvoiceOcr(filter(rows)),false);
 }
});


test('complete electricity table with meter readings does not trigger redundant OCR',()=>{
 const nl=String.fromCharCode(10);
 const meters=['Normaal 10.000 10.100 100 kWh','Dal (teruglevering) 5.000 5.030 -30 kWh'];
 assert.equal(needsInvoiceOcr([...meters,completeElectric].join(nl)),false);
 assert.equal(needsInvoiceOcr([...meters,partialElectric].join(nl)),true);
});

test('focused electricity OCR preserves original meter readings and avoids duplicates',async()=>{
 const nl=String.fromCharCode(10);
 const meters=['Normaal 10.000 10.100 100 kWh','Dal (teruglevering) 5.000 5.030 -30 kWh'];
 const original=[...meters,partialElectric].join(nl);
 for(const crop of [completeElectric,[...meters,completeElectric].join(nl)]){
  const pageTexts=[''];const calls=[];
  await recognizeMissingPages(['full'],pageTexts,{
   createWorker:async()=>({recognize:async page=>{calls.push(page);return {data:{text:page==='full'?original:crop}}},terminate:async()=>{}}),
   filterText:lines=>lines.join(nl),cropForRetry:async()=> 'crop'
  });
  assert.deepEqual(calls,['full','crop']);
  assert.equal(pageTexts[0],[...meters,completeElectric].join(nl));
  assert.equal(needsInvoiceOcr(pageTexts[0]),false);
 }
});


test('browser removes disallowed PDF and OCR control characters without losing cost evidence',async()=>{
 const {readFileSync}=await import('node:fs');
 const html=readFileSync(new URL('../public/index.html',import.meta.url),'utf8');
 const pdf=Function(html.slice(html.indexOf('function filterPdfEvidence('),html.indexOf('async function pdfToDataUrls('))+';return filterPdfEvidence;')();
 const ocr=Function(html.slice(html.indexOf('function filterOcrEvidence('),html.indexOf('async function cropForTableOcr('))+';return filterOcrEvidence;')();
 const row='CO2'+String.fromCharCode(3)+'investeringsbijdrage 10 m3 € 0,0100 € 0,0121 € 0,10 € 0,12';
 const expected='CO2 investeringsbijdrage 10 m3 € 0,0100 € 0,0121 € 0,10 € 0,12';
 assert.equal(pdf([row]),expected);
 assert.equal(ocr([row]),expected);
});
