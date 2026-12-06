import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {readUniversalCostTable} from '../src/universal-cost-table.js';
import worker,{mergeSourceFields,reconcileCostRows,readBudgetPage} from '../src/index.js';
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

test('Budget Energy average-tariff electricity table is reconciled from invoice evidence',()=>{
 const text=[
  'Startdatum 05-09-2023 Einddatum 07-08-2024',
  'Leveringskosten',
  'Hoeveelheid (Gemiddeld) tarief incl. btw Bedrag',
  'Elektriciteit enkel tarief 1.273 kWh € 0,05349 € 68,09',
  'Energiebelasting 1.273 kWh € 0,13921 € 177,22',
  'Vermindering energiebelasting 337 dagen € -1,69365 € -570,76',
  'Netbeheer (transport) 337 dagen € 1,04415 € 351,88',
  'Vaste leveringskosten sep 2023 t/m aug 2024 € 5,75 € 69,00',
  'Totaal elektriciteit € 95,43'
 ].join('\n');
 const p=readUniversalCostTable(text);
 assert.equal(p?.page_type,'electricity_costs');
 assert.equal(p?.period,'05-09-2023 tot 07-08-2024');
 assert.equal(p?.pdf_cost_subtotal_eur,95.43);
 assert.deepEqual(p.cost_rows.map(x=>x.amount),[68.09,177.22,-570.76,351.88,69]);
});
test('Budget Energy average-tariff gas table is reconciled from invoice evidence',()=>{
 const text=[
  'Startdatum 05-09-2023 Einddatum 07-08-2024',
  'Leveringskosten',
  'Hoeveelheid (Gemiddeld) tarief incl. btw Bedrag',
  'Gastarief 407,47 m³ € 0,20330 € 82,84',
  'Energiebelasting 407,47 m³ € 0,66215 € 269,81',
  'Netbeheer (transport) 337 dagen € 0,47427 € 159,83',
  'Vaste leveringskosten sep 2023 t/m aug 2024 € 5,75 € 69,00',
  'Totaal gas € 581,48'
 ].join('\n');
 const p=readUniversalCostTable(text);
 assert.equal(p?.page_type,'gas_costs');
 assert.equal(p?.period,'05-09-2023 tot 07-08-2024');
 assert.equal(p?.pdf_cost_subtotal_eur,581.48);
 assert.deepEqual(p.cost_rows.map(x=>x.amount),[82.84,269.81,159.83,69]);
});
test('Budget Energy average-tariff table rejects a mismatched subtotal',()=>{
 const text=[
  'Startdatum 05-09-2023 Einddatum 07-08-2024','Leveringskosten',
  'Hoeveelheid (Gemiddeld) tarief incl. btw Bedrag',
  'Gastarief 407,47 m³ € 0,20330 € 82,84',
  'Energiebelasting 407,47 m³ € 0,66215 € 269,81',
  'Netbeheer (transport) 337 dagen € 0,47427 € 159,83',
  'Vaste leveringskosten sep 2023 t/m aug 2024 € 5,75 € 69,00',
  'Totaal gas € 580,48'
 ].join('\n');
 assert.equal(readUniversalCostTable(text),null);
});

