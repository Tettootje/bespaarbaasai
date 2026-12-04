import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {readBudgetPage,mergeSourceFields,reconcileCostRows} from '../src/index.js';
const html=readFileSync(new URL('../public/index.html',import.meta.url),'utf8');
const filter=Function(html.slice(html.indexOf('function filterPdfEvidence('),html.indexOf('async function pdfToDataUrls('))+';return filterPdfEvidence;')();
const ocrFilter=Function(html.slice(html.indexOf('function filterOcrEvidence('),html.indexOf('function filterPdfEvidence('))+';return filterOcrEvidence;')();
const page=(s)=>readBudgetPage(filter(s.trim().split('\n')));
test('older Budget combined pages retain allowlisted evidence and reconcile',()=>{
const summary=page('EINDNOTA\nBudget Energie\nLeveringskosten elektriciteit € 95,43\nLeveringskosten gas € 581,48\nKorting prijsplafond elektriciteit € 0,00\nKorting prijsplafond gas € 0,00\nIn mindering gebrachte termijnbedragen € -2.040,00\nTotaal door u te ontvangen € 1.363,09');
const electricity=page('Verbruik Elektriciteit\nStartdatum 05-09-2023 Einddatum 07-08-2024 Verbruik in kWh\nMeterstanden normaal 29.608 (K) 33.119 (K) 3.511\nMeterstanden teruglevering normaal 11.592 (K) 13.830 (K) -2.238\nTotaal verbruik 1.273\nLeveringskosten\nHoeveelheid (Gemiddeld) tarief incl. btw Bedrag\nElektriciteit enkel tarief 1.273 kWh € 0,05349 € 68,09\nEnergiebelasting 1.273 kWh € 0,13921 € 177,22\nVermindering energiebelasting 337 dagen € -1,69365 € -570,76\nNetbeheer (transport) 337 dagen € 1,04415 € 351,88\nVaste leveringskosten sep 2023 t/m aug 2024 € 5,75 € 69,00\nTotaal elektriciteit € 95,43\nBudget Energie');
const gas=page('Verbruik Gas\nStartdatum 05-09-2023 Einddatum 07-08-2024 Verbruik in m³\nMeterstanden 67.896 (K) 68.304 (K) 408\nTotaal verbruik * 407,47\nLeveringskosten\nHoeveelheid (Gemiddeld) tarief incl. btw Bedrag\nGastarief 407,47 m³ € 0,20330 € 82,84\nEnergiebelasting 407,47 m³ € 0,66215 € 269,81\nNetbeheer (transport) 337 dagen € 0,47427 € 159,83\nVaste leveringskosten sep 2023 t/m aug 2024 € 5,75 € 69,00\nTotaal gas € 581,48\nBudget Energie');
const price=page('Verbruik Gas\nPrijsplafond\nStartdatum 05-09-2023 Einddatum 01-01-2024\nTotaal verbruik 156,41\nBudget Energie');
assert.ok(summary&&electricity&&gas&&price);
const result=reconcileCostRows(mergeSourceFields([summary,electricity,gas,price]),[summary,electricity,gas,price]);
assert.equal(result.supplier,'Budget Energie');
assert.equal(result.electricity_import_kwh,3511);
assert.equal(result.electricity_feed_in_kwh,2238);
assert.equal(result.electricity_net_kwh,1273);
assert.equal(result.gas_m3,407.47);
assert.equal(result.electricity_rate_eur_kwh,.05349);
assert.equal(result.gas_rate_eur_m3,.20330);
assert.equal(result.gas_supply_costs_eur,82.84);
assert.equal(result.gas_network_costs_eur,159.83);
assert.equal(result.discount_eur,0);
assert.equal(result.billing_period,'05-09-2023 tot 07-08-2024');
assert.equal(result.refund_or_amount_due_eur,1363.09);
});
test('Budget cost pages parse when supplier branding appears only on another invoice page',()=>{
const gas=page(`Verbruik Gas
Startdatum 05-09-2023 Einddatum 07-08-2024 Verbruik in m³
Meterstanden 67.896 (K) 68.304 (K) 408
Totaal verbruik * 407,47
Leveringskosten
Hoeveelheid (Gemiddeld) tarief incl. btw Bedrag
Gastarief 407,47 m³ € 0,20330 € 82,84
Energiebelasting 407,47 m³ € 0,66215 € 269,81
Netbeheer (transport) 337 dagen € 0,47427 € 159,83
Vaste leveringskosten sep 2023 t/m aug 2024 € 5,75 € 69,00
Totaal gas € 581,48`);
assert.ok(gas);
assert.equal(gas.page_type,'gas_costs');
assert.equal(gas.pdf_cost_subtotal_eur,581.48);
assert.equal(gas.cost_rows.reduce((sum,row)=>sum+Math.round(row.amount*100),0),58148);
});
test('PDF layout variants are merged before parsing complete Budget gas evidence',()=>{
const fragmented=[
'Budget Energie',
'Verbruik Gas',
'Startdatum 05-09-2023 Einddatum 07-08-2024 Verbruik in m³',
'Meterstanden 67.896 (K) 68.304 (K) 408',
'Totaal verbruik * 407,47',
'Leveringskosten',
'Hoeveelheid (Gemiddeld) tarief incl. btw Bedrag',
'Gastarief 407,47 m³ € 0,20330 € 82,84',
'Energiebelasting 407,47 m³ € 0,66215 € 269,81',
'Netbeheer (transport) 337 dagen € 0,47427 € 159,83',
'Vaste leveringskosten sep 2023 t/m aug 2024 € 5,75 € 69,00',
'Totaal gas € 581,48'
];
const split=fragmented.slice(0,5).join('\n')+'\n---PDF-LAYOUT---\n'+fragmented.slice(5).join('\n');
const parsed=readBudgetPage(split);
assert.ok(parsed);
assert.equal(parsed.page_type,'gas_costs');
assert.equal(parsed.gas_m3,407.47);
assert.equal(parsed.gas_total_eur,581.48);
assert.equal(parsed.cost_rows.reduce((sum,row)=>sum+Math.round(row.amount*100),0),58148);
});
test('split Startdatum and Einddatum lines survive PDF evidence filtering',()=>{
const gas=page(`Verbruik Gas
Startdatum 05-09-2023
Einddatum 07-08-2024
Verbruik in m³
Meterstanden 67.896 (K) 68.304 (K) 408
Totaal verbruik * 407,47
Leveringskosten
Hoeveelheid (Gemiddeld) tarief incl. btw Bedrag
Gastarief 407,47 m³ € 0,20330 € 82,84
Energiebelasting 407,47 m³ € 0,66215 € 269,81
Netbeheer (transport) 337 dagen € 0,47427 € 159,83
Vaste leveringskosten sep 2023 t/m aug 2024 € 5,75 € 69,00
Totaal gas € 581,48`);
assert.ok(gas);
assert.equal(gas.page_type,'gas_costs');
assert.equal(gas.period,'05-09-2023 tot 07-08-2024');
assert.equal(gas.gas_m3,407.47);
});
test('supplier footer evidence excludes remaining footer text',()=>{
assert.equal(filter(['Budget Energie Reguliersdwarsstraat 58A IBAN example','www.budgetthuis.nl/energie 1017 BM Amsterdam']), 'Budget Energie\nBudget Energie');
});

