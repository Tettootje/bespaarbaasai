import test from 'node:test';
import assert from 'node:assert/strict';
import {extractVerifiedCostRows,reconcileCostRows} from '../src/index.js';

test('verified PDF table includes both feed-in costs and reimbursement',()=>{
 const page=extractVerifiedCostRows([
 'Specificatie elektriciteit',
 'Kosten 01-01-2025 tot 01-01-2026',
 'Terugleverkosten 1000 kWh € 0,15 € 150,00',
 'Terugleververgoeding 1000 kWh € 0,09 € -90,00',
 'Subtotaal elektriciteit (1/1) € 60,00'
 ].join('\n'));
 assert.ok(page);
 assert.equal(page.pdf_cost_subtotal_eur,60);
 assert.deepEqual(page.cost_rows.map(r=>r.kind),['feed_in','feed_in_credit']);
 const result=reconcileCostRows({electricity_total_eur:60},[{...page,page_type:'electricity_costs'}]);
 assert.equal(result.feed_in_costs_eur,150);
 assert.equal(result.feed_in_credit_eur,-90);
});

test('ambiguous positive reimbursement is not silently converted into a credit',()=>{
 const period='01-01-2025 tot 01-01-2026';
 const result=reconcileCostRows({electricity_total_eur:60},[{page_type:'electricity_costs',cost_rows:[{commodity:'electricity',kind:'feed_in',period,label:'Terugleverkosten',amount:150},{commodity:'electricity',kind:'feed_in_credit',period,label:'Terugleververgoeding',amount:90}]}]);
 assert.equal(result.feed_in_credit_eur,null);
 assert.equal(result.feed_in_costs_eur,null);
 assert.equal(result.cost_diagnostics.electricity.invalid,true);
});
