import test from 'node:test';
import assert from 'node:assert/strict';
import worker from '../src/index.js';

test('Budget meter fallback preserves AI cost rows on a cost-bearing page',async()=>{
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
