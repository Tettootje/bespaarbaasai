import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import worker,{readBudgetPage,readBudgetMeterData,extractVerifiedCostRows,mergeSourceFields,reconcileCostRows} from '../src/index.js';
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


const currentElectricityCost1=[
 'Specificatie Elektriciteit',
 'Kosten (1/2) 07-08-2025 tot 07-08-2026',
 '(Gemiddeld)','tarief incl.','btw',
 'Type contract Hoeveelheid Bedrag',
 'Elektriciteit normaal/enkel tarief 765 kWh € 0,07924 € 60,62',
 'Terugleverkosten 365 dagen € 0,95 € 348,04',
 'Distributiesysteembeheer (transport) 365 dagen € 1,28512 € 469,07',
 'Energiebelasting 765 kWh € 0,11620 € 88,89',
 'Vermindering energiebelasting 365 dagen € -1,73005 € -631,47',
 'Vaste leveringskosten aug 2025 t/m jul 2026 € 8,99 € 107,88',
 'Subtotaal elektriciteit (1/2) € 443,03'
].join('\n');
const currentElectricityCost2=[
 'Specificatie Elektriciteit',
 'Kosten (2/2) 07-08-2026 tot 08-08-2026',
 '(Gemiddeld)','tarief incl.','btw',
 'Type contract Hoeveelheid Bedrag',
 'Terugleverkosten Budget Energie Variabel 1 dagen € 0,70 € 0,70',
 'Distributiesysteembeheer (transport) Budget Energie Variabel 1 dagen € 1,31000 € 1,31',
 'Energiebelasting Budget Energie Variabel 0 kWh € 0,00000 € 0,00',
 'Vermindering energiebelasting Budget Energie Variabel 1 dagen € -1,72000 € -1,72',
 'Vaste leveringskosten Budget Energie Variabel aug 2026 € 7,99 € 7,99',
 'Subtotaal elektriciteit (2/2) € 8,28'
].join('\n');
const currentGasCost1=[
 'Specificatie Gas',
 'Kosten (1/2) 07-08-2025 tot 07-08-2026',
 '(Gemiddeld)','tarief incl.','btw',
 'Type contract Hoeveelheid Bedrag',
 'Gastarief 434,28 m³ € 0,45924 € 199,44',
 'Distributiesysteembeheer (transport) 365 dagen € 0,50685 € 185,00',
 'Energiebelasting 434,28 m³ € 0,71656 € 311,19',
 'Vaste leveringskosten aug 2025 t/m jul 2026 € 8,99 € 107,88',
 'Subtotaal gas (1/2) € 803,51'
].join('\n');
const currentGasCost2=[
 'Specificatie Gas',
 'Kosten (2/2) 07-08-2026 tot 08-08-2026',
 '(Gemiddeld)','tarief incl.','btw',
 'Type contract Hoeveelheid Bedrag',
 'Gastarief Budget Energie Variabel 1,03 m³ € 0,69004 € 0,71',
 'Distributiesysteembeheer (transport) Budget Energie Variabel 1 dagen € 0,52000 € 0,52',
 'Energiebelasting Budget Energie Variabel 1,03 m³ € 0,72892 € 0,75',
 'Vaste leveringskosten Budget Energie Variabel aug 2026 € 7,99 € 7,99',
 'Subtotaal gas (2/2) € 9,97'
].join('\n');

test('actual Budget Thuis electricity and gas cost pages reconcile across the final one-day meter period',()=>{
 const e1=extractVerifiedCostRows(currentElectricityCost1);
 const e2=extractVerifiedCostRows(currentElectricityCost2);
 const g1=extractVerifiedCostRows(currentGasCost1);
 const g2=extractVerifiedCostRows(currentGasCost2);
 assert.ok(e1&&e2&&g1&&g2);
 assert.equal(e1.pdf_cost_subtotal_eur,443.03);
 assert.equal(e2.pdf_cost_subtotal_eur,8.28);
 assert.equal(g1.pdf_cost_subtotal_eur,803.51);
 assert.equal(g2.pdf_cost_subtotal_eur,9.97);
 const summary={
  page_type:'summary',supplier:'Budget Energie',
  electricity_total_eur:451.31,gas_total_eur:813.48,total_energy_costs_eur:1264.79,
  advances_paid_eur:2210,discount_eur:200,refund_or_amount_due_eur:1145.21,settlement_direction:'refund'
 };
 const pages=[summary,e1,e2,g1,g2];
 const result=reconcileCostRows(mergeSourceFields(pages),pages);
 assert.equal(result.electricity_supply_costs_eur,60.62);
 assert.equal(result.feed_in_costs_eur,348.74);
 assert.equal(result.network_costs_eur,470.38);
 assert.equal(result.electricity_tax_eur,88.89);
 assert.equal(result.tax_reduction_eur,-633.19);
 assert.equal(result.fixed_electricity_costs_eur,115.87);
 assert.equal(result.gas_supply_costs_eur,200.15);
 assert.equal(result.gas_network_costs_eur,185.52);
 assert.equal(result.gas_tax_eur,311.94);
 assert.equal(result.fixed_gas_costs_eur,115.87);
 assert.equal(result.cost_diagnostics.electricity.used_pdf_verified_pages,true);
 assert.equal(result.cost_diagnostics.gas.used_pdf_verified_pages,true);
});

