import test from 'node:test';
import assert from 'node:assert/strict';
import {reconcileCostRows,mergeSourceFields} from '../src/index.js';

const row={commodity:'electricity',kind:'network',label:'Netbeheerkosten',amount:10};
function analyze(period){
 const result={electricity_total_eur:10,total_energy_costs_eur:10,observations:[]};
 reconcileCostRows(result,[{page_type:'electricity_costs',cost_rows:[{...row,period}]}]);
 return result;
}
test('cost reconciliation rejects impossible and reversed calendar periods',()=>{
 for(const period of ['31-02-2025 tot 01-03-2025','02-01-2025 tot 01-01-2025','01-01-2025 tot 01-01-2025']){
  const result=analyze(period);
  assert.equal(result.network_costs_eur,null,period);
  assert.equal(result.cost_diagnostics.electricity.invalid,true,period);
 }
});
test('cost reconciliation accepts a valid calendar period',()=>{
 const result=analyze('01-01-2025 tot 01-01-2026');
 assert.equal(result.network_costs_eur,10);
 assert.equal(result.cost_diagnostics.electricity.invalid,false);
});

test('tariff summary rejects impossible calendar periods',()=>{
 const result=analyze('01-01-2025 tot 01-01-2026');
 const merged=mergeSourceFields([{page_type:'electricity_costs',cost_rows:[{commodity:'electricity',kind:'supply',label:'Leveringstarief',amount:10,period:'01-01-2025 tot 01-01-2026'}],tariff_rows:[{commodity:'electricity',unit:'kWh',basis:'per_unit',label:'Leveringstarief',period:'31-02-2025 tot 01-03-2025',supply:0.2}]}]);
 assert.equal(merged.electricity_rate_eur_kwh,null);
 assert.equal(merged.electricity_rate_eur_kwh_status,'incomplete');
});
