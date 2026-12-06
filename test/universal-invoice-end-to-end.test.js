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
 assert.deepEqual(a.invoice_checks.map(x=>x.status),['consistent','consistent','consistent']);
});
test('electricity-only invoice through same pipeline preserves unknown gas and discount',async()=>{
 const a=await run({page_type:'summary',billing_period:period,electricity_import_kwh:1100,electricity_feed_in_kwh:0,electricity_net_kwh:1100,electricity_total_eur:130,total_energy_costs_eur:130,advances_paid_eur:200,refund_or_amount_due_eur:70,settlement_direction:'refund'},[electricity]);
 assert.equal(a.electricity_only_invoice,true);
 assert.equal(a.gas_m3,null);
 assert.equal(a.discount_eur,null);
 assert.equal(a.tax_reduction_eur,-600);
 assert.deepEqual(a.invoice_checks.map(x=>x.status),['consistent','consistent','consistent']);
});


test('solar invoice keeps feed-in fees and credits separate through the full analysis pipeline',async()=>{
 const solar=table('Kostenoverzicht stroom',['Leveringstarief € 180,00','Vastrecht € 60,00','Netwerktarief € 350,00','Energiebelasting € 100,00','Heffingskorting € -600,00','Terugleverkosten € 240,00','Terugleververgoeding € -30,00'],'Totaal stroom € 300,00');
 const a=await run({page_type:'summary',supplier:'Fictieve leverancier',billing_period:period,electricity_import_kwh:3500,electricity_feed_in_kwh:2500,electricity_net_kwh:1000,gas_m3:400,electricity_total_eur:300,gas_total_eur:660,total_energy_costs_eur:960,advances_paid_eur:1200,refund_or_amount_due_eur:240,settlement_direction:'refund'},[solar,gas]);
 assert.equal(a.feed_in_costs_eur,240);
 assert.equal(a.feed_in_credit_eur,-30);
 assert.equal(a.electricity_total_eur,300);
 assert.equal(a.total_energy_costs_eur,960);
 assert.deepEqual(a.invoice_checks.map(x=>x.status),['consistent','consistent','consistent']);
});