test('Budget Thuis browser PDF filtering retains current meter-replacement cost rows',()=>{
 const lines=[...currentElectricityCost1.split('\n'),...currentElectricityCost2.split('\n'),...currentGasCost1.split('\n'),...currentGasCost2.split('\n')];
 const kept=filter(lines);
 for(const line of [
  'Elektriciteit normaal/enkel tarief 765 kWh € 0,07924 € 60,62',
  'Distributiesysteembeheer (transport) 365 dagen € 1,28512 € 469,07',
  'Terugleverkosten Budget Energie Variabel 1 dagen € 0,70 € 0,70',
  'Gastarief Budget Energie Variabel 1,03 m³ € 0,69004 € 0,71',
  'Subtotaal gas (2/2) € 9,97'
 ])assert.ok(kept.includes(line),line);
 for(const text of [currentElectricityCost1,currentElectricityCost2,currentGasCost1,currentGasCost2]){
  const parsed=extractVerifiedCostRows(filter(text.split('\n')));
  assert.ok(parsed,'filtered actual Budget cost page must remain machine-readable');
 }
});


test('actual Budget Thuis EINDNOTA summary is parsed and its refund reconciles',()=>{
 const summary=page([
  'EINDNOTA',
  'Totale kosten elektriciteit € 451,31',
  'Totale kosten gas € 813,48',
  'In mindering gebrachte termijnbedragen € -2.210,00',
  'Budget korting € -200,00',
  'Totaal door u te ontvangen € 1.145,21',
  'Budget Thuis B.V.',
  'www.budgetthuis.nl'
 ].join('\n'));
 assert.ok(summary);
 assert.equal(summary.supplier,'Budget Thuis');
 assert.equal(summary.electricity_total_eur,451.31);
 assert.equal(summary.gas_total_eur,813.48);
 assert.equal(summary.advances_paid_eur,2210);
 assert.equal(summary.discount_eur,200);
 assert.equal(summary.refund_or_amount_due_eur,1145.21);
 assert.equal(summary.settlement_direction,'refund');
 assert.equal(summary.pdf_settlement_verified,true);
 const merged=mergeSourceFields([summary]);
 assert.equal(merged.total_energy_costs_eur,1264.79);
 assert.equal(merged.refund_or_amount_due_eur,1145.21);
});

test('Budget Thuis summary rejects a refund that does not match the visible totals',()=>{
 const summary=page([
  'EINDNOTA',
  'Totale kosten elektriciteit € 451,31',
  'Totale kosten gas € 813,48',
  'In mindering gebrachte termijnbedragen € -2.210,00',
  'Budget korting € -200,00',
  'Totaal door u te ontvangen € 1.145,22',
  'Budget Thuis B.V.',
  'www.budgetthuis.nl'
 ].join('\n'));
 assert.equal(summary,null);
});


test('Worker reads the actual Budget Thuis EINDNOTA summary without invoking AI',async()=>{
 const text=[
  'EINDNOTA',
  'Totale kosten elektriciteit € 451,31',
  'Totale kosten gas € 813,48',
  'In mindering gebrachte termijnbedragen € -2.210,00',
  'Budget korting € -200,00',
  'Totaal door u te ontvangen € 1.145,21',
  'Budget Thuis B.V.','www.budgetthuis.nl'
 ].join('\n');
 const response=await worker.fetch(new Request('https://example.test/api/analyze-energy',{
  method:'POST',headers:{'content-type':'application/json'},
  body:JSON.stringify({mode:'page',pages:['data:image/png;base64,AAAA'],pageTexts:[filter(text.split('\n'))]})
 }),{
  RATE_LIMITER:{limit:async()=>({success:true})},
  AI:{run:async()=>{throw Error('Verified Budget Thuis summary should not invoke AI');}}
 });
 assert.equal(response.status,200);
 const page=JSON.parse((await response.json()).pageResult);
 assert.equal(page.supplier,'Budget Thuis');
 assert.equal(page.electricity_total_eur,451.31);
 assert.equal(page.gas_total_eur,813.48);
 assert.equal(page.total_energy_costs_eur,undefined);
 assert.equal(page.advances_paid_eur,2210);
 assert.equal(page.discount_eur,200);
 assert.equal(page.refund_or_amount_due_eur,1145.21);
 assert.equal(page.settlement_direction,'refund');
 assert.equal(page.pdf_settlement_verified,true);
});