test('OCR evidence filter preserves common invoice data despite OCR line variations',()=>{
const kept=ocrFilter([
'BUD6ET ENERGIE',
'Verbruik Gas',
'Startdatum 05-09-2023',
'Einddatum 07-08-2024',
'Meterstanden 67.896 (K) 68.304 (K) 408',
'Totaal verbruik 407,47 m3',
'Gastarief 407,47 m3 EUR 0,20330 EUR 82,84',
'Energiebelasting 407,47 m3 € 0,66215 € 269,81',
'Netbeheer (transport) 337 dagen € 0,47427 € 159,83',
'Vaste leveringskosten € 69,00',
'Pagina 4 van 6'
]);
assert.match(kept,/Startdatum 05-09-2023/);
assert.match(kept,/Einddatum 07-08-2024/);
assert.match(kept,/407,47 m3/);
assert.match(kept,/82,84/);
assert.match(kept,/269,81/);
assert.match(kept,/159,83/);
assert.doesNotMatch(kept,/Pagina 4 van 6/);
});

test('AI invoice instructions support visible supplier recognition without guessing',()=>{
const source=readFileSync(new URL('../src/index.js',import.meta.url),'utf8');
for(const supplier of ['Eneco','Essent','Vattenfall','Greenchoice','Vandebron','Pure Energie','Oxxio','Energiedirect','ENGIE','DELTA Energie','UnitedConsumers','Mega','Frank Energie']){
assert.ok(source.includes(supplier),supplier+' ontbreekt in leveranciersherkenning');
}
assert.match(source,/Herken de leveranciersnaam uitsluitend wanneer die zichtbaar op de factuur staat/);
});

test('cost reconciliation recognizes common network and feed-in cost labels without treating reimbursements as costs',()=>{
const period='01-01-2026 tot 31-12-2026';
const electricityRows=[
{commodity:'electricity',kind:'supply',label:'Leveringskosten stroom',period,amount:50},
{commodity:'electricity',kind:'feed_in',label:'Kosten teruglevering',period,amount:5},
{commodity:'electricity',kind:'network',label:'Netwerkkosten elektriciteit',period,amount:20},
{commodity:'electricity',kind:'tax',label:'Overheidsheffing energiebelasting',period,amount:25},
{commodity:'electricity',kind:'feed_in',label:'Terugleververgoeding',period,amount:-10}
];
const gasRows=[
{commodity:'gas',kind:'supply',label:'Leveringstarief gas',period,amount:40},
{commodity:'gas',kind:'network',label:'Transporttarief gas',period,amount:20},
{commodity:'gas',kind:'tax',label:'Energiebelasting gas',period,amount:30},
{commodity:'gas',kind:'fixed',label:'Vast bedrag levering gas',period,amount:10}
];
const pages=[
{page_type:'electricity_costs',cost_rows:electricityRows},
{page_type:'gas_costs',cost_rows:gasRows}
];
const result=reconcileCostRows({electricity_total_eur:90,gas_total_eur:100,observations:[]},pages);
assert.equal(result.feed_in_costs_eur,5);
assert.equal(result.feed_in_credit_eur,-10);
assert.equal(result.network_costs_eur,20);
assert.equal(result.electricity_tax_eur,25);
assert.equal(result.gas_network_costs_eur,20);
assert.equal(result.gas_tax_eur,30);
assert.equal(result.fixed_gas_costs_eur,10);
assert.equal(result.cost_diagnostics.electricity.invalid,false);
assert.equal(result.cost_diagnostics.gas.invalid,false);
});
