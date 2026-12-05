import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {readDynamicElectricityTable} from '../src/dynamic-electricity-table.js';
import worker,{mergeSourceFields,reconcileCostRows,readAdvanceEvidence} from '../src/index.js';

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

const pureInvoice=[
'Verbruiksoverzicht elektriciteit - 100% groen',
'Beursprijs (verbruik)',
'14-2-2024 tot 1-3-2024 47 € 0,07659 € 3,57',
'1-3-2024 tot 1-4-2024 102 € 0,07645 € 7,80',
'1-4-2024 tot 1-5-2024 88 € 0,07762 € 6,85',
'1-5-2024 tot 1-6-2024 102 € 0,07482 € 7,64',
'1-6-2024 tot 1-7-2024 88 € 0,08104 € 7,14',
'1-7-2024 tot 1-8-2024 59 € 0,07911 € 4,67',
'1-8-2024 tot 1-9-2024 75 € 0,09869 € 7,41',
'1-9-2024 tot 1-10-2024 115 € 0,09562 € 11,02',
'1-10-2024 tot 1-11-2024 97 € 0,10744 € 10,37',
'1-11-2024 tot 1-12-2024 94 € 0,15216 € 14,30',
'1-12-2024 tot 1-1-2025 91 € 0,15216 € 13,84',
'1-1-2025 tot 1-2-2025 99 € 0,15595 € 15,50',
'1-2-2025 tot 14-2-2025 51 € 0,16529 € 8,42',
'Inkoopvergoeding (verbruik)',
'14-2-2024 tot 1-1-2025 958 € 0,04000 € 38,33',
'1-1-2025 tot 14-2-2025 150 € 0,04000 € 6,01',
'Energiebelasting* Staffel',
'14-2-2024 tot 1-1-2025 0 - 2.900 958 € 0,13165 € 126,14',
'1-1-2025 tot 14-2-2025 0 - 2.900 150 € 0,12286 € 18,46',
'Opslag Duurzame Energie- en Klimaattransitie* Staffel',
'14-2-2024 tot 1-1-2025 0 - 2.900 958 € 0,00000 € 0,00',
'1-1-2025 tot 14-2-2025 0 - 2.900 150 € 0,00000 € 0,00',
'Vaste leveringskosten',
'14-2-2024 tot 1-1-2025 322 € 0,19836 € 63,88',
'1-1-2025 tot 14-2-2025 44 € 0,19890 € 8,75',
'Netbeheerkosten*',
'14-2-2024 tot 1-1-2025 Netwerkkosten 322 € 1,15858 € 373,07',
'1-1-2025 tot 14-2-2025 Netwerkkosten 44 € 1,29797 € 57,11',
'Vermindering energiebelasting*',
'14-2-2024 tot 1-1-2025 322 -€ 1,72511 -€ 555,49',
'1-1-2025 tot 14-2-2025 44 -€ 1,74024 -€ 76,57',
'Totale verbruikskosten elektriciteit € 178,22'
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
 assert.equal(a.electricity_rate_eur_kwh_status,'multiple');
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
test('Pure Energie dynamic invoice retains each dated variable kWh price and reconciles every cost',()=>{
 const p=readDynamicElectricityTable(pureInvoice);
 assert.equal(p?.pdf_cost_rows_verified,true);
 assert.equal(p.pdf_cost_subtotal_eur,178.22);
 assert.equal(p.cost_rows.length,25);
 assert.equal(p.tariff_rows.length,17);
 assert.equal(p.tariff_rows.filter(r=>r.label==='Beursprijs (verbruik)').length,13);
 assert.equal(p.tariff_rows.filter(r=>r.label==='Inkoopvergoeding (verbruik)').length,2);
 assert.equal(p.tariff_rows.filter(r=>r.label==='Energiebelasting').length,2);
 const summary={page_type:'summary',supplier:'Pure Energie',billing_period:'14-02-2024 tot 14-02-2025',electricity_total_eur:178.22,total_energy_costs_eur:178.22,advances_paid_eur:360};
 const pages=[summary,{...p,pdf_advance_amounts:[363]},{page_type:'meter_readings',pdf_has_electricity_evidence:true}];
 const merged=mergeSourceFields(pages);
 assert.equal(merged.electricity_only_invoice,true);
 assert.equal(merged.advances_paid_eur,363);
 assert.equal(merged.electricity_rate_eur_kwh_status,'multiple');
 assert.ok(!merged.observations.some(x=>x.includes('Tegenstrijdige bronwaarden voor advances_paid_eur')));
 assert.ok(!merged.missing_data.includes('gas_m3'));
 assert.ok(!merged.missing_data.includes('gas_total_eur'));
 reconcileCostRows(merged,pages);
 assert.equal(merged.electricity_supply_costs_eur,162.87);
 assert.equal(merged.network_costs_eur,430.18);
 assert.equal(merged.electricity_tax_eur,144.60);
 assert.equal(merged.fixed_electricity_costs_eur,72.63);
 assert.equal(merged.tax_reduction_eur,-632.06);
});
test('repeated positive and negative invoice representations of the same advances deduplicate',()=>{
 assert.deepEqual(readAdvanceEvidence('Af: In rekening gebrachte termijnbedragen € -363,00\nTotaal betaalde termijnbedragen: € 363,00'),[363]);
});

test('Pure Energie dynamic cost table is reconstructed from split PDF.js layouts',()=>{
 const lines=pureInvoice.split('\n');
 const text=[lines.slice(0,12).join('\n'),lines.slice(12,25).join('\n'),lines.slice(25).join('\n')].join('\n---PDF-LAYOUT---\n');
 const p=readDynamicElectricityTable(text);
 assert.equal(p?.pdf_cost_rows_verified,true);
 assert.equal(p?.pdf_cost_subtotal_eur,178.22);
 assert.equal(p?.cost_rows.length,25);
 const summary={page_type:'summary',supplier:'Pure Energie',billing_period:'14-02-2024 tot 14-02-2025',electricity_total_eur:178.22,total_energy_costs_eur:178.22,advances_paid_eur:363,refund_or_amount_due_eur:184.78,settlement_direction:'refund'};
 const pages=[summary,p,{page_type:'meter_readings',electricity_import_kwh:1107,electricity_feed_in_kwh:0,electricity_net_kwh:1107,annual_total_fields:['electricity_import_kwh','electricity_feed_in_kwh','electricity_net_kwh']}];
 const a=mergeSourceFields(pages);
 reconcileCostRows(a,pages);
 assert.equal(a.electricity_total_eur,178.22);
 assert.equal(a.electricity_supply_costs_eur,162.87);
 assert.equal(a.network_costs_eur,430.18);
 assert.equal(a.electricity_tax_eur,144.60);
 assert.equal(a.fixed_electricity_costs_eur,72.63);
 assert.equal(a.tax_reduction_eur,-632.06);
 assert.equal(a.advances_paid_eur,363);
 assert.equal(a.refund_or_amount_due_eur,184.78);
 assert.equal(a.electricity_import_kwh,1107);
 assert.equal(a.electricity_only_invoice,true);
});
test('conflicting complete dynamic cost tables across PDF layouts are rejected',()=>{
 const changed=pureInvoice.replace('€ 3,57','€ 3,58').replace('€ 178,22','€ 178,23');
 assert.equal(readDynamicElectricityTable(pureInvoice+'\n---PDF-LAYOUT---\n'+changed),null);
});

test('browser evidence filter plus multi-layout reconstruction preserves the Pure Energie cost subtotal',()=>{
 const html=readFileSync(new URL('../public/index.html',import.meta.url),'utf8');
 const start=html.indexOf('function filterPdfEvidence('),end=html.indexOf('async function pdfToDataUrls(',start);
 const filter=Function(html.slice(start,end)+';return filterPdfEvidence;')();
 const lines=pureInvoice.split('\n');
 const filtered=[lines.slice(0,12),lines.slice(12,25),lines.slice(25)].map(part=>filter(part)).join('\n---PDF-LAYOUT---\n');
 const p=readDynamicElectricityTable(filtered);
 assert.equal(p?.pdf_cost_rows_verified,true);
 assert.equal(p?.pdf_cost_subtotal_eur,178.22);
 assert.equal(p?.cost_rows.length,25);
});
