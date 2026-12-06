import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import worker from '../src/index.js';
const html=readFileSync(new URL('../public/index.html',import.meta.url),'utf8');
const filter=Function(html.slice(html.indexOf('function filterPdfEvidence('),html.indexOf('async function pdfToDataUrls('))+';return filterPdfEvidence;')();
const period='01-01-2025 tot 01-01-2026';
const table=(heading,rows,total)=>[heading,'Periode: '+period,'Omschrijving Bedrag incl. btw',...rows,total].join('\n');
const electricity=table('Kostenoverzicht stroom',['Beursprijs € 180,00','Inkoopvergoeding € 40,00','Vastrecht € 60,00','Capaciteitstarief € 350,00','Energiebelasting € 100,00','Heffingskorting € -600,00'],'Totaal stroom € 130,00');
const gas=table('Kostenspecificatie gas',['Leveringstarief € 300,00','Netwerktarief € 200,00','Abonnementskosten levering € 60,00','Energiebelasting € 100,00'],'Totaal gas € 660,00');
async function run(summary,tables){
 let calls=0;
 const env={RATE_LIMITER:{limit:async()=>({success:true})},AI:{run:async()=>{calls++;return {response:JSON.stringify(summary)};}}};
 const send=async body=>{
  const r=await worker.fetch(new Request('https://example.test/api/analyze-energy',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)}),env);
  assert.equal(r.status,200);return r.json();
 };
 const results=[];
 for(const text of ['',...tables]){
  const r=await send({mode:'page',pages:['data:image/png;base64,AAAA'],pageTexts:[filter(text.split('\n'))]});
  results.push(r.pageResult);
 }
 const {analysis}=await send({mode:'merge',results});
 assert.equal(calls,1,'only summary needs simulated model');
 return analysis;
}
test('complete unknown-supplier electricity and gas invoice through browser filter, worker and merge',async()=>{
 const a=await run({page_type:'summary',supplier:'Fictieve leverancier',billing_period:period,electricity_import_kwh:2000,electricity_feed_in_kwh:500,electricity_net_kwh:1500,gas_m3:400,electricity_total_eur:130,gas_total_eur:660,total_energy_costs_eur:790,advances_paid_eur:900,refund_or_amount_due_eur:110,settlement_direction:'refund'},[electricity,gas]);
 assert.equal(a.electricity_supply_costs_eur,220);
 assert.equal(a.gas_supply_costs_eur,300);
 assert.equal(a.gas_network_costs_eur,200);
 assert.equal(a.network_costs_eur,350);
 assert.equal(a.total_energy_costs_eur,790);
 assert.equal(a.electricity_only_invoice,false);
 assert.deepEqual(a.invoice_checks.map(x=>x.status),['consistent','consistent','unknown','consistent']);
});
test('electricity-only invoice through same pipeline preserves unknown gas and discount',async()=>{
 const a=await run({page_type:'summary',billing_period:period,electricity_import_kwh:1100,electricity_feed_in_kwh:0,electricity_net_kwh:1100,electricity_total_eur:130,total_energy_costs_eur:130,advances_paid_eur:200,refund_or_amount_due_eur:70,settlement_direction:'refund'},[electricity]);
 assert.equal(a.electricity_only_invoice,true);
 assert.equal(a.gas_m3,null);
 assert.equal(a.discount_eur,null);
 assert.equal(a.tax_reduction_eur,-600);
 assert.deepEqual(a.invoice_checks.map(x=>x.status),['consistent','consistent','consistent','consistent']);
});


