import test from 'node:test';
import assert from 'node:assert/strict';
import {readDynamicSettlement} from '../src/dynamic-settlement.js';
import {readFileSync} from 'node:fs';
test('dynamic settlement accepts only matching costs, advances and balance',()=>{
 const source=[
 'Jaarafrekening 2025/2026',
 'Verbruikskosten elektriciteit - 100% groen € 500,00',
 'Totaal betaalde termijnbedragen: € 800,00',
 'Door je te ontvangen € 300,00',
 'Subtotaal (incl. btw) € -300,00'
 ].join('\n');
 assert.deepEqual(readDynamicSettlement(source),{
  page_type:'summary',electricity_total_eur:500,total_energy_costs_eur:500,
  advances_paid_eur:800,refund_or_amount_due_eur:300,settlement_direction:'refund'
 });
});
test('dynamic settlement rejects discrepancies, duplicates and gas invoices',()=>{
 const source=[
 'Jaarafrekening 2025/2026',
 'Verbruikskosten elektriciteit - 100% groen € 500,00',
 'Totaal betaalde termijnbedragen: € 800,00',
 'Door je te ontvangen € 300,00',
 'Subtotaal (incl. btw) € -301,00'
 ].join('\n');
 assert.equal(readDynamicSettlement(source),null);
 assert.equal(readDynamicSettlement(source.replace('€ -301,00','€ -300,00')+'\nVerbruikskosten gas € 250,00'),null);
});
test('PDF text filter retains dynamic settlement evidence labels',()=>{
 const html=readFileSync(new URL('../public/index.html',import.meta.url),'utf8');
 const start=html.indexOf('function filterPdfEvidence('),end=html.indexOf('async function pdfToDataUrls(',start);
 assert.ok(start>=0&&end>start);
 const filter=Function(html.slice(start,end)+';return filterPdfEvidence;')();
 const lines=['Jaarafrekening 2025/2026','Verbruikskosten elektriciteit - 100% groen € 500,00','Totaal betaalde termijnbedragen: € 800,00','Door je te ontvangen € 300,00','Subtotaal (incl. btw) € -300,00'];
 assert.equal(filter(lines),lines.join('\n'));
});

test('PDF filter preserves all four registers and rejects gas in settlement',()=>{
 const html=readFileSync(new URL('../public/index.html',import.meta.url),'utf8');
 const start=html.indexOf('function filterPdfEvidence('),end=html.indexOf('async function pdfToDataUrls(',start);
 const filter=Function(html.slice(start,end)+';return filterPdfEvidence;')();
 const lines=['Jaarafrekening 2025/2026','Verbruikskosten elektriciteit - 100% groen € 500,00','Totaal betaalde termijnbedragen: € 800,00','Door je te ontvangen € 300,00','Subtotaal (incl. btw) € -300,00','Normaal 100 (P4) 1-1-2025 700 (P4) 1-1-2026 365 600','Laag 100 (P4) 1-1-2025 500 (P4) 1-1-2026 365 400','Teruglevering normaal 0 (P4) 1-1-2025 0 (P4) 1-1-2026 365 0','Teruglevering laag 0 (P4) 1-1-2025 0 (P4) 1-1-2026 365 0','Totaal verbruik 1.000'];
 const result=readDynamicSettlement(filter(lines));
 assert.equal(result.electricity_import_kwh,1000);
 assert.equal(result.electricity_feed_in_kwh,0);
 assert.equal(result.billing_period,'01-01-2025 tot 01-01-2026');
 assert.equal(readDynamicSettlement(filter([...lines,'Verbruikskosten gas € 250,00'])),null);
 assert.equal(readDynamicSettlement(filter(lines.filter(x=>!x.startsWith('Laag ')))).electricity_import_kwh,undefined);
});
