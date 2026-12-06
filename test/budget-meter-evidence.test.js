import test from 'node:test';
import assert from 'node:assert/strict';
import worker,{readBudgetMeterData,mergeSourceFields} from '../src/index.js';

const electricity=[
  'Budget Energie',
  'Verbruik Elektriciteit',
  'Startdatum 05-09-2023 Einddatum 07-08-2024 Verbruik in kWh',
  'Meterstanden normaal 29.608 (K) 33.119 (K) 3.511',
  'Meterstanden teruglevering normaal 11.592 (K) 13.830 (K) -2.238',
  'Totaal verbruik 1.273'
].join('\n');
const gas=[
  'Budget Energie',
  'Verbruik Gas',
  'Startdatum 05-09-2023 Einddatum 07-08-2024 Verbruik in m³',
  'Meterstanden 67.896 (K) 68.304 (K) 408',
  'Totaal verbruik * 407,47'
].join('\n');

test('Budget Energie electricity meter data is recovered independently of cost-table parsing',()=>{
  const result=readBudgetMeterData(electricity);
  assert.equal(result.electricity_import_kwh,3511);
  assert.equal(result.electricity_feed_in_kwh,2238);
  assert.equal(result.electricity_net_kwh,1273);
  assert.equal(result.period,'05-09-2023 tot 07-08-2024');
  assert.equal(result.pdf_meter_data_verified,true);
});

test('Budget Energie gas uses corrected total consumption, not the raw meter delta',()=>{
  const result=readBudgetMeterData(gas);
  assert.equal(result.gas_m3,407.47);
  assert.equal(result.period,'05-09-2023 tot 07-08-2024');
});

test('price-ceiling subperiod readings are not promoted to annual meter totals',()=>{
  const text=[
    'Budget Energie','Verbruik Elektriciteit','Prijsplafond',
    'Startdatum 05-09-2023 Einddatum 01-01-2024 Verbruik in kWh',
    'Meterstanden normaal 29.608 (K) 30.885 (S) 1.277',
    'Meterstanden teruglevering normaal 11.592 (K) 12.406 (S) -814',
    'Totaal verbruik 463'
  ].join('\n');
  assert.equal(readBudgetMeterData(text),null);
});

test('independent Budget meter evidence survives merge with the financial summary',()=>{
  const pages=[
    readBudgetMeterData(electricity),
    readBudgetMeterData(gas),
    {page_type:'summary',supplier:'Budget Energie',electricity_total_eur:95.43,gas_total_eur:581.48,total_energy_costs_eur:676.91,advances_paid_eur:2040,refund_or_amount_due_eur:1363.09,settlement_direction:'refund'}
  ];
  const result=mergeSourceFields(pages);
  assert.equal(result.electricity_import_kwh,3511);
  assert.equal(result.electricity_feed_in_kwh,2238);
  assert.equal(result.electricity_net_kwh,1273);
  assert.equal(result.gas_m3,407.47);
  assert.equal(result.electricity_only_invoice,false);
});


test('Budget meter fallback does not skip AI cost extraction on a page with cost details',async()=>{
  let aiCalls=0;
  const env={
    RATE_LIMITER:{limit:async()=>({success:true})},
    AI:{run:async()=>{aiCalls++;return {response:JSON.stringify({
      page_type:'electricity_costs',
      cost_rows:[{commodity:'electricity',kind:'supply',label:'Elektriciteit enkel tarief',amount:68.09,period:'sep 2023 t/m aug 2024'}],
      tariff_rows:[]
    })};}}
  };
  const pageText=[
    'Budget Energie','Verbruik Elektriciteit',
    'Startdatum 05-09-2023 Einddatum 07-08-2024 Verbruik in kWh',
    'Meterstanden normaal 29.608 (K) 33.119 (K) 3.511',
    'Meterstanden teruglevering normaal 11.592 (K) 13.830 (K) -2.238',
    'Totaal verbruik 1.273','Leveringskosten'
  ].join('\n');
  const response=await worker.fetch(new Request('https://example.test/api/analyze-energy',{
    method:'POST',headers:{'content-type':'application/json'},
    body:JSON.stringify({mode:'page',pages:['data:image/png;base64,AAAA'],pageTexts:[pageText]})
  }),env);
  assert.equal(response.status,200);
  const payload=await response.json();
  const page=JSON.parse(payload.pageResult);
  assert.equal(aiCalls,1);
  assert.equal(page.electricity_import_kwh,3511);
  assert.equal(page.electricity_feed_in_kwh,2238);
  assert.equal(page.electricity_net_kwh,1273);
  assert.equal(page.cost_rows.length,1);
});