test('actual browser page batching, Worker page analysis and final merge reconcile one complete Budget invoice',async()=>{
 const source=readFileSync(new URL('../public/index.html',import.meta.url),'utf8');
 const start=source.indexOf('    const results=new Array(pages.length);');
 const end=source.indexOf('    if(payload.analysis',start);
 assert.ok(start>=0&&end>start);
 const browserRun=Function('pages','pageTexts','send','statusBox','conversionNotes','return (async()=>{'+source.slice(start,end)+';return {results,payload};})()');
 const periodText='Startdatum 05-09-2023 Einddatum 07-08-2024';
 const electricity=[
  'Budget Energie',periodText,'Verbruik Elektriciteit',
  'Meterstanden normaal 29.608 (K) 33.119 (K) 3.511',
  'Meterstanden teruglevering normaal 11.592 (K) 13.830 (K) -2.238',
  'Totaal verbruik 1.273','Leveringskosten',
  'Hoeveelheid (Gemiddeld) tarief incl. btw Bedrag',
  'Elektriciteit enkel tarief 1.273 kWh € 0,05349 € 68,09',
  'Energiebelasting 1.273 kWh € 0,13921 € 177,22',
  'Vermindering energiebelasting 337 dagen € -1,69365 € -570,76',
  'Netbeheer (transport) 337 dagen € 1,04415 € 351,88',
  'Vaste leveringskosten sep 2023 t/m aug 2024 € 5,75 € 69,00',
  'Totaal elektriciteit € 95,43'
 ].join('\n');
 const gas=[
  'Budget Energie',periodText,'Verbruik Gas','Meterstanden 67.896 (K) 68.304 (K)',
  'Totaal verbruik 407,47','Leveringskosten','Hoeveelheid (Gemiddeld) tarief incl. btw Bedrag',
  'Gastarief 407,47 m³ € 0,20330 € 82,84',
  'Energiebelasting 407,47 m³ € 0,66215 € 269,81',
  'Netbeheer (transport) 337 dagen € 0,47427 € 159,83',
  'Vaste leveringskosten sep 2023 t/m aug 2024 € 5,75 € 69,00',
  'Totaal gas € 581,48'
 ].join('\n');
 const summary=[
  'Budget Energie','Overzicht','Leveringskosten elektriciteit € 95,43',
  'Leveringskosten gas € 581,48','In mindering gebrachte termijnbedragen € -2.040,00',
  'Totaal door u te ontvangen € 1.363,09'
 ].join('\n');
 const pageTexts=[electricity,gas,summary].map(t=>filter(t.split('\n')));
 const pages=pageTexts.map(()=>'data:image/jpeg;base64,AA==');
 const env={RATE_LIMITER:{limit:async()=>({success:true})},AI:{run:async()=>({response:JSON.stringify({page_type:'other',cost_rows:[],tariff_rows:[]})})}};
 let apiCalls=0;
 const send=async body=>{
  apiCalls++;
  const response=await worker.fetch(new Request('https://example.test/api/analyze-energy',{
   method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)
  }),env);
  const payload=await response.json();
  assert.equal(response.status,200,JSON.stringify(payload));
  return payload;
 };
 const run=await browserRun(pages,pageTexts,send,{},[]);
 const a=run.payload.analysis;
 assert.equal(run.results.length,3);
 assert.equal(a.electricity_import_kwh,3511);
 assert.equal(a.electricity_feed_in_kwh,2238);
 assert.equal(a.electricity_net_kwh,1273);
 assert.equal(a.gas_m3,407.47);
 assert.equal(a.electricity_total_eur,95.43);
 assert.equal(a.gas_total_eur,581.48);
 assert.equal(a.total_energy_costs_eur,676.91);
 assert.equal(a.advances_paid_eur,2040);
 assert.equal(a.refund_or_amount_due_eur,1363.09);
 assert.equal(a.settlement_direction,'refund');
 assert.equal(a.electricity_supply_costs_eur,68.09);
 assert.equal(a.network_costs_eur,351.88);
 assert.equal(a.tax_reduction_eur,-570.76);
 assert.equal(a.gas_supply_costs_eur,82.84);
 assert.equal(a.gas_network_costs_eur,159.83);
 assert.ok(apiCalls>=4,'three page calls and one final merge must reach the Worker');
});
