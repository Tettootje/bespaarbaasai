import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import worker,{mergeSourceFields,validatePageTextEvidence,extractMeterPeriodRanges} from '../src/index.js';
import {readPeriodOverview,normalizeInvoicePeriod} from '../src/period-overview.js';

// Synthetic amounts and dates, based on the table layout, not a customer's invoice.
const text=[
 'Meetperiodes elektriciteit en gas',
 'Eindafrekening periode 6 augustus 2024 tot 6 augustus 2025',
 'Elektriciteit',
 'Periode Datum Reden Totaal incl.BTW',
 '1 6-8-2024 tot 1-1-2025 Tariefwijziging € 120,00',
 '2 1-1-2025 tot 6-8-2025 Beëindiging levering € 180,00',
 '= Totaal elektriciteit € 300,00',
 'Gas',
 'Periode Datum Reden Totaal incl.BTW',
 '1 6-8-2024 tot 1-1-2025 Tariefwijziging € 200,00',
 '2 1-1-2025 tot 6-8-2025 Beëindiging levering € 500,00',
 '= Totaal gas € 700,00'
].join('\n');

test('explicit period overview returns full year totals with normalized dates',()=>{
 const p=readPeriodOverview(text);
 assert.equal(p.billing_period,'06-08-2024 tot 06-08-2025');
 assert.equal(p.electricity_total_eur,300);
 assert.equal(p.gas_total_eur,700);
 assert.equal(p.total_energy_costs_eur,1000);
 assert.equal(normalizeInvoicePeriod('6-8-2024 tot 6-8-2025'),p.billing_period);
 assert.equal(normalizeInvoicePeriod('31 februari 2024 tot 6 augustus 2025'),null);
});
test('ordinary financial delivery subtotals are not a period overview',()=>{
 assert.equal(readPeriodOverview('Financieel overzicht\nElektriciteit € 200,00\nGas € 300,00\nTotaal incl BTW € 1.000,00'),null);
});
test('overview totals supersede delivery subtotals only when invoice total agrees',()=>{
 const p=readPeriodOverview(text);
 const financial={page_type:'summary',supplier:'Voorbeeld Energie',billing_period:'6-8-2024 tot 6-8-2025',electricity_total_eur:210,gas_total_eur:240,total_energy_costs_eur:1000,advances_paid_eur:1500};
 const merged=mergeSourceFields([financial,p]);
 assert.equal(merged.electricity_total_eur,300);
 assert.equal(merged.gas_total_eur,700);
 assert.equal(merged.billing_period,'06-08-2024 tot 06-08-2025');
 assert.equal(merged.advances_paid_eur,1500);
 const conflict=mergeSourceFields([{...financial,total_energy_costs_eur:1001},p]);
 assert.equal(conflict.electricity_total_eur,null);
 assert.equal(conflict.total_energy_costs_eur,null);
});
test('conflicting overview layouts are not silently selected',()=>{
 assert.equal(readPeriodOverview(text+'\n---PDF-LAYOUT---\n'+text.replace('€ 300,00','€ 301,00')),null);
});
test('verified overview skips the model call on the page endpoint',async()=>{
 const result=await worker.fetch(new Request('https://example.test/api/analyze-energy',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({mode:'page',pages:['data:image/png;base64,AAAA'],pageTexts:[text]})}),{RATE_LIMITER:{limit:async()=>({success:true})},AI:{run:async()=>{throw Error('unexpected AI call')}}});
 assert.equal(result.status,200);
 const p=JSON.parse((await result.json()).pageResult);
 assert.equal(p.electricity_total_eur,300);
 assert.equal(p.period_overview_verified,true);
});

test('corroborated annual overview survives a conflicting AI subtotal',()=>{
 const p=readPeriodOverview(text);
 const merged=mergeSourceFields([p,{page_type:'summary',total_energy_costs_eur:1000},{page_type:'summary',total_energy_costs_eur:500}]);
 assert.equal(merged.total_energy_costs_eur,1000);
 assert.equal(merged.electricity_total_eur,300);
 assert.equal(merged.gas_total_eur,700);
});


test('meter ranges infer a billing period only when coverage has no gaps or invalid ranges',()=>{
 const make=r=>({page_type:'meter_readings',meter_period_ranges:r});
 const contiguous=mergeSourceFields([make([
  {start:'01-01-2024',end:'30-06-2024'},
  {start:'01-07-2024',end:'31-12-2024'}
 ])]);
 assert.equal(contiguous.billing_period,'01-01-2024 tot 31-12-2024');
 const gap=mergeSourceFields([make([
  {start:'01-01-2024',end:'30-06-2024'},
  {start:'02-07-2024',end:'31-12-2024'}
 ])]);
 assert.equal(gap.billing_period,null);
 assert.ok(gap.observations.some(x=>x.includes('onvolledig, overlappend of ongeldig')));
 const invalid=mergeSourceFields([make([
  {start:'01-01-2024',end:'30-06-2024'},
  {start:'31-02-2024',end:'31-12-2024'}
 ])]);
 assert.equal(invalid.billing_period,null);
 const duplicate=mergeSourceFields([make([
  {start:'01-01-2024',end:'30-06-2024'},
  {start:'01-01-2024',end:'30-06-2024'},
  {start:'01-07-2024',end:'31-12-2024'}
 ])]);
 assert.equal(duplicate.billing_period,'01-01-2024 tot 31-12-2024');
 const overlap=mergeSourceFields([make([
  {start:'01-01-2024',end:'30-06-2024'},
  {start:'29-06-2024',end:'31-12-2024'}
 ])]);
 assert.equal(overlap.billing_period,null);
});


