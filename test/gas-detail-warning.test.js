import test from 'node:test';
import assert from 'node:assert/strict';
import {mergeSourceFields,reconcileCostRows} from '../src/index.js';

const summary={page_type:'summary',electricity_total_eur:178.22,total_energy_costs_eur:178.22};
const electricity={page_type:'electricity_costs',pdf_cost_rows_verified:true,pdf_cost_subtotal_eur:178.22,cost_rows:[{commodity:'electricity',kind:'supply',label:'Beursprijs',period:'01-01-2025 tot 01-01-2026',amount:178.22}]};
const run=pages=>reconcileCostRows(mergeSourceFields(pages),pages);
const gasWarning=a=>a.observations.some(x=>x.startsWith('De detailkosten voor gas'));
test('electricity-only balanced bill does not generate irrelevant gas detail warning or invent zeros',()=>{
 const a=run([summary,electricity]);
 assert.equal(a.electricity_supply_costs_eur,178.22);
 assert.equal(a.gas_total_eur,null);
 assert.equal(a.gas_m3,null);
 assert.equal(a.gas_supply_costs_eur,null);
 assert.equal(gasWarning(a),false);
});
test('gas evidence or unexplained total retains gas detail warning',()=>{
 for(const pages of [[{...summary,total_energy_costs_eur:200},electricity],[summary,electricity,{page_type:'gas_costs'}],[{...summary,gas_m3:0},electricity],[{...summary,gas_total_eur:0},electricity]]){
  assert.equal(gasWarning(run(pages)),true);
 }
});

test('partial electricity page cannot establish an electricity-only invoice or invent its total',()=>{
 const a=mergeSourceFields([{page_type:'summary',electricity_total_eur:178.22},electricity]);
 assert.equal(a.electricity_only_invoice,false);
 assert.equal(a.total_energy_costs_eur,null);
 assert.ok(a.missing_data.includes('gas_m3'));
});
test('gas text evidence prevents hiding gas even if no gas amount was extracted',()=>{
 const a=run([summary,electricity,{page_type:'other',pdf_has_gas_evidence:true}]);
 assert.equal(a.electricity_only_invoice,false);
 assert.equal(gasWarning(a),true);
});
test('conflicting annual totals cannot establish electricity-only scope',()=>{
 const a=mergeSourceFields([summary,electricity,{page_type:'summary',total_energy_costs_eur:200}]);
 assert.equal(a.electricity_only_invoice,false);
 assert.equal(a.total_energy_costs_eur,null);
});
