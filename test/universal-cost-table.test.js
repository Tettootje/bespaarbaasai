import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {readUniversalCostTable} from '../src/universal-cost-table.js';
import worker,{mergeSourceFields,reconcileCostRows} from '../src/index.js';
const bill=['Kostenoverzicht stroom','Periode: 1-1-2025 tot 1-1-2026','Omschrijving Bedrag incl. btw','Beursprijs € 180,00','Inkoopvergoeding € 40,00','Vastrecht € 60,00','Capaciteitstarief € 350,00','Energiebelasting € 100,00','Heffingskorting € -600,00','Totaal stroom € 130,00'].join('\n');
test('universal table works without a supplier and survives browser filtering',()=>{
 const html=readFileSync(new URL('../public/index.html',import.meta.url),'utf8');
 const filter=Function(html.slice(html.indexOf('function filterPdfEvidence('),html.indexOf('async function pdfToDataUrls('))+';return filterPdfEvidence;')();
 const page=readUniversalCostTable(filter(bill.split('\n')));
 assert.equal(page?.pdf_cost_subtotal_eur,130);
 assert.equal(page.cost_rows.length,6);
 const pages=[{page_type:'summary',electricity_total_eur:130,total_energy_costs_eur:130,billing_period:'01-01-2025 tot 01-01-2026'},page];
 const a=reconcileCostRows(mergeSourceFields(pages),pages);
 assert.equal(a.electricity_supply_costs_eur,220);
 assert.equal(a.network_costs_eur,350);
 assert.equal(a.tax_reduction_eur,-600);
});
test('universal parser rejects unknown costs, ambiguous columns, duplicates and incorrect totals',()=>{
 for(const bad of [bill.replace('130,00','131,00'),bill.replace('Vastrecht','Onbekende post'),bill.replace('Vastrecht € 60,00','Vastrecht € 60,00 € 60,00'),bill.replace('Vastrecht € 60,00','Vastrecht € 60,00\nVastrecht € 0,00'),bill.replace('incl. btw','excl. btw'),bill+'\n---PDF-LAYOUT---\n'+bill.replace('180,00','181,00').replace('130,00','131,00')])assert.equal(readUniversalCostTable(bad),null);
});
test('universal gas table works with alternative labels',()=>{
 const p=readUniversalCostTable(['Kostenspecificatie gas','01-01-2025 tot 01-01-2026','Omschrijving Bedrag incl btw','Leveringstarief € 300,00','Netwerktarief € 200,00','Abonnementskosten levering € 60,00','Energiebelasting € 100,00','Totaal gas € 660,00'].join('\n'));
 assert.equal(p?.page_type,'gas_costs');assert.equal(p.pdf_cost_subtotal_eur,660);
});
test('universal verified PDF table bypasses the AI model',async()=>{
 const r=await worker.fetch(new Request('https://example.test/api/analyze-energy',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({mode:'page',pages:['data:image/png;base64,AAAA'],pageTexts:[bill]})}),{RATE_LIMITER:{limit:async()=>({success:true})},AI:{run:async()=>{throw Error('unexpected AI call')}}});
 assert.equal(r.status,200);assert.equal(JSON.parse((await r.json()).pageResult).pdf_cost_subtotal_eur,130);
});


test('universal table accepts explicit EUR amounts and alternative negative signs',()=>{
 const variant=bill.replaceAll('€','EUR').replace('EUR -600,00','- EUR 600,00');
 assert.equal(readUniversalCostTable(variant)?.pdf_cost_subtotal_eur,130);
 assert.equal(readUniversalCostTable(bill.replace('€ -600,00','€ 600,00 −'))?.cost_rows.find(r=>r.kind==='reduction').amount,-600);
 assert.equal(readUniversalCostTable(bill.replace('€ -600,00','- € -600,00')),null);
 const large=bill.replace('€ 180,00','€ 1 180,00').replace('€ 130,00','€ 1 130,00');
 assert.equal(readUniversalCostTable(large)?.pdf_cost_subtotal_eur,1130);
});


test('alternate explicit euro formats survive browser filtering and verified table parsing',()=>{
 const html=readFileSync(new URL('../public/index.html',import.meta.url),'utf8');
 const filter=Function(html.slice(html.indexOf('function filterPdfEvidence('),html.indexOf('async function pdfToDataUrls('))+';return filterPdfEvidence;')();
 const variant=bill.replaceAll('€','EUR').replace('EUR -600,00','- EUR 600,00').replace('EUR 180,00','EUR 1 180,00').replace('EUR 130,00','EUR 1 130,00');
 const page=readUniversalCostTable(filter(variant.split(String.fromCharCode(10))));
 assert.equal(page?.pdf_cost_subtotal_eur,1130);
 assert.equal(page.cost_rows.find(r=>r.kind==='reduction').amount,-600);
 const invalid=variant.replace('- EUR 600,00','- EUR -600,00');
 assert.equal(readUniversalCostTable(filter(invalid.split(String.fromCharCode(10)))),null);
});


test('alternative cost table headings survive browser filtering with explicit inclusive VAT',()=>{
 const html=readFileSync(new URL('../public/index.html',import.meta.url),'utf8');
 const filter=Function(html.slice(html.indexOf('function filterPdfEvidence('),html.indexOf('async function pdfToDataUrls('))+';return filterPdfEvidence;')();
 for(const title of ['Kostenopbouw stroom','Kostendetails stroom']){
  const variant=bill.replace('Kostenoverzicht stroom',title).replace('Omschrijving Bedrag incl. btw','Kostenpost Kosten inclusief btw');
  assert.equal(readUniversalCostTable(filter(variant.split(String.fromCharCode(10))))?.pdf_cost_subtotal_eur,130);
  assert.equal(readUniversalCostTable(variant.replace('inclusief btw','exclusief btw')),null);
 }
});