test('electricity and gas meter periods may overlap without hiding gaps within either utility',()=>{
 const make=(commodity,start,end)=>({page_type:'meter_readings',meter_commodity:commodity,meter_period_ranges:[{start,end}]});
 const electricity=make('electricity','01-01-2024','31-12-2024');
 const gas=make('gas','01-02-2024','31-12-2024');
 assert.equal(mergeSourceFields([electricity,gas]).billing_period,'01-01-2024 tot 31-12-2024');
 assert.equal(mergeSourceFields([electricity,make('gas','01-02-2024','30-06-2024'),make('gas','03-07-2024','31-12-2024')]).billing_period,null);
 assert.equal(mergeSourceFields([electricity,{page_type:'gas_costs',meter_period_ranges:[],period:'01-01-2020 tot 01-01-2025'}]).billing_period,'01-01-2024 tot 31-12-2024');
});


test('explicit PDF utility evidence identifies meter pages without a manually supplied commodity',async()=>{
 const read=async text=>{
   const response=await worker.fetch(new Request('https://example.test/api/analyze-energy',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({mode:'page',pages:['data:image/png;base64,AAAA'],pageTexts:[text]})}),{RATE_LIMITER:{limit:async()=>({success:true})},AI:{run:async()=>{throw Error('unexpected AI call')}}});
   assert.equal(response.status,200);
   return JSON.parse((await response.json()).pageResult);
 };
 const electricity=await read('Meterstanden elektriciteit\nStartdatum 01-01-2024 Einddatum 31-12-2024');
 const gas=await read('Meterstanden gas\nStartdatum 01-02-2024 Einddatum 31-12-2024');
 assert.equal(electricity.pdf_has_electricity_evidence,true);
 assert.equal(gas.pdf_has_gas_evidence,true);
 assert.equal(mergeSourceFields([electricity,gas]).billing_period,'01-01-2024 tot 31-12-2024');
});


test('mixed PDF meter sections retain the commodity of each date range',async()=>{
 const text='Meterstanden elektriciteit\nStartdatum 01-01-2024 Einddatum 31-12-2024\nMeterstanden gas\nStartdatum 01-02-2024 Einddatum 31-12-2024';
 const response=await worker.fetch(new Request('https://example.test/api/analyze-energy',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({mode:'page',pages:['data:image/png;base64,AAAA'],pageTexts:[text]})}),{RATE_LIMITER:{limit:async()=>({success:true})},AI:{run:async()=>{throw Error('unexpected AI call')}}});
 assert.equal(response.status,200);
 const page=JSON.parse((await response.json()).pageResult);
 assert.deepEqual(page.meter_period_ranges,[
  {start:'01-01-2024',end:'31-12-2024',commodity:'electricity'},
  {start:'01-02-2024',end:'31-12-2024',commodity:'gas'}
 ]);
 assert.equal(mergeSourceFields([page]).billing_period,'01-01-2024 tot 31-12-2024');
});


test('page text evidence requires matching page count and bounded plain text',()=>{
 assert.equal(validatePageTextEvidence(undefined,2),true);
 assert.equal(validatePageTextEvidence(['page one','page two'],2),true);
 assert.equal(validatePageTextEvidence(['one'],2),false);
 assert.equal(validatePageTextEvidence('not an array',1),false);
 assert.equal(validatePageTextEvidence([null],1),false);
 assert.equal(validatePageTextEvidence(['x'.repeat(100001)],1),false);
 assert.equal(validatePageTextEvidence(['x'.repeat(250000),'y'.repeat(250001)],2),false);
 assert.equal(validatePageTextEvidence(['safe'+String.fromCharCode(0)+'unsafe'],1),false);
 assert.equal(validatePageTextEvidence(['line one'+String.fromCharCode(10)+'line two'+String.fromCharCode(9)+'column'],1),true);
});


test('numeric meter date variants survive the PDF evidence filter and normalize to canonical dates',()=>{
 const html=readFileSync(new URL('../public/index.html',import.meta.url),'utf8');
 const filter=Function(html.slice(html.indexOf('function filterPdfEvidence('),html.indexOf('async function pdfToDataUrls('))+';return filterPdfEvidence;')();
 for(const separator of ['-','/','.']){
  const start=['1','8','2025'].join(separator),end=['1','8','2026'].join(separator);
  const filtered=filter(['Startdatum: '+start,'Einddatum: '+end]);
  assert.deepEqual(extractMeterPeriodRanges(filtered),[{start:'01-08-2025',end:'01-08-2026'}]);
 }
 assert.deepEqual(extractMeterPeriodRanges('Startdatum 31/2/2025 Einddatum 1/3/2025'),[]);
 assert.deepEqual(extractMeterPeriodRanges('Startdatum 2/8/2026 Einddatum 1/8/2025'),[]);
 assert.deepEqual(extractMeterPeriodRanges('Startdatum 1/8/20255 Einddatum 1/8/2026'),[]);
});
