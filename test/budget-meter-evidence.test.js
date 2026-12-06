import test from 'node:test';
import assert from 'node:assert/strict';
import worker,{readBudgetMeterData,mergeSourceFields} from '../src/index.js';
import {sumCoveredElectricityMeters} from '../src/period-cost-table.js';
import {readFileSync} from 'node:fs';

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


// Sanitized meter-history text from the uploaded 2025-2026 Budget Thuis invoice.
// The two periods are split by a meter replacement. Distributor readings use
// status D, and the second electricity period is a net export.
const currentBudgetElectricity=[
 'Specificatie Elektriciteit','Verbruik vorige meter',
 'Startdatum 07-08-2025 Einddatum 10-04-2026 Verbruik in kWh',
 'Meterstanden normaal 36.974 (K) 39.968 (D) 2.994',
 'Meterstanden teruglevering normaal 16.937 (K) 18.349 (D) -1.412',
 'Aantal dagen 246','Totaal verbruik 1.582',
 'Verbruik nieuwe meter',
 'Startdatum 10-04-2026 Einddatum 08-08-2026 Verbruik in kWh',
 'Meterstanden normaal 0 (D) 285 (M) 285',
 'Meterstanden dal 0 (D) 377 (M) 377',
 'Meterstanden teruglevering normaal 0 (D) 1.083 (M) -1.083',
 'Meterstanden teruglevering dal 0 (D) 396 (M) -396',
 'Aantal dagen 120','Totaal verbruik -817','Budget Thuis B.V.','www.budgetthuis.nl'
].join('\n');
const currentBudgetGas=[
 'Specificatie Gas','Verbruik vorige meter',
 'Startdatum 07-08-2025 Einddatum 10-04-2026 Verbruik in m³',
 'Meterstanden 68.698 (K) 69.069 (D) 371',
 'Aantal dagen 246','Totaal verbruik * 370,55',
 'Verbruik nieuwe meter',
 'Startdatum 10-04-2026 Einddatum 08-08-2026 Verbruik in m³',
 'Meterstanden 0 (D) 63 (M) 63',
 'Aantal dagen 120','Totaal verbruik * 64,76','Budget Thuis B.V.','www.budgetthuis.nl'
].join('\n');

test('current Budget invoice sums both electricity meter periods including a net-export period',()=>{
 const result=readBudgetMeterData(currentBudgetElectricity);
 assert.ok(result);
 assert.equal(result.electricity_import_kwh,3656);
 assert.equal(result.electricity_feed_in_kwh,2891);
 assert.equal(result.electricity_net_kwh,765);
 assert.equal(result.period,'07-08-2025 tot 08-08-2026');
 assert.deepEqual(result.meter_period_ranges,[
  {start:'07-08-2025',end:'10-04-2026'},
  {start:'10-04-2026',end:'08-08-2026'}
 ]);
 assert.deepEqual(result.period_meters,[
  {period:'07-08-2025 tot 10-04-2026',import_kwh:2994,feed_kwh:1412},
  {period:'10-04-2026 tot 08-08-2026',import_kwh:662,feed_kwh:1479}
 ]);
 assert.equal(result.pdf_meter_data_verified,true);
 assert.equal(result.period_meters_verified,true);
});

test('current Budget invoice sums corrected gas consumption across the meter replacement',()=>{
 const result=readBudgetMeterData(currentBudgetGas);
 assert.ok(result);
 assert.equal(result.gas_m3,435.31);
 assert.equal(result.period,'07-08-2025 tot 08-08-2026');
 assert.deepEqual(result.gas_period_meters,[
  {period:'07-08-2025 tot 10-04-2026',gas_m3:370.55},
  {period:'10-04-2026 tot 08-08-2026',gas_m3:64.76}
 ]);
 assert.equal(result.pdf_meter_data_verified,true);
});

test('current Budget invoice meter periods reconcile with the full invoice summary',()=>{
 const electricity=readBudgetMeterData(currentBudgetElectricity);
 const gas=readBudgetMeterData(currentBudgetGas);
 const summary={
  page_type:'summary',supplier:'Budget Energie',
  electricity_total_eur:451.31,gas_total_eur:813.48,total_energy_costs_eur:1264.79,
  advances_paid_eur:2210,discount_eur:200,refund_or_amount_due_eur:1145.21,settlement_direction:'refund'
 };
 const merged=mergeSourceFields([electricity,gas,summary]);
 assert.equal(merged.billing_period,'07-08-2025 tot 08-08-2026');
 assert.equal(merged.electricity_import_kwh,3656);
 assert.equal(merged.electricity_feed_in_kwh,2891);
 assert.equal(merged.electricity_net_kwh,765);
 assert.equal(merged.gas_m3,435.31);
 assert.deepEqual(sumCoveredElectricityMeters([electricity],merged.billing_period),{
  electricity_import_kwh:3656,electricity_feed_in_kwh:2891,electricity_net_kwh:765
 });
});

test('browser PDF filter preserves distributor D meter status and negative subperiod totals',()=>{
 const html=readFileSync(new URL('../public/index.html',import.meta.url),'utf8');
 const start=html.indexOf('function filterPdfEvidence('),end=html.indexOf('async function pdfToDataUrls(',start);
 assert.ok(start>=0&&end>start);
 const filter=Function(html.slice(start,end)+';return filterPdfEvidence;')();
 const lines=currentBudgetElectricity.split('\n');
 const filtered=filter(lines);
 assert.ok(filtered.includes('Specificatie Elektriciteit'));
 assert.ok(filtered.includes('Budget Thuis B.V.'));
 assert.ok(filtered.includes('www.budgetthuis.nl'));
 assert.ok(filtered.includes('Meterstanden normaal 36.974 (K) 39.968 (D) 2.994'));
 assert.ok(filtered.includes('Meterstanden teruglevering normaal 0 (D) 1.083 (M) -1.083'));
 assert.ok(filtered.includes('Totaal verbruik -817'));
 const parsed=readBudgetMeterData(filtered);
 assert.equal(parsed?.electricity_import_kwh,3656);
 assert.equal(parsed?.electricity_feed_in_kwh,2891);
 assert.equal(parsed?.electricity_net_kwh,765);
 const gasFiltered=filter(currentBudgetGas.split('\n'));
 assert.ok(gasFiltered.includes('Specificatie Gas'));
 assert.ok(gasFiltered.includes('Budget Thuis B.V.'));
 const gasParsed=readBudgetMeterData(gasFiltered);
 assert.equal(gasParsed?.gas_m3,435.31);
});


test('Worker page shortcut returns actual Budget Thuis meter replacement evidence without an AI call',async()=>{
 for(const [text,expected] of [
  [currentBudgetElectricity,{electricity_import_kwh:3656,electricity_feed_in_kwh:2891,electricity_net_kwh:765}],
  [currentBudgetGas,{gas_m3:435.31}]
 ]){
  const response=await worker.fetch(new Request('https://example.test/api/analyze-energy',{
   method:'POST',headers:{'content-type':'application/json'},
   body:JSON.stringify({mode:'page',pages:['data:image/png;base64,AAAA'],pageTexts:[text]})
  }),{
   RATE_LIMITER:{limit:async()=>({success:true})},
   AI:{run:async()=>{throw Error('Verified Budget meter page should not invoke AI');}}
  });
  assert.equal(response.status,200);
  const page=JSON.parse((await response.json()).pageResult);
  for(const [key,value] of Object.entries(expected))assert.equal(page[key],value);
  assert.equal(page.pdf_meter_data_verified,true);
 }
});
