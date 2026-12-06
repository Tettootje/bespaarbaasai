import test from 'node:test';
import assert from 'node:assert/strict';
import {mergeSourceFields,reconcileCostRows} from '../src/index.js';
import {readPeriodCostTable,sumCoveredElectricityMeters} from '../src/period-cost-table.js';

// Sanitized text transcribed from the uploaded 2024-2025 Vandebron invoice.
// Personal identifiers and address details are intentionally omitted.
const electricity1=[
 'Periode 1 7-8-2024 tot 1-1-2025',
 'Telwerk Beginstand Eindstand Verbruik',
 'Normaal 33.119 34.555 1.436 kWh',
 'Dal 17.933 17.933 0 kWh',
 'Normaal (teruglevering) 13.830 14.751 -921 kWh',
 'Dal (teruglevering) 1.971 1.971 -0 kWh',
 'Specificatie',
 'Omschrijving Aantal Prijs excl. BTW Prijs incl. BTW Bedrag excl. BTW Bedrag incl. BTW',
 'Levering elektriciteit',
 'Enkel 515 kWh € 0,0955 € 0,1155 € 49,16 € 59,48',
 'Vaste leveringskosten 147 dagen € 0,1965 € 0,2377 € 28,88 € 34,94',
 'Vaste terugleveringskosten (3.000 - 4.000) 147 dagen € 0,7858 € 0,9508 € 115,51 € 139,77',
 '+ Totaal levering € 193,55 € 234,19',
 'Teruglevering elektriciteit',
 'Enkel (standaard tarief) 0 kWh € -0,1300 € -0,1573 € 0,00 € 0,00',
 '+ Totaal teruglevering € 0,00 € 0,00',
 'Energiebelasting (0 - 2.900) 515 kWh € 0,1088 € 0,1316 € 56,03 € 67,80',
 'Opslag Duurzame Energie en',
 'Klimaattransitie (0 - 2.900) 515 kWh € 0,0000 € 0,0000 € 0,00 € 0,00',
 'Vermindering energiebelasting 147 dagen € -1,4257 € -1,7251 € -209,58 € -253,59',
 '+ Totaal overheidsheffingen € -153,55 € -185,79',
 '+ Netbeheerkosten 147 dagen € 0,9053 € 1,0954 € 133,08 € 161,03',
 '= Totaal elektriciteit € 173,08 € 209,43'
].join('\n');

const electricity2=[
 'Periode 2 1-1-2025 tot 7-8-2025',
 'Telwerk Beginstand Eindstand Verbruik',
 'Normaal 34.555 36.974 2.419 kWh',
 'Dal 17.933 17.933 0 kWh',
 'Normaal (teruglevering) 14.751 16.937 -2.186 kWh',
 'Dal (teruglevering) 1.971 1.971 -0 kWh',
 'Specificatie',
 'Omschrijving Aantal Prijs excl. BTW Prijs incl. BTW Bedrag excl. BTW Bedrag incl. BTW',
 'Levering elektriciteit',
 'Enkel 233 kWh € 0,0955 € 0,1155 € 22,24 € 26,91',
 'Vaste leveringskosten 218 dagen € 0,1970 € 0,2384 € 42,94 € 51,96',
 'Vaste terugleveringskosten (3.000 - 4.000) 218 dagen € 0,7880 € 0,9534 € 171,77 € 207,84',
 '+ Totaal levering € 236,95 € 286,71',
 'Teruglevering elektriciteit',
 'Enkel (standaard tarief) 0 kWh € -0,1300 € -0,1573 € 0,00 € 0,00',
 '+ Totaal teruglevering € 0,00 € 0,00',
 'Energiebelasting (0 - 2.900) 233 kWh € 0,1015 € 0,1229 € 23,66 € 28,63',
 'Opslag Duurzame Energie en',
 'Klimaattransitie (0 - 2.900) 233 kWh € 0,0000 € 0,0000 € 0,00 € 0,00',
 'Vermindering energiebelasting 218 dagen € -1,4382 € -1,7402 € -313,53 € -379,37',
 '+ Totaal overheidsheffingen € -289,87 € -350,74',
 '+ Netbeheerkosten 218 dagen € 1,0319 € 1,2486 € 224,95 € 272,19',
 '= Totaal elektriciteit € 172,03 € 208,16'
].join('\n');

const gas1=[
 'Periode 1 7-8-2024 tot 1-1-2025',
 'Gas 68.304 68.429 125 m³ 1,021099895',
 'Omschrijving Aantal Prijs excl. BTW Prijs incl. BTW Bedrag excl. BTW Bedrag incl. BTW',
 'Levering gas',
 'Enkel 125 m³ € 0,3354 € 0,4059 € 41,93 € 50,74',
 'Vaste leveringskosten 147 dagen € 0,1965 € 0,2377 € 28,88 € 34,94',
 'CO₂ investeringsbijdrage 125 m³ € 0,0047 € 0,0057 € 0,59 € 0,71',
 'Regiotoeslag 125 m³ € 0,0278 € 0,0337 € 3,48 € 4,21',
 '+ Totaal levering € 74,88 € 90,60',
 'Energiebelasting (0 - 1.000) 125 m³ € 0,5830 € 0,7054 € 72,88 € 88,18',
 'Opslag Duurzame Energie en',
 'Klimaattransitie (0 - 1.000) 125 m³ € 0,0000 € 0,0000 € 0,00 € 0,00',
 '+ Totaal overheidsheffingen € 72,88 € 88,18',
 '+ Netbeheerkosten 147 dagen € 0,3958 € 0,4789 € 58,18 € 70,40',
 '= Totaal gas € 205,94 € 249,18'
].join('\n');

