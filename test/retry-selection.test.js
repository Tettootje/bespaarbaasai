import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {selectCostRetries,selectInvoiceRetries} from '../public/retry-selection.js';
const page={page_type:'electricity_costs',cost_rows:[{amount:10}]};
test('verified tables and protected pages are excluded',()=>{
 assert.deepEqual(selectCostRetries([{...page,pdf_cost_rows_verified:true},{page_type:'summary',cost_conflict:true},{page_type:'meter_readings'},page],[]).map(x=>x.i),[3]);
});
test('unknown supplier table recognized by structure',()=>{
 assert.deepEqual(selectCostRetries([{page_type:'other'}],['Kostenspecificatie stroom\nOmschrijving Bedrag incl. btw\nTotaal stroom € 10,00']).map(x=>x.i),[0]);
});
test('conflicts and mismatches outrank incomplete tables',()=>{
 const pages=[page,{...page,cost_rows:[]},{...page,pdf_cost_subtotal_eur:20},{...page,cost_conflict:true}];
 assert.deepEqual(selectCostRetries(pages,[]).map(x=>x.i),[3,2,1]);
 assert.deepEqual(selectCostRetries(pages,[],1).map(x=>x.i),[3]);
 assert.deepEqual(selectCostRetries(pages,[],0),[]);
});
test('malformed or unrelated pages do not trigger retries',()=>assert.deepEqual(selectCostRetries(['bad',{page_type:'other'}],['','Totaal gas € 10,00']),[]));

test('meter pages are retried only when visible meter evidence is incomplete',()=>{
 const pages=[{page_type:'meter_readings',meter_period_ranges:[],electricity_import_kwh:null},{page_type:'meter_readings',meter_period_ranges:[{start:'01-01-2025',end:'01-01-2026'}],electricity_import_kwh:100,electricity_feed_in_kwh:10,electricity_net_kwh:90}];
 const text=['Meterstanden elektriciteit\nAfgenomen kWh 100','Meterstanden elektriciteit\nAfgenomen kWh 100\nTeruggeleverd kWh 10\nNetto kWh 90'];
 assert.deepEqual(selectInvoiceRetries(pages,text).map(x=>[x.i,x.mode]),[[0,'retry_meter']]);
});
test('settlement pages are retried for missing or inconsistent payment data',()=>{
 const page={page_type:'summary',total_energy_costs_eur:1200,advances_paid_eur:1500,refund_or_amount_due_eur:300,settlement_direction:'refund'};
 const pages=[page,{...page,refund_or_amount_due_eur:299},{page_type:'advances',total_energy_costs_eur:null}];
 const texts=['Eindafrekening\nIn mindering gebrachte termijnbedragen','Eindafrekening\nIn mindering gebrachte termijnbedragen','Totaal betaalde termijnbedragen'];
 assert.deepEqual(selectInvoiceRetries(pages,texts).map(x=>[x.i,x.mode]),[[1,'retry_settlement'],[2,'retry_settlement']]);
});
test('a page gets one highest-priority retry and request count stays capped',()=>{
 const pages=[{page_type:'summary',cost_rows:[],total_energy_costs_eur:100,advances_paid_eur:200,refund_or_amount_due_eur:99,settlement_direction:'refund'}];
 const texts=['Eindafrekening\nIn mindering gebrachte termijnbedragen\nKostenoverzicht stroom\nOmschrijving Bedrag\nTotaal stroom € 100,00'];
 const result=selectInvoiceRetries(pages,texts,1);
 assert.equal(result.length,1);assert.equal(result[0].mode,'retry_settlement');
});

test('browser and shared retry selectors choose the same meter and settlement pages',()=>{
 const html=readFileSync(new URL('../public/index.html',import.meta.url),'utf8');
 const start=html.indexOf('function selectInvoiceRetries(');
 const end=html.indexOf('const candidates=selectInvoiceRetries',start);
 assert.ok(start>=0&&end>start);
 const browser=Function(html.slice(start,end)+';return selectInvoiceRetries;')();
 const pages=[{page_type:'meter_readings',meter_period_ranges:[],electricity_import_kwh:null},{page_type:'summary',total_energy_costs_eur:1000,advances_paid_eur:1200,refund_or_amount_due_eur:199,settlement_direction:'refund'}];
 const texts=['Meterstanden elektriciteit\nAfgenomen kWh 100','Eindafrekening\nIn mindering gebrachte termijnbedragen'];
 assert.deepEqual(browser(pages,texts),selectInvoiceRetries(pages,texts));
 assert.deepEqual(browser(pages,texts).map(x=>x.mode),['retry_settlement','retry_meter']);
});
