import test from 'node:test';
import assert from 'node:assert/strict';
import {combineRetryFields} from '../src/index.js';

test('meter retry updates only verified meter fields and preserves unrelated source data',()=>{
 const original={page_type:'other',supplier:'Test leverancier',electricity_total_eur:120,cost_rows:[{amount:120}],electricity_import_kwh:null};
 const retry={page_type:'meter_readings',electricity_import_kwh:100,electricity_feed_in_kwh:20,electricity_net_kwh:80,meter_period_ranges:[{start:'01-01-2025',end:'01-01-2026'}]};
 const merged=combineRetryFields(original,retry,'meter');
 assert.equal(merged.page_type,'meter_readings');
 assert.equal(merged.supplier,'Test leverancier');
 assert.equal(merged.electricity_total_eur,120);
 assert.equal(merged.cost_rows,original.cost_rows);
 assert.equal(merged.electricity_net_kwh,80);
});
test('meter retry does not replace existing values with null or invalid values',()=>{
 const original={page_type:'meter_readings',electricity_import_kwh:500,gas_m3:300};
 const retry={page_type:'meter_readings',electricity_import_kwh:null,gas_m3:'unknown'};
 assert.equal(combineRetryFields(original,retry,'meter'),original);
});
test('settlement retry updates explicit payment values and records annual fields',()=>{
 const original={page_type:'other',supplier:'Test leverancier',advances_paid_eur:null,discount_eur:15};
 const retry={page_type:'summary',advances_paid_eur:900,refund_or_amount_due_eur:100,settlement_direction:'refund',discount_eur:null};
 const merged=combineRetryFields(original,retry,'settlement');
 assert.equal(merged.page_type,'summary');
 assert.equal(merged.advances_paid_eur,900);
 assert.equal(merged.refund_or_amount_due_eur,100);
 assert.equal(merged.settlement_direction,'refund');
 assert.equal(merged.discount_eur,15);
 assert.ok(merged.annual_total_fields.includes('advances_paid_eur'));
 assert.equal(merged.supplier,'Test leverancier');
});
test('settlement retry ignores an invented or unsupported direction',()=>{
 const original={page_type:'summary',settlement_direction:'due',refund_or_amount_due_eur:75};
 const retry={page_type:'summary',settlement_direction:'maybe',refund_or_amount_due_eur:null};
 assert.equal(combineRetryFields(original,retry,'settlement'),original);
});
