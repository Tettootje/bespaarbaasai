import test from 'node:test';
import assert from 'node:assert/strict';
import {normalizeInvoicePeriod} from '../src/period-overview.js';
import {reconcileCostRows} from '../src/index.js';

const period='sep 2023 t/m aug 2024';
const electricity=[
  {commodity:'electricity',kind:'supply',label:'Elektriciteit enkel tarief',amount:68.09,period},
  {commodity:'electricity',kind:'tax',label:'Energiebelasting',amount:177.22,period},
  {commodity:'electricity',kind:'reduction',label:'Vermindering energiebelasting',amount:-570.76,period},
  {commodity:'electricity',kind:'network',label:'Netbeheer (transport)',amount:351.88,period},
  {commodity:'electricity',kind:'fixed',label:'Vaste leveringskosten',amount:69,period}
];
const gas=[
  {commodity:'gas',kind:'supply',label:'Gastarief',amount:82.84,period},
  {commodity:'gas',kind:'tax',label:'Energiebelasting',amount:269.81,period},
  {commodity:'gas',kind:'network',label:'Netbeheer (transport)',amount:159.83,period},
  {commodity:'gas',kind:'fixed',label:'Vaste leveringskosten',amount:69,period}
];

test('Dutch abbreviated month ranges normalize to their exact calendar boundaries',()=>{
  assert.equal(normalizeInvoicePeriod('sep 2023 t/m aug 2024'),'01-09-2023 tot 31-08-2024');
  assert.equal(normalizeInvoicePeriod('september 2023 tot augustus 2024'),'01-09-2023 tot 31-08-2024');
  assert.equal(normalizeInvoicePeriod('okt. 2023 t/m dec. 2023'),'01-10-2023 tot 31-12-2023');
  assert.equal(normalizeInvoicePeriod('feb 2024 t/m jan 2024'),null);
  assert.equal(normalizeInvoicePeriod('foo 2023 t/m aug 2024'),null);
});

test('Budget Energie month-labelled fixed-charge periods no longer invalidate complete cost breakdowns',()=>{
  const analysis={
    electricity_total_eur:95.43,
    gas_total_eur:581.48,
    observations:[]
  };
  const result=reconcileCostRows(analysis,[
    {page_type:'electricity_costs',cost_rows:electricity},
    {page_type:'gas_costs',cost_rows:gas}
  ]);
  assert.equal(result.electricity_supply_costs_eur,68.09);
  assert.equal(result.electricity_tax_eur,177.22);
  assert.equal(result.tax_reduction_eur,-570.76);
  assert.equal(result.network_costs_eur,351.88);
  assert.equal(result.fixed_electricity_costs_eur,69);
  assert.equal(result.gas_supply_costs_eur,82.84);
  assert.equal(result.gas_tax_eur,269.81);
  assert.equal(result.gas_network_costs_eur,159.83);
  assert.equal(result.fixed_gas_costs_eur,69);
  assert.equal(result.observations.some(x=>x.includes('konden niet volledig worden aangesloten')),false);
});