test('real Budget Energy electricity page extracts meter use and reconciles all cost rows',()=>{
 const text=[
  'Budget Energie','Startdatum 05-09-2023 Einddatum 07-08-2024','Verbruik Elektriciteit',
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
 const p=readBudgetPage(text);
 assert.equal(p?.electricity_total_eur,95.43);
 assert.equal(p?.electricity_import_kwh,3511);
 assert.equal(p?.electricity_feed_in_kwh,2238);
 assert.equal(p?.electricity_net_kwh,1273);
 assert.equal(p?.cost_rows.reduce((n,r)=>n+Math.round(r.amount*100),0),9543);
});
test('real Budget Energy gas page extracts corrected usage and reconciles gas cost rows',()=>{
 const text=[
  'Budget Energie','Startdatum 05-09-2023 Einddatum 07-08-2024','Verbruik Gas',
  'Meterstanden 67.896 (K) 68.304 (K)','Totaal verbruik 407,47',
  'Leveringskosten','Hoeveelheid (Gemiddeld) tarief incl. btw Bedrag',
  'Gastarief 407,47 m³ € 0,20330 € 82,84',
  'Energiebelasting 407,47 m³ € 0,66215 € 269,81',
  'Netbeheer (transport) 337 dagen € 0,47427 € 159,83',
  'Vaste leveringskosten sep 2023 t/m aug 2024 € 5,75 € 69,00',
  'Totaal gas € 581,48'
 ].join('\n');
 const p=readBudgetPage(text);
 assert.equal(p?.gas_m3,407.47);
 assert.equal(p?.gas_total_eur,581.48);
 assert.equal(p?.cost_rows.reduce((n,r)=>n+Math.round(r.amount*100),0),58148);
});
test('real Budget Energy overview reconciles advances and refund independently',()=>{
 const text=[
  'Budget Energie','Overzicht','Leveringskosten elektriciteit € 95,43',
  'Leveringskosten gas € 581,48','In mindering gebrachte termijnbedragen € -2.040,00',
  'Totaal door u te ontvangen € 1.363,09'
 ].join('\n');
 const p=readBudgetPage(text);
 assert.equal(p?.electricity_total_eur,95.43);
 assert.equal(p?.gas_total_eur,581.48);
 assert.equal(p?.advances_paid_eur,2040);
 assert.equal(p?.refund_or_amount_due_eur,1363.09);
 assert.equal(p?.settlement_direction,'refund');
});

test('PDF evidence filter keeps Budget Energy meter, average tariff and refund rows',()=>{
 const html=readFileSync(new URL('../public/index.html',import.meta.url),'utf8');
 const filter=Function(html.slice(html.indexOf('function filterPdfEvidence('),html.indexOf('async function pdfToDataUrls('))+';return filterPdfEvidence;')();
 const lines=[
  'Budget Energie','Startdatum 05-09-2023 Einddatum 07-08-2024','Verbruik Elektriciteit',
  'Meterstanden normaal 29.608 (K) 33.119 (K) 3.511',
  'Meterstanden teruglevering normaal 11.592 (K) 13.830 (K) -2.238',
  'Totaal verbruik 1.273','Leveringskosten',
  'Hoeveelheid (Gemiddeld) tarief incl. btw Bedrag',
  'Elektriciteit enkel tarief 1.273 kWh € 0,05349 € 68,09',
  'Energiebelasting 1.273 kWh € 0,13921 € 177,22',
  'Vermindering energiebelasting 337 dagen € -1,69365 € -570,76',
  'Netbeheer (transport) 337 dagen € 1,04415 € 351,88',
  'Vaste leveringskosten sep 2023 t/m aug 2024 € 5,75 € 69,00',
  'Totaal elektriciteit € 95,43',
  'Overzicht','Leveringskosten elektriciteit € 95,43','Leveringskosten gas € 581,48',
  'In mindering gebrachte termijnbedragen € -2.040,00','Totaal door u te ontvangen € 1.363,09'
 ];
 const filtered=filter(lines);
 for(const line of lines)assert.ok(filtered.includes(line),'missing filtered evidence: '+line);
});

test('Budget Energy three-page year statement reconciles usage, itemized costs and refund end to end',()=>{
 const electricity=readBudgetPage([
  'Budget Energie','Startdatum 05-09-2023 Einddatum 07-08-2024','Verbruik Elektriciteit',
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
 ].join('\n'));
 const gas=readBudgetPage([
  'Budget Energie','Startdatum 05-09-2023 Einddatum 07-08-2024','Verbruik Gas',
  'Meterstanden 67.896 (K) 68.304 (K)','Totaal verbruik 407,47',
  'Leveringskosten','Hoeveelheid (Gemiddeld) tarief incl. btw Bedrag',
  'Gastarief 407,47 m³ € 0,20330 € 82,84',
  'Energiebelasting 407,47 m³ € 0,66215 € 269,81',
  'Netbeheer (transport) 337 dagen € 0,47427 € 159,83',
  'Vaste leveringskosten sep 2023 t/m aug 2024 € 5,75 € 69,00',
  'Totaal gas € 581,48'
 ].join('\n'));
 const summary=readBudgetPage([
  'Budget Energie','Overzicht','Leveringskosten elektriciteit € 95,43',
  'Leveringskosten gas € 581,48','In mindering gebrachte termijnbedragen € -2.040,00',
  'Totaal door u te ontvangen € 1.363,09'
 ].join('\n'));
 assert.ok(electricity&&gas&&summary);
 const pages=[electricity,gas,summary];
 const result=mergeSourceFields(pages);
 reconcileCostRows(result,pages);
 assert.equal(result.electricity_import_kwh,3511);
 assert.equal(result.electricity_feed_in_kwh,2238);
 assert.equal(result.electricity_net_kwh,1273);
 assert.equal(result.gas_m3,407.47);
 assert.equal(result.electricity_total_eur,95.43);
 assert.equal(result.gas_total_eur,581.48);
 assert.equal(result.total_energy_costs_eur,676.91);
 assert.equal(result.advances_paid_eur,2040);
 assert.equal(result.refund_or_amount_due_eur,1363.09);
 assert.equal(result.settlement_direction,'refund');
 assert.equal(result.electricity_supply_costs_eur,68.09);
 assert.equal(result.electricity_network_costs_eur??result.network_costs_eur,351.88);
 assert.equal(result.tax_reduction_eur,-570.76);
 assert.equal(result.gas_supply_costs_eur,82.84);
 assert.equal(result.gas_network_costs_eur,159.83);
});

test('supplier-independent average tariff tables accept usage suffixes and expose per-unit rates',()=>{
 const electricity=[
  'Andere leverancier','Startdatum 05-09-2023 Einddatum 07-08-2024 Verbruik in kWh',
  'Leveringskosten','Hoeveelheid (Gemiddeld) tarief incl. btw Bedrag',
  'Elektriciteit enkel tarief 1.273 kWh € 0,05349 € 68,09',
  'Energiebelasting 1.273 kWh € 0,13921 € 177,22',
  'Vermindering energiebelasting 337 dagen € -1,69365 € -570,76',
  'Netbeheer (transport) 337 dagen € 1,04415 € 351,88',
  'Vaste leveringskosten sep 2023 t/m aug 2024 € 5,75 € 69,00',
  'Totaal elektriciteit € 95,43'
 ].join('\n');
 const e=readUniversalCostTable(electricity);
 assert.equal(e?.period,'05-09-2023 tot 07-08-2024');
 assert.equal(e?.pdf_cost_subtotal_eur,95.43);
 assert.deepEqual(e?.tariff_rows.map(x=>[x.label,x.unit,x.supply,x.tax,x.vat_included]),[
  ['Elektriciteit enkel tarief','kWh',0.05349,null,true],
  ['Energiebelasting','kWh',null,0.13921,true]
 ]);

 const gas=[
  'Andere leverancier','Startdatum 05-09-2023 Einddatum 07-08-2024 Verbruik in m³',
  'Leveringskosten','Hoeveelheid (Gemiddeld) tarief incl. btw Bedrag',
  'Gastarief 407,47 m³ € 0,20330 € 82,84',
  'Energiebelasting 407,47 m³ € 0,66215 € 269,81',
  'Netbeheer (transport) 337 dagen € 0,47427 € 159,83',
  'Vaste leveringskosten sep 2023 t/m aug 2024 € 5,75 € 69,00',
  'Totaal gas € 581,48'
 ].join('\n');
 const g=readUniversalCostTable(gas);
 assert.equal(g?.period,'05-09-2023 tot 07-08-2024');
 assert.equal(g?.pdf_cost_subtotal_eur,581.48);
 assert.deepEqual(g?.tariff_rows.map(x=>[x.label,x.unit,x.supply,x.tax,x.vat_included]),[
  ['Gastarief','m³',0.2033,null,true],
  ['Energiebelasting','m³',null,0.66215,true]
 ]);
});


test('universal average table combines split date evidence and accepts a reconciled table without a network row',()=>{
 const text=[
  [
   'Andere leverancier','Startdatum','05-09-2023','Leveringskosten',
   'Hoeveelheid (Gemiddeld) tarief incl. btw Bedrag',
   'Elektriciteit enkel tarief 1.273 kWh € 0,40000 € 509,20',
   'Energiebelasting 1.273 kWh € 0,13000 € 165,49'
  ].join('\n'),
  [
   'Einddatum','07-08-2024',
   'Vermindering energiebelasting 337 dagen € -1,69365 € -570,76',
   'Vaste leveringskosten sep 2023 t/m aug 2024 € 5,75 € 69,00',
   'Totaal elektriciteit € 172,93'
  ].join('\n')
 ].join('\n---PDF-LAYOUT---\n');
 const p=readUniversalCostTable(text);
 assert.equal(p?.period,'05-09-2023 tot 07-08-2024');
 assert.equal(p?.pdf_cost_subtotal_eur,172.93);
 assert.equal(p?.cost_rows.length,4);
 const a=reconcileCostRows({electricity_total_eur:172.93,observations:[]},[p]);
 assert.equal(a.electricity_supply_costs_eur,509.20);
 assert.equal(a.electricity_tax_eur,165.49);
 assert.equal(a.tax_reduction_eur,-570.76);
 assert.equal(a.fixed_electricity_costs_eur,69);
 assert.equal(a.network_costs_eur,null);
});

test('simple universal table without a network line stays verified and leaves network costs unknown',()=>{
 const text=[
  'Kostenoverzicht stroom','Periode: 01-01-2025 tot 01-01-2026',
  'Omschrijving Bedrag incl. btw',
  'Beursprijs € 180,00','Vastrecht € 60,00',
  'Energiebelasting € 100,00','Heffingskorting € -600,00',
  'Totaal stroom € -260,00'
 ].join('\n');
 const p=readUniversalCostTable(text);
 assert.equal(p?.pdf_cost_subtotal_eur,-260);
 assert.equal(p?.cost_rows.length,4);
 const a=reconcileCostRows({electricity_total_eur:-260,observations:[]},[p]);
 assert.equal(a.electricity_supply_costs_eur,180);
 assert.equal(a.fixed_electricity_costs_eur,60);
 assert.equal(a.electricity_tax_eur,100);
 assert.equal(a.tax_reduction_eur,-600);
 assert.equal(a.network_costs_eur,null);
});


test('simple universal parser combines split periods and cost rows from PDF layouts',()=>{
 const text=[
  [
   'Onbekende leverancier','Kostenoverzicht stroom','Periode:',
   '01-01-2025 tot 01-01-2026','Omschrijving Bedrag incl. btw',
   'Beursprijs € 180,00','Vastrecht € 60,00'
  ].join('\n'),
  [
   'Energiebelasting € 100,00','Heffingskorting € -600,00',
   'Totaal stroom € -260,00'
  ].join('\n')
 ].join('\n---PDF-LAYOUT---\n');
 const p=readUniversalCostTable(text);
 assert.equal(p?.period,'01-01-2025 tot 01-01-2026');
 assert.equal(p?.pdf_cost_subtotal_eur,-260);
 assert.equal(p?.cost_rows.length,4);
 const a=reconcileCostRows({electricity_total_eur:-260,observations:[]},[p]);
 assert.equal(a.electricity_supply_costs_eur,180);
 assert.equal(a.network_costs_eur,null);
 assert.equal(a.tax_reduction_eur,-600);
});


test('universal parser rejects a conflicting partial PDF layout even if another layout is complete',()=>{
 const conflicting=[
  'Kostenoverzicht stroom','Periode: 01-01-2025 tot 01-01-2026',
  'Omschrijving Bedrag incl. btw','Beursprijs € 181,00'
 ].join('\n');
 assert.equal(readUniversalCostTable(bill+'\n---PDF-LAYOUT---\n'+conflicting),null);
});


test('universal cost-page shortcut preserves verified generic meter registers on the same page',async()=>{
 const text=[
  'Periode 1 01-01-2025 tot 01-07-2025',
  'Telwerk Beginstand Eindstand Verbruik',
  'Enkel 1000 1500 500 kWh',
  'Enkel (teruglevering) 100 200 -100 kWh',
  'Kostenoverzicht stroom','01-01-2025 tot 01-07-2025',
  'Omschrijving Bedrag incl. btw',
  'Beursprijs € 100,00','Vastrecht € 20,00',
  'Totaal stroom € 120,00'
 ].join('\n');
 const env={RATE_LIMITER:{limit:async()=>({success:true})},AI:{run:async()=>{throw Error('unexpected AI call')}}};
 const response=await worker.fetch(new Request('https://example.test/api/analyze-energy',{
  method:'POST',headers:{'content-type':'application/json'},
  body:JSON.stringify({mode:'page',pages:['data:image/png;base64,AAAA'],pageTexts:[text]})
 }),env);
 assert.equal(response.status,200);
 const page=JSON.parse((await response.json()).pageResult);
 assert.equal(page.pdf_cost_rows_verified,true);
 assert.equal(page.period_meter_verified,true);
 assert.deepEqual(page.period_meter,{period:'01-01-2025 tot 01-07-2025',import_kwh:500,feed_kwh:100});
 assert.deepEqual(page.meter_period_ranges,[{start:'01-01-2025',end:'01-07-2025'}]);
});
