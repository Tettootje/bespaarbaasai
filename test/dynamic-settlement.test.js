import test from 'node:test';
import assert from 'node:assert/strict';
import {readDynamicSettlement,readGeneralSettlement} from '../src/dynamic-settlement.js';
import worker,{mergeSourceFields} from '../src/index.js';
import {readPeriodOverview} from '../src/period-overview.js';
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

test('Pure Energie summary and complete meter registers can be recovered across separate PDF layouts',()=>{
 const summary=[
  'Jaarafrekening 2024/2025',
  'Verbruikskosten elektriciteit - 100% groen € 178,22',
  'Af: In rekening gebrachte termijnbedragen € -363,00',
  'Subtotaal (incl. btw) € -184,78',
  'Door je te ontvangen € 184,78',
  'Totaal betaalde termijnbedragen: € 363,00'
 ].join('\n');
 const meters=[
  'Normaal 1576 (P4) 14-2-2024 2108 (P4) 1-1-2025 322 532',
  'Laag 1592 (P4) 14-2-2024 2018 (P4) 1-1-2025 322 426',
  'Teruglevering normaal 0 (P4) 14-2-2024 0 (P4) 1-1-2025 322 0',
  'Teruglevering Laag 0 (P4) 14-2-2024 0 (P4) 1-1-2025 322 0',
  'Normaal 2108 (P4) 1-1-2025 2194 (P4) 14-2-2025 44 86',
  'Laag 2018 (P4) 1-1-2025 2081 (P4) 14-2-2025 44 63',
  'Teruglevering normaal 0 (P4) 1-1-2025 0 (P4) 14-2-2025 44 0',
  'Teruglevering Laag 0 (P4) 1-1-2025 0 (P4) 14-2-2025 44 0',
  'Totaal verbruik 1.107'
 ].join('\n');
 const p=readDynamicSettlement(summary+'\n---PDF-LAYOUT---\n'+meters);
 assert.equal(p?.electricity_total_eur,178.22);
 assert.equal(p?.total_energy_costs_eur,178.22);
 assert.equal(p?.advances_paid_eur,363);
 assert.equal(p?.refund_or_amount_due_eur,184.78);
 assert.equal(p?.settlement_direction,'refund');
 assert.equal(p?.billing_period,'14-02-2024 tot 14-02-2025');
 assert.equal(p?.electricity_import_kwh,1107);
 assert.equal(p?.electricity_feed_in_kwh,0);
 assert.equal(p?.electricity_net_kwh,1107);
});

test('conflicting dynamic settlement amounts across PDF layouts are rejected',()=>{
 const a=['Jaarafrekening 2024/2025','Verbruikskosten elektriciteit - 100% groen € 178,22','Totaal betaalde termijnbedragen: € 363,00','Door je te ontvangen € 184,78','Subtotaal (incl. btw) € -184,78'].join('\n');
 const b=a.replace('€ 178,22','€ 179,22').replace('€ 184,78','€ 183,78').replace('€ -184,78','€ -183,78');
 assert.equal(readDynamicSettlement(a+'\n---PDF-LAYOUT---\n'+b),null);
});

test('browser PDF evidence filter keeps the Pure Energie settlement and meter rows needed by the parser',()=>{
 const html=readFileSync(new URL('../public/index.html',import.meta.url),'utf8');
 const start=html.indexOf('function filterPdfEvidence('),end=html.indexOf('async function pdfToDataUrls(',start);
 const filter=Function(html.slice(start,end)+';return filterPdfEvidence;')();
 const summary=filter([
  'Jaarafrekening 2024/2025',
  'Verbruikskosten elektriciteit - 100% groen € 178,22',
  'Af: In rekening gebrachte termijnbedragen € -363,00',
  'Subtotaal (incl. btw) € -184,78',
  'Door je te ontvangen € 184,78',
  'Totaal betaalde termijnbedragen: € 363,00'
 ]);
 const meters=filter([
  'Normaal 1576 (P4) 14-2-2024 2108 (P4) 1-1-2025 322 532',
  'Laag 1592 (P4) 14-2-2024 2018 (P4) 1-1-2025 322 426',
  'Teruglevering normaal 0 (P4) 14-2-2024 0 (P4) 1-1-2025 322 0',
  'Teruglevering Laag 0 (P4) 14-2-2024 0 (P4) 1-1-2025 322 0',
  'Normaal 2108 (P4) 1-1-2025 2194 (P4) 14-2-2025 44 86',
  'Laag 2018 (P4) 1-1-2025 2081 (P4) 14-2-2025 44 63',
  'Teruglevering normaal 0 (P4) 1-1-2025 0 (P4) 14-2-2025 44 0',
  'Teruglevering Laag 0 (P4) 1-1-2025 0 (P4) 14-2-2025 44 0',
  'Totaal verbruik 1.107'
 ]);
 const p=readDynamicSettlement(summary+'\n---PDF-LAYOUT---\n'+meters);
 assert.equal(p?.electricity_import_kwh,1107);
 assert.equal(p?.electricity_net_kwh,1107);
 assert.equal(p?.total_energy_costs_eur,178.22);
 assert.equal(p?.advances_paid_eur,363);
 assert.equal(p?.refund_or_amount_due_eur,184.78);
});


