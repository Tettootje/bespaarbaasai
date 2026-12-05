import test from 'node:test';
import assert from 'node:assert/strict';
import worker,{mergeSourceFields} from '../src/index.js';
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

test('ISO date periods normalize to the same canonical Dutch invoice period',()=>{
 assert.equal(normalizeInvoicePeriod('2024-08-06 tot 2025-08-06'),'06-08-2024 tot 06-08-2025');
 assert.equal(normalizeInvoicePeriod('2024-02-29 to 2025-02-28'),'29-02-2024 tot 28-02-2025');
 assert.equal(normalizeInvoicePeriod('2025-02-29 tot 2026-02-28'),null);
 assert.equal(normalizeInvoicePeriod('2024-13-01 tot 2025-01-01'),null);
});
