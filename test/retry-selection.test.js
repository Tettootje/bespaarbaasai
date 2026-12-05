import test from 'node:test';
import assert from 'node:assert/strict';
import {selectCostRetries} from '../public/retry-selection.js';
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