const gas2=[
 'Periode 2 1-1-2025 tot 7-8-2025',
 'Gas 68.429 68.698 269 m³ 1,02413631',
 'Omschrijving Aantal Prijs excl. BTW Prijs incl. BTW Bedrag excl. BTW Bedrag incl. BTW',
 'Levering gas',
 'Enkel 269 m³ € 0,3354 € 0,4059 € 90,23 € 109,18',
 'Vaste leveringskosten 218 dagen € 0,1970 € 0,2384 € 42,94 € 51,96',
 'CO₂ investeringsbijdrage 269 m³ € 0,0047 € 0,0057 € 1,27 € 1,54',
 'Regiotoeslag 269 m³ € 0,0278 € 0,0337 € 7,48 € 9,05',
 '+ Totaal levering € 141,92 € 171,73',
 'Energiebelasting (0 - 1.000) 269 m³ € 0,5782 € 0,6996 € 155,53 € 188,19',
 'Opslag Duurzame Energie en',
 'Klimaattransitie (0 - 1.000) 269 m³ € 0,0000 € 0,0000 € 0,00 € 0,00',
 '+ Totaal overheidsheffingen € 155,53 € 188,19',
 '+ Netbeheerkosten 218 dagen € 0,4006 € 0,4847 € 87,33 € 105,67',
 '= Totaal gas € 384,78 € 465,59'
].join('\n');

test('uploaded Vandebron electricity periods preserve cost rows and gross meter registers',()=>{
 const a=readPeriodCostTable(electricity1);
 const b=readPeriodCostTable(electricity2);
 assert.ok(a&&b);
 assert.equal(a.pdf_cost_subtotal_eur,209.43);
 assert.equal(b.pdf_cost_subtotal_eur,208.16);
 assert.deepEqual(a.period_meter,{period:'07-08-2024 tot 01-01-2025',import_kwh:1436,feed_kwh:921});
 assert.deepEqual(b.period_meter,{period:'01-01-2025 tot 07-08-2025',import_kwh:2419,feed_kwh:2186});
});

test('uploaded Vandebron gas periods reconcile supply surcharges, tax and network costs',()=>{
 const a=readPeriodCostTable(gas1);
 const b=readPeriodCostTable(gas2);
 assert.ok(a&&b);
 assert.equal(a.pdf_cost_subtotal_eur,249.18);
 assert.equal(b.pdf_cost_subtotal_eur,465.59);
 assert.equal(a.cost_rows.reduce((n,r)=>n+Math.round(r.amount*100),0),24918);
 assert.equal(b.cost_rows.reduce((n,r)=>n+Math.round(r.amount*100),0),46559);
});

test('complete uploaded Vandebron invoice reconciles across all four cost periods',()=>{
 const e1=readPeriodCostTable(electricity1),e2=readPeriodCostTable(electricity2);
 const g1=readPeriodCostTable(gas1),g2=readPeriodCostTable(gas2);
 assert.ok(e1&&e2&&g1&&g2);
 const summary={
  page_type:'summary',supplier:'Vandebron',
  billing_period:'07-08-2024 tot 07-08-2025',
  electricity_import_kwh:3855,electricity_feed_in_kwh:3107,electricity_net_kwh:748,
  gas_m3:394,electricity_total_eur:417.59,gas_total_eur:714.77,total_energy_costs_eur:1132.36,
  advances_paid_eur:2040,refund_or_amount_due_eur:907.64,settlement_direction:'refund'
 };
 const pages=[summary,e1,e2,g1,g2];
 const result=reconcileCostRows(mergeSourceFields(pages),pages);
 assert.equal(result.electricity_import_kwh,3855);
 assert.equal(result.electricity_feed_in_kwh,3107);
 assert.equal(result.electricity_net_kwh,748);
 assert.deepEqual(sumCoveredElectricityMeters([e1,e2],result.billing_period),{
  electricity_import_kwh:3855,electricity_feed_in_kwh:3107,electricity_net_kwh:748
 });
 assert.equal(result.electricity_supply_costs_eur,86.39);
 assert.equal(result.feed_in_costs_eur,347.61);
 assert.equal(result.network_costs_eur,433.22);
 assert.equal(result.electricity_tax_eur,96.43);
 assert.equal(result.tax_reduction_eur,-632.96);
 assert.equal(result.fixed_electricity_costs_eur,86.90);
 assert.equal(result.gas_supply_costs_eur,175.43);
 assert.equal(result.gas_network_costs_eur,176.07);
 assert.equal(result.gas_tax_eur,276.37);
 assert.equal(result.fixed_gas_costs_eur,86.90);
 assert.equal(result.total_energy_costs_eur,1132.36);
 assert.equal(result.cost_diagnostics.electricity.used_pdf_verified_pages,true);
 assert.equal(result.cost_diagnostics.gas.used_pdf_verified_pages,true);
});
