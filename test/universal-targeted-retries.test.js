import test from 'node:test';
import assert from 'node:assert/strict';
import {combineRetryFields} from '../src/index.js';

test('meter retry updates only verified meter fields and preserves unrelated source data',()=>{
 const original={page_type:'other',supplier:'Test leverancier',billing_period:'01-01-2025 tot 01-01-2026',electricity_total_eur:120,cost_rows:[{amount:120}],electricity_import_kwh:null};
 const retry={page_type:'meter_readings',billing_period:'01-01-2025 tot 01-01-2026',electricity_import_kwh:100,electricity_feed_in_kwh:20,electricity_net_kwh:80,meter_period_ranges:[{start:'01-01-2025',end:'01-01-2026'}]};
 const merged=combineRetryFields(original,retry,'meter');
 assert.equal(merged.page_type,'meter_readings');
 assert.equal(merged.supplier,'Test leverancier');
 assert.equal(merged.electricity_total_eur,120);
 assert.equal(merged.cost_rows,original.cost_rows);
 assert.equal(merged.electricity_net_kwh,80);
 assert.ok(merged.annual_total_fields.includes('electricity_net_kwh'));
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

test('worker accepts a targeted meter retry and preserves the original page data',async()=>{
 const {default:worker}=await import('../src/index.js');
 const request=new Request('https://example.test/api/analyze-energy',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({mode:'retry_meter',pages:['data:image/png;base64,AAAA'],pageTexts:[''],original:JSON.stringify({page_type:'other',supplier:'Test leverancier',electricity_total_eur:120})})});
 const env={RATE_LIMITER:{limit:async()=>({success:true})},AI:{run:async()=>({response:JSON.stringify({page_type:'meter_readings',billing_period:'01-01-2025 tot 01-01-2026',electricity_import_kwh:100,electricity_feed_in_kwh:20,electricity_net_kwh:80,meter_period_ranges:[{start:'01-01-2025',end:'01-01-2026'}]})})}};
 const response=await worker.fetch(request,env);assert.equal(response.status,200);
 const page=JSON.parse((await response.json()).pageResult);
 assert.equal(page.supplier,'Test leverancier');assert.equal(page.electricity_total_eur,120);assert.equal(page.electricity_net_kwh,80);assert.ok(page.annual_total_fields.includes('electricity_net_kwh'));
});
test('worker accepts a targeted settlement retry without inventing a discount',async()=>{
 const {default:worker}=await import('../src/index.js');
 const request=new Request('https://example.test/api/analyze-energy',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({mode:'retry_settlement',pages:['data:image/png;base64,AAAA'],pageTexts:[''],original:JSON.stringify({page_type:'summary',supplier:'Test leverancier',discount_eur:null})})});
 const env={RATE_LIMITER:{limit:async()=>({success:true})},AI:{run:async()=>({response:JSON.stringify({page_type:'summary',total_energy_costs_eur:1000,advances_paid_eur:1200,refund_or_amount_due_eur:200,settlement_direction:'refund',discount_eur:null,annual_total_fields:['total_energy_costs_eur','advances_paid_eur','refund_or_amount_due_eur','settlement_direction']})})}};
 const response=await worker.fetch(request,env);assert.equal(response.status,200);
 const page=JSON.parse((await response.json()).pageResult);
 assert.equal(page.supplier,'Test leverancier');assert.equal(page.advances_paid_eur,1200);assert.equal(page.discount_eur,null);assert.equal(page.settlement_direction,'refund');
});
test('worker rejects a cost-page target for meter and settlement retries',async()=>{
 const {default:worker}=await import('../src/index.js');
 for(const mode of ['retry_meter','retry_settlement']){
  const request=new Request('https://example.test/api/analyze-energy',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({mode,pages:['data:image/png;base64,AAAA'],original:JSON.stringify({page_type:'electricity_costs'})})});
  const response=await worker.fetch(request,{RATE_LIMITER:{limit:async()=>({success:true})},AI:{run:async()=>{throw Error('AI should not run');}}});
  assert.equal(response.status,400);
 }
});

test('meter retry preserves a mixed verified summary page and its settlement totals',()=>{
 const original={page_type:'summary',supplier:'Pure Energie',billing_period:'14-02-2024 tot 14-02-2025',electricity_total_eur:178.22,total_energy_costs_eur:178.22,advances_paid_eur:363,refund_or_amount_due_eur:184.78,settlement_direction:'refund',electricity_import_kwh:null};
 const retry={page_type:'meter_readings',billing_period:'14-02-2024 tot 14-02-2025',electricity_import_kwh:1107,electricity_feed_in_kwh:0,electricity_net_kwh:1107,meter_period_ranges:[{start:'14-02-2024',end:'14-02-2025'}]};
 const merged=combineRetryFields(original,retry,'meter');
 assert.equal(merged.page_type,'summary');
 assert.equal(merged.electricity_total_eur,178.22);
 assert.equal(merged.total_energy_costs_eur,178.22);
 assert.equal(merged.advances_paid_eur,363);
 assert.equal(merged.refund_or_amount_due_eur,184.78);
 assert.equal(merged.electricity_net_kwh,1107);
 assert.ok(merged.annual_total_fields.includes('electricity_net_kwh'));
});
test('verified PDF settlement data is immutable under redundant settlement retry',()=>{
 const original={page_type:'summary',pdf_settlement_verified:true,total_energy_costs_eur:178.22,advances_paid_eur:363,refund_or_amount_due_eur:184.78,settlement_direction:'refund'};
 const retry={page_type:'summary',total_energy_costs_eur:999,advances_paid_eur:0,refund_or_amount_due_eur:0,settlement_direction:'due'};
 assert.equal(combineRetryFields(original,retry,'settlement'),original);
});

test('conflicting retry values remain unknown rather than replacing original evidence',()=>{
 const original={page_type:'summary',advances_paid_eur:900,refund_or_amount_due_eur:100,settlement_direction:'refund',annual_total_fields:['advances_paid_eur']};
 const retry={page_type:'summary',advances_paid_eur:800,refund_or_amount_due_eur:100,settlement_direction:'refund'};
 const merged=combineRetryFields(original,retry,'settlement');
 assert.equal(merged.advances_paid_eur,null);
 assert.equal(merged.refund_or_amount_due_eur,100);
 assert.ok(merged.retry_conflict_fields.includes('advances_paid_eur'));
 assert.ok(!merged.annual_total_fields.includes('advances_paid_eur'));
 assert.equal(combineRetryFields(merged,retry,'settlement').advances_paid_eur,null);
});
test('invalid meter ranges cannot establish annual totals',()=>{
 const original={page_type:'other',billing_period:'01-01-2025 tot 01-01-2026'};
 const retry={page_type:'meter_readings',electricity_import_kwh:100,meter_period_ranges:[{start:'01-01-2025',end:'01-01-2026'},{start:'31-02-2025',end:'01-03-2025'}]};
 assert.ok(!combineRetryFields(original,retry,'meter').annual_total_fields?.includes('electricity_import_kwh'));
});
test('conflicting billing periods cannot establish annual meter totals',()=>{
 const original={page_type:'other',billing_period:'01-01-2025 tot 01-01-2026'};
 const retry={page_type:'meter_readings',billing_period:'01-02-2025 tot 01-02-2026',electricity_import_kwh:100,meter_period_ranges:[{start:'01-02-2025',end:'01-02-2026'}]};
 const merged=combineRetryFields(original,retry,'meter');
 assert.equal(merged.billing_period,null);
 assert.ok(!merged.annual_total_fields?.includes('electricity_import_kwh'));
});