const vandebronSummary=[
 'Vandebron Energie B.V.','Financieel overzicht',
 'In rekening gebracht € -2.040,00',
 'Elektriciteit € 520,90','Gas € 262,33',
 'Energiebelasting € 372,80','Vermindering energiebelasting € -632,96',
 'Netbeheerkosten € 609,29','Totaal incl BTW € 1.132,36',
 'Je ontvangt: € 907,64'
].join('\n');

test('supplier-neutral settlement reader verifies the uploaded Vandebron financial summary',()=>{
 const result=readGeneralSettlement(vandebronSummary);
 assert.ok(result);
 assert.equal(result.supplier,'Vandebron');
 assert.equal(result.total_energy_costs_eur,1132.36);
 assert.equal(result.advances_paid_eur,2040);
 assert.equal(result.refund_or_amount_due_eur,907.64);
 assert.equal(result.settlement_direction,'refund');
 assert.equal(result.pdf_settlement_verified,true);
});

test('general settlement reader rejects an arithmetic mismatch or an incomplete summary',()=>{
 assert.equal(readGeneralSettlement(vandebronSummary.replace('€ 907,64','€ 907,65')),null);
 assert.equal(readGeneralSettlement(vandebronSummary.replace('Totaal incl BTW € 1.132,36','Totaal incl BTW € 1.132,35')),null);
 assert.equal(readGeneralSettlement(vandebronSummary.replace('Je ontvangt: € 907,64','')),null);
});

test('browser PDF filter preserves Vandebron settlement evidence and Worker uses it without AI',async()=>{
 const html=readFileSync(new URL('../public/index.html',import.meta.url),'utf8');
 const start=html.indexOf('function filterPdfEvidence('),end=html.indexOf('async function pdfToDataUrls(',start);
 const filter=Function(html.slice(start,end)+';return filterPdfEvidence;')();
 const filtered=filter(vandebronSummary.split('\n'));
 for(const line of ['In rekening gebracht € -2.040,00','Totaal incl BTW € 1.132,36','Je ontvangt: € 907,64'])assert.ok(filtered.includes(line),line);
 assert.equal(readGeneralSettlement(filtered)?.refund_or_amount_due_eur,907.64);
 const response=await worker.fetch(new Request('https://example.test/api/analyze-energy',{
  method:'POST',headers:{'content-type':'application/json'},
  body:JSON.stringify({mode:'page',pages:['data:image/png;base64,AAAA'],pageTexts:[filtered]})
 }),{
  RATE_LIMITER:{limit:async()=>({success:true})},
  AI:{run:async()=>{throw Error('Verified Vandebron summary should not invoke AI');}}
 });
 assert.equal(response.status,200);
 const page=JSON.parse((await response.json()).pageResult);
 assert.equal(page.total_energy_costs_eur,1132.36);
 assert.equal(page.advances_paid_eur,2040);
 assert.equal(page.refund_or_amount_due_eur,907.64);
 assert.equal(page.settlement_direction,'refund');
 assert.equal(page.pdf_settlement_verified,true);
});


test('Vandebron financial summary and annual period overview merge into one verified invoice result',()=>{
 const overview=readPeriodOverview([
  'Meetperiodes elektriciteit en gas',
  'Eindafrekening periode 7 augustus 2024 tot 7 augustus 2025',
  'Periode Datum Reden Totaal incl.BTW',
  '1 7-8-2024 tot 1-1-2025 Tariefwijziging € 209,43',
  '2 1-1-2025 tot 7-8-2025 Beëindiging levering € 208,16',
  '= Totaal elektriciteit € 417,59',
  'Periode Datum Reden Totaal incl.BTW',
  '1 7-8-2024 tot 1-1-2025 Tariefwijziging € 249,18',
  '2 1-1-2025 tot 7-8-2025 Beëindiging levering € 465,59',
  '= Totaal gas € 714,77'
 ].join('\n'));
 const settlement=readGeneralSettlement(vandebronSummary);
 assert.ok(overview&&settlement);
 const result=mergeSourceFields([overview,settlement]);
 assert.equal(result.supplier,'Vandebron');
 assert.equal(result.billing_period,'07-08-2024 tot 07-08-2025');
 assert.equal(result.electricity_total_eur,417.59);
 assert.equal(result.gas_total_eur,714.77);
 assert.equal(result.total_energy_costs_eur,1132.36);
 assert.equal(result.advances_paid_eur,2040);
 assert.equal(result.refund_or_amount_due_eur,907.64);
 assert.equal(result.settlement_direction,'refund');
});