test('full uploaded Budget Thuis invoice reconciles summary, meter replacements and all cost pages',()=>{
 const summary=page([
  'EINDNOTA',
  'Totale kosten elektriciteit € 451,31',
  'Totale kosten gas € 813,48',
  'In mindering gebrachte termijnbedragen € -2.210,00',
  'Budget korting € -200,00',
  'Totaal door u te ontvangen € 1.145,21',
  'Budget Thuis B.V.','www.budgetthuis.nl'
 ].join('\n'));
 const electricityMeters=readBudgetMeterData([
  'Specificatie Elektriciteit','Budget Thuis B.V.','www.budgetthuis.nl',
  'Startdatum 07-08-2025 Einddatum 10-04-2026 Verbruik in kWh',
  'Meterstanden normaal 36.974 (K) 39.968 (D) 2.994',
  'Meterstanden teruglevering normaal 16.937 (K) 18.349 (D) -1.412',
  'Totaal verbruik 1.582',
  'Startdatum 10-04-2026 Einddatum 08-08-2026 Verbruik in kWh',
  'Meterstanden normaal 0 (D) 285 (M) 285',
  'Meterstanden dal 0 (D) 377 (M) 377',
  'Meterstanden teruglevering normaal 0 (D) 1.083 (M) -1.083',
  'Meterstanden teruglevering dal 0 (D) 396 (M) -396',
  'Totaal verbruik -817'
 ].join('\n'));
 const gasMeters=readBudgetMeterData([
  'Specificatie Gas','Budget Thuis B.V.','www.budgetthuis.nl',
  'Startdatum 07-08-2025 Einddatum 10-04-2026 Verbruik in m³',
  'Meterstanden 68.698 (K) 69.069 (D) 371','Totaal verbruik * 370,55',
  'Startdatum 10-04-2026 Einddatum 08-08-2026 Verbruik in m³',
  'Meterstanden 0 (D) 63 (M) 63','Totaal verbruik * 64,76'
 ].join('\n'));
 const costPages=[currentElectricityCost1,currentElectricityCost2,currentGasCost1,currentGasCost2].map(extractVerifiedCostRows);
 assert.ok(summary&&electricityMeters&&gasMeters&&costPages.every(Boolean));
 const pages=[summary,electricityMeters,gasMeters,...costPages];
 const result=reconcileCostRows(mergeSourceFields(pages),pages);
 assert.equal(result.supplier,'Budget Thuis');
 assert.equal(result.billing_period,'07-08-2025 tot 08-08-2026');
 assert.equal(result.electricity_import_kwh,3656);
 assert.equal(result.electricity_feed_in_kwh,2891);
 assert.equal(result.electricity_net_kwh,765);
 assert.equal(result.gas_m3,435.31);
 assert.equal(result.electricity_total_eur,451.31);
 assert.equal(result.gas_total_eur,813.48);
 assert.equal(result.total_energy_costs_eur,1264.79);
 assert.equal(result.advances_paid_eur,2210);
 assert.equal(result.discount_eur,200);
 assert.equal(result.refund_or_amount_due_eur,1145.21);
 assert.equal(result.settlement_direction,'refund');
 assert.equal(result.pdf_settlement_verified,true);
 assert.equal(result.electricity_supply_costs_eur,60.62);
 assert.equal(result.feed_in_costs_eur,348.74);
 assert.equal(result.network_costs_eur,470.38);
 assert.equal(result.electricity_tax_eur,88.89);
 assert.equal(result.tax_reduction_eur,-633.19);
 assert.equal(result.fixed_electricity_costs_eur,115.87);
 assert.equal(result.gas_supply_costs_eur,200.15);
 assert.equal(result.gas_network_costs_eur,185.52);
 assert.equal(result.gas_tax_eur,311.94);
 assert.equal(result.fixed_gas_costs_eur,115.87);
 assert.equal(result.cost_diagnostics.electricity.used_pdf_verified_pages,true);
 assert.equal(result.cost_diagnostics.gas.used_pdf_verified_pages,true);
 assert.equal(result.cost_diagnostics.electricity.invalid,false);
 assert.equal(result.cost_diagnostics.gas.invalid,false);
});
