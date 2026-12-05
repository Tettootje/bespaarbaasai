import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {readDynamicElectricityTable} from '../src/dynamic-electricity-table.js';
import worker,{mergeSourceFields,reconcileCostRows} from '../src/index.js';
// Synthetic grouped table; no customer information or real invoice amounts.
const text=[
'Verbruiksoverzicht elektriciteit - 100% groen',
'Beursprijs (verbruik)',
'1-1-2025 tot 1-7-2025 100 € 0,10000 € 10,00',
'1-7-2025 tot 1-1-2026 200 € 0,20000 € 40,00',
'Inkoopvergoeding (verbruik)',
'1-1-2025 tot 1-1-2026 300 € 0,04000 € 12,00',
'Energiebelasting* Staffel',
'1-1-2025 tot 1-1-2026 0 - 2.900 300 € 0,10000 € 30,00',
'Opslag Duurzame Energie- en Klimaattransitie* Staffel',
'1-1-2025 tot 1-1-2026 0 - 2.900 300 € 0,00000 € 0,00',
'Vaste leveringskosten',
'1-1-2025 tot 1-1-2026 365 € 0,20000 € 73,00',
'Netbeheerkosten*',
'1-1-2025 tot 1-1-2026 Netwerkkosten 365 € 1,00000 € 365,00',
'Vermindering energiebelasting*',
'1-1-2025 tot 1-1-2026 365 -€ 1,50000 -€ 547,50',
'Totale verbruikskosten elektriciteit € -17,50'
].join('\n');
test('grouped dynamic costs survive evidence filtering and reconcile',()=>{
 const html=readFileSync(new URL('../public/index.html',import.meta.url),'utf8');
 const filter=Function(html.slice(html.indexOf('function filterPdfEvidence('),html.indexOf('async function pdfToDataUrls('))+';return filterPdfEvidence;')();
 const p=readDynamicElectricityTable(filter(text.split('\n')));
 assert.equal(p?.pdf_cost_subtotal_eur,-17.5);
 assert.equal(p.cost_rows.length,8);
 const a=mergeSourceFields([{page_type:'summary',electricity_total_eur:-17.5,total_energy_costs_eur:-17.5},p]);
 reconcileCostRows(a,[p]);
 assert.equal(a.electricity_supply_costs_eur,62);
 assert.equal(a.electricity_tax_eur,30);
 assert.equal(a.tax_reduction_eur,-547.5);
 assert.equal(a.electricity_rate_eur_kwh,null);
 assert.equal(a.gas_m3,null);
});
test('incomplete or conflicting dynamic table is rejected',()=>{
 assert.equal(readDynamicElectricityTable(text.replace('€ -17,50','€ -17,51')),null);
 assert.equal(readDynamicElectricityTable(text.replace('Inkoopvergoeding (verbruik)','Onbekende vergoeding')),null);
});
test('verified dynamic table bypasses model invocation',async()=>{
 const r=await worker.fetch(new Request('https://example.test/api/analyze-energy',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({mode:'page',pages:['data:image/png;base64,AAAA'],pageTexts:[text]})}),{RATE_LIMITER:{limit:async()=>({success:true})},AI:{run:async()=>{throw Error('unexpected AI call')}}});
 assert.equal(r.status,200);
 assert.equal(JSON.parse((await r.json()).pageResult).pdf_cost_subtotal_eur,-17.5);
});
