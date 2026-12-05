import test from 'node:test';
import assert from 'node:assert/strict';
import worker,{mergeSourceFields,reconcileCostRows,readAdvanceEvidence} from '../src/index.js';
import {readPeriodCostTable,readPeriodMeterData,sumCoveredElectricityMeters} from '../src/period-cost-table.js';
import {readPeriodOverview} from '../src/period-overview.js';
import {readFileSync} from 'node:fs';

// Fictional numbers and dates. Only the column layout resembles a real invoice.
const header='Omschrijving Aantal Prijs excl. BTW Prijs incl. BTW Bedrag excl. BTW Bedrag incl. BTW';
function electricity(period, meters=['Normaal 1.000 1.500 500 kWh','Dal 0 0 0 kWh','Normaal (teruglevering) 100 200 -100 kWh','Dal (teruglevering) 0 0 -0 kWh']){
 return ['Periode 1 '+period,'Meterstanden','Telwerk Beginstand Eindstand Verbruik',...meters,'Specificatie',header,'Levering elektriciteit','Enkel 400 kWh € 0,1000 € 0,1210 € 40,00 € 48,40','Vaste leveringskosten 100 dagen € 0,1000 € 0,1210 € 10,00 € 12,10','Vaste terugleveringskosten 100 dagen € 0,2000 € 0,2420 € 20,00 € 24,20','+ Totaal levering € 70,00 € 84,70','Teruglevering elektriciteit','Enkel (standaard tarief) 0 kWh € -0,1000 € -0,1210 € 0,00 € 0,00','+ Totaal teruglevering € 0,00 € 0,00','Energiebelasting 400 kWh € 0,1000 € 0,1210 € 40,00 € 48,40','Opslag Duurzame Energie en','Klimaattransitie 400 kWh € 0,0000 € 0,0000 € 0,00 € 0,00','Vermindering energiebelasting 100 dagen € -0,5000 € -0,6050 € -50,00 € -60,50','+ Totaal overheidsheffingen € -10,00 € -12,10','+ Netbeheerkosten 100 dagen € 0,3000 € 0,3630 € 30,00 € 36,30','= Totaal elektriciteit € 90,00 € 108,90','Waarvan BTW 21% € 90,00 € 18,90'].join('\n');
}
const gas=['Periode 1 1-1-2024 tot 1-1-2025',header,'Levering gas','Enkel 100 m³ € 0,4000 € 0,4840 € 40,00 € 48,40','Vaste leveringskosten 100 dagen € 0,1000 € 0,1210 € 10,00 € 12,10','CO₂ investeringsbijdrage 100 m³ € 0,0100 € 0,0121 € 1,00 € 1,21','Regiotoeslag 100 m³ € 0,0200 € 0,0242 € 2,00 € 2,42','+ Totaal levering € 53,00 € 64,13','Energiebelasting 100 m³ € 0,5000 € 0,6050 € 50,00 € 60,50','+ Totaal overheidsheffingen € 50,00 € 60,50','+ Netbeheerkosten 100 dagen € 0,1000 € 0,1210 € 10,00 € 12,10','= Totaal gas € 113,00 € 136,73'].join('\n');

test('explicit inclusive cost columns exclude subtotal duplicates and recover gross meter readings',()=>{
 const p=readPeriodCostTable(electricity('1-1-2024 tot 1-7-2024'));
 assert.equal(p.pdf_cost_subtotal_eur,108.90);
 assert.equal(p.period_meter.import_kwh,500);
 assert.equal(p.period_meter.feed_kwh,100);
 assert.equal(p.tariff_rows[0].supply,.121);
 assert.equal(p.cost_rows.find(r=>r.kind==='feed_in').amount,24.20);
 assert.equal(p.cost_rows.find(r=>r.kind==='feed_in_credit').amount,0);
 assert.equal(p.cost_rows.find(r=>r.kind==='reduction').amount,-60.50);
});
test('gas supply includes separate surcharges without inventing a combined unit price',()=>{
 const p=readPeriodCostTable(gas);
 assert.equal(p.pdf_cost_subtotal_eur,136.73);
 assert.equal(p.cost_rows.filter(r=>r.kind==='supply').length,3);
 assert.equal(p.tariff_rows.length,2);
 const a={gas_total_eur:136.73,observations:[]};
 reconcileCostRows(a,[p]);
 assert.equal(a.gas_supply_costs_eur,52.03);
 assert.equal(a.gas_network_costs_eur,12.10);
});
test('unknown columns or mismatched subtotal do not qualify for fast path',()=>{
 assert.equal(readPeriodCostTable(gas.replace('€ 136,73','€ 136,76')),null);
 assert.equal(readPeriodCostTable(gas.replace('Bedrag incl. BTW','Bedrag excl. BTW')),null);
 assert.equal(readPeriodCostTable(gas.replace('Netbeheerkosten','Onbekende toeslag')),null);
});
test('meter data requires complete non-overlapping coverage and deduplicates identical pages',()=>{
 const p=readPeriodCostTable(electricity('1-1-2024 tot 1-7-2024'));
 const q=readPeriodCostTable(electricity('1-7-2024 tot 1-1-2025'));
 const full='01-01-2024 tot 01-01-2025';
 assert.deepEqual(sumCoveredElectricityMeters([p,p,q],full),{electricity_import_kwh:1000,electricity_feed_in_kwh:200,electricity_net_kwh:800});
 assert.equal(sumCoveredElectricityMeters([p],full),null);
 assert.equal(sumCoveredElectricityMeters([p,q,{...q,period_meter:{...q.period_meter,feed_kwh:101}}],full),null);
 const overview={page_type:'summary',period_overview_verified:true,billing_period:full,electricity_total_eur:217.80,gas_total_eur:136.73,total_energy_costs_eur:354.53};
 const merged=mergeSourceFields([overview,{page_type:'summary',electricity_import_kwh:800,electricity_net_kwh:800},p,q]);
 assert.equal(merged.electricity_import_kwh,1000);
 assert.equal(merged.electricity_feed_in_kwh,200);
 reconcileCostRows(merged,[p,q]);
 assert.equal(merged.feed_in_costs_eur,48.40);
});
test('verified page avoids AI invocation',async()=>{
 const r=await worker.fetch(new Request('https://example.test/api/analyze-energy',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({mode:'page',pages:['data:image/png;base64,AAAA'],pageTexts:[gas]})}),{RATE_LIMITER:{limit:async()=>({success:true})},AI:{run:async()=>{throw Error('unexpected AI call')}}});
 assert.equal(r.status,200);
 assert.equal(JSON.parse((await r.json()).pageResult).pdf_cost_subtotal_eur,136.73);
});
test('digital text filtering preserves the evidence needed by the table parser',()=>{
 const html=readFileSync(new URL('../public/index.html',import.meta.url),'utf8');
 const filter=Function(html.slice(html.indexOf('function filterPdfEvidence('),html.indexOf('async function pdfToDataUrls('))+';return filterPdfEvidence;')();
 const p=readPeriodCostTable(filter(electricity('1-1-2024 tot 1-7-2024').split('\n')));
 assert.equal(p?.pdf_cost_subtotal_eur,108.90);
 assert.equal(p?.period_meter?.import_kwh,500);
});

test('meter readings remain usable when the itemized cost table is not verifiable',()=>{
 const text=electricity('1-1-2024 tot 1-7-2024').replace('Netbeheerkosten','Onbekende toeslag');
 assert.equal(readPeriodCostTable(text),null);
 const meter=readPeriodMeterData(text);
 assert.equal(meter.period,'01-01-2024 tot 01-07-2024');
 assert.deepEqual(meter.period_meter,{period:'01-01-2024 tot 01-07-2024',import_kwh:500,feed_kwh:100});
 const next=readPeriodMeterData(electricity('1-7-2024 tot 1-1-2025'));
 assert.deepEqual(sumCoveredElectricityMeters([meter,next],'01-01-2024 tot 01-01-2025'),{electricity_import_kwh:1000,electricity_feed_in_kwh:200,electricity_net_kwh:800});
});
test('AI page results retain independently verified meter data when cost fast path declines',async()=>{
 const text=electricity('1-1-2024 tot 1-7-2024').replace('Netbeheerkosten','Onbekende toeslag');
 const result=await worker.fetch(new Request('https://example.test/api/analyze-energy',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({mode:'page',pages:['data:image/png;base64,AAAA'],pageTexts:[text]})}),{RATE_LIMITER:{limit:async()=>({success:true})},AI:{run:async()=>({response:JSON.stringify({page_type:'electricity_costs',cost_rows:[],tariff_rows:[],observations:[],missing_data:[]})})}});
 assert.equal(result.status,200);
 const page=JSON.parse((await result.json()).pageResult);
 assert.equal(page.period_meter_verified,true);
 assert.equal(page.period_meter.import_kwh,500);
});

test('gas unit tariff remains available when separate regulatory surcharges are present',()=>{
 const p=readPeriodCostTable(gas);
 const merged=mergeSourceFields([{page_type:'summary',gas_total_eur:136.73},p]);
 assert.equal(merged.gas_rate_eur_m3,0.484);
 assert.equal(merged.gas_rate_eur_m3_status,'single');
});

test('Vandebron-style electricity table preserves the all-in subtotal and separate meter registers',()=>{
 const text=[
 'Periode 1 7-8-2024 tot 1-1-2025','Meterstanden','Telwerk Beginstand Eindstand Verbruik',
 'Normaal 33.119 34.555 1.436 kWh','Dal 17.933 17.933 0 kWh',
 'Normaal (teruglevering) 13.830 14.751 -921 kWh','Dal (teruglevering) 1.971 1.971 -0 kWh',
 'Specificatie',header,'Levering elektriciteit',
 'Enkel 515 kWh € 0,0955 € 0,1155 € 49,16 € 59,48',
 'Vaste leveringskosten 147 dagen € 0,1965 € 0,2377 € 28,88 € 34,94',
 'Vaste terugleveringskosten (3.000 - 4.000) 147 dagen € 0,7858 € 0,9508 € 115,51 € 139,77',
 '+ Totaal levering € 193,55 € 234,19','Teruglevering elektriciteit',
 'Enkel (standaard tarief) 0 kWh € -0,1300 € -0,1573 € 0,00 € 0,00',
 '+ Totaal teruglevering € 0,00 € 0,00',
 'Energiebelasting (0 - 2.900) 515 kWh € 0,1088 € 0,1316 € 56,03 € 67,80',
 'Opslag Duurzame Energie en','Klimaattransitie (0 - 2.900) 515 kWh € 0,0000 € 0,0000 € 0,00 € 0,00',
 'Vermindering energiebelasting 147 dagen € -1,4257 € -1,7251 € -209,58 € -253,59',
 '+ Totaal overheidsheffingen € -153,55 € -185,79',
 '+ Netbeheerkosten 147 dagen € 0,9053 € 1,0954 € 133,08 € 161,03',
 '= Totaal elektriciteit € 173,08 € 209,43'
 ].join('\n');
 const p=readPeriodCostTable(text);
 assert.equal(p.pdf_cost_subtotal_eur,209.43);
 assert.deepEqual(p.period_meter,{period:'07-08-2024 tot 01-01-2025',import_kwh:1436,feed_kwh:921});
 assert.equal(p.tariff_rows.find(x=>x.label==='Enkel leveringstarief').supply,.1155);
 assert.equal(p.cost_rows.reduce((n,x)=>n+x.amount,0),209.43);
});
test('Vandebron-style gas table does not suppress the base unit tariff because of surcharges',()=>{
 const text=[
 'Periode 1 7-8-2024 tot 1-1-2025',header,'Levering gas',
 'Enkel 125 m³ € 0,3354 € 0,4059 € 41,93 € 50,74',
 'Vaste leveringskosten 147 dagen € 0,1965 € 0,2377 € 28,88 € 34,94',
 'CO₂ investeringsbijdrage 125 m³ € 0,0047 € 0,0057 € 0,59 € 0,71',
 'Regiotoeslag 125 m³ € 0,0278 € 0,0337 € 3,48 € 4,21',
 '+ Totaal levering € 74,88 € 90,60',
 'Energiebelasting (0 - 1.000) 125 m³ € 0,5830 € 0,7054 € 72,88 € 88,18',
 'Opslag Duurzame Energie en','Klimaattransitie (0 - 1.000) 125 m³ € 0,0000 € 0,0000 € 0,00 € 0,00',
 '+ Totaal overheidsheffingen € 72,88 € 88,18',
 '+ Netbeheerkosten 147 dagen € 0,3958 € 0,4789 € 58,18 € 70,40',
 '= Totaal gas € 205,94 € 249,18'
 ].join('\n');
 const p=readPeriodCostTable(text);
 assert.equal(p.pdf_cost_subtotal_eur,249.18);
 const merged=mergeSourceFields([{page_type:'summary',gas_total_eur:249.18},p]);
 assert.equal(merged.gas_rate_eur_m3,.4059);
});


test('Vandebron OCR variants select the inclusive-VAT amount column for both gas periods',()=>{
 const first=[
  'Periode 1 7-8-2024 tot 1-1-2025','Specificatie',
  'Omschrijving Aantal Prijs exci. BTW Prijs inct. stw Bedragexi.etw Bedrag inci. stw',
  'Levering gas',
  'Enkel 125 m? € 0,3354 € 0,4059 € 41,93 € 50,74',
  'Vaste leveringskosten 147 dagen € 0,1965 € 0,2377 € 28,88 € 34,94',
  'CO, investeringsbijdrage 125 m? € 0,0047 € 0,0057 € 0,59 € 0,71',
  'Regiotoeslag 125 m? € 0,0278 € 0,0337 € 3,48 € 4,21',
  '+ Totaal levering € 74,88 € 90,60',
  'Energiebelasting (0 - 1000) 125 m3 € 0,5830 € 0,7054 € 72,88 € 88,18',
  'Opslag Duurzame Energie en 3',
  'Klimaattransitie 0-000 125 m3 € 0,0000 € 0,0000 € 0,00 € 0,00',
  '+ Totaal overheidsheffingen € 72,88 € 88,18',
  '+ Netbeheerkosten 147 dagen € 0,3958 € 0,4789 € 58,18 € 70,40',
  '= Totaal gas € 205,94 € 249,18',
  'Waarvan BTW 21% € 205,94 € 43,24'
 ].join('\n');
 const second=[
  'Periode 2 1-1-2025 tot 7-8-2025','Specificatie',
  'Omschrijving Aantal Prijs exct erw Prijs inci. rw Bedragexctetw Bedrag inci. srw',
  'L ring gas',
  'Enkel 269 m? € 0.3354 € 0,4059 € 90,23 € 109,18',
  'Vaste leveringskosten 218 dagen € 01970 € 0,2384 € 42,94 € 51,96',
  'CO, investeringsbijdrage 269 m? € 0,0047 € 0,0057 € 1,27 € 1,54',
  'Regiotoeslag 269 m? € 0,0278 € 0,0337 € 7,48 € 9,05',
  '+ Totaal levering € 141,92 € 171,73',
  'Energiebelasting 0. 1000; 269 m? € 0.5782 € 0,6996 € 155,53 € 188,19',
  'Opslag Duurzame Energie en 3',
  'Klimaattransitie 40.1000 269 m? € 0,0000 € 0,0000 € 0,00 € 0,00',
  '+ Totaal overheidsheffingen € 155,53 € 188,19',
  '+ Netbeheerkosten 218 dagen € € 87,33 € 105,67',
  '= Totaal gas € 384,78 € 465,59',
  'Waarvan BTW 21% € 384,78 € 80,81'
 ].join('\n');
 const p1=readPeriodCostTable(first),p2=readPeriodCostTable(second);
 assert.equal(p1?.pdf_cost_rows_verified,true);
 assert.equal(p1?.pdf_cost_subtotal_eur,249.18);
 assert.equal(p1?.cost_rows.length,7);
 assert.equal(p1?.cost_rows.reduce((n,r)=>n+r.amount,0),249.18);
 assert.equal(p1?.cost_rows.some(r=>r.label.includes('Waarvan BTW')),false);
 assert.equal(p2?.pdf_cost_rows_verified,true);
 assert.equal(p2?.pdf_cost_subtotal_eur,465.59);
 assert.equal(p2?.cost_rows.length,7);
 assert.equal(Math.round(p2?.cost_rows.reduce((n,r)=>n+r.amount,0)*100)/100,465.59);
 assert.equal(p2?.cost_rows.some(r=>r.label.includes('Waarvan BTW')),false);
 const analysis={gas_total_eur:714.77,observations:[]};
 reconcileCostRows(analysis,[p1,p2]);
 assert.equal(analysis.gas_supply_costs_eur,175.43);
 assert.equal(analysis.fixed_gas_costs_eur,86.90);
 assert.equal(analysis.gas_tax_eur,276.37);
 assert.equal(analysis.gas_network_costs_eur,176.07);
 assert.equal(analysis.cost_diagnostics.gas.difference_eur,0);
 assert.equal(analysis.observations.some(x=>x.includes('detailkosten voor gas')),false);
});


test('single-rate meter requires both explicit registers and matching arithmetic',()=>{
 const period='1-1-2024 tot 1-7-2024';
 const rows=['Enkel 1.000 1.500 500 kWh','Enkel (teruglevering) 100 200 -100 kWh'];
 assert.deepEqual(readPeriodMeterData(electricity(period,rows)).period_meter,{period:'01-01-2024 tot 01-07-2024',import_kwh:500,feed_kwh:100});
 assert.equal(readPeriodMeterData(electricity(period,rows.slice(0,1))),null);
 assert.equal(readPeriodMeterData(electricity(period,[rows[0],rows[1].replace('-100','-99')])),null);
 assert.equal(readPeriodMeterData(electricity(period,[...rows,'Dal 0 0 0 kWh'])),null);
 assert.equal(readPeriodMeterData(electricity(period,[rows[0],'Enkel (teruglevering) 0 0 0 kWh'])).period_meter.feed_kwh,0);
});


test('Vandebron gas page survives PDF evidence filtering and keeps inclusive VAT totals',()=>{
 const html=readFileSync(new URL('../public/index.html',import.meta.url),'utf8');
 const filter=Function(html.slice(html.indexOf('function filterPdfEvidence('),html.indexOf('async function pdfToDataUrls('))+';return filterPdfEvidence;')();
 const text=[
  'Periode 1 7-8-2024 tot 1-1-2025',
  'Omschrijving Aantal Prijs excl. BTW Prijs incl. BTW Bedrag excl. BTW Bedrag incl. BTW',
  'Levering gas',
  'Enkel 125 m³ € 0,3354 € 0,4059 € 41,93 € 50,74',
  'Vaste leveringskosten 147 dagen € 0,1965 € 0,2377 € 28,88 € 34,94',
  'CO, investeringsbijdrage 125 m³ € 0,0047 € 0,0057 € 0,59 € 0,71',
  'Regiotoeslag 125 m³ € 0,0278 € 0,0337 € 3,48 € 4,21',
  '+ Totaal levering € 74,88 € 90,60',
  'Energiebelasting (0 - 1.000) 125 m³ € 0,5830 € 0,7054 € 72,88 € 88,18',
  'Opslag Duurzame Energie en',
  'Klimaattransitie (0 - 1.000) 125 m³ € 0,0000 € 0,0000 € 0,00 € 0,00',
  '+ Totaal overheidsheffingen € 72,88 € 88,18',
  '+ Netbeheerkosten 147 dagen € 0,3958 € 0,4789 € 58,18 € 70,40',
  '= Totaal gas € 205,94 € 249,18',
  'Waarvan BTW 21% € 205,94 € 43,24'
 ].join('\\n');
 const filtered=filter(text.split('\\n'));
 assert.match(filtered,/Periode 1 7-8-2024 tot 1-1-2025/);
 assert.match(filtered,/CO, investeringsbijdrage/);
 const page=readPeriodCostTable(filtered);
 assert.equal(page?.pdf_cost_rows_verified,true);
 assert.equal(page?.pdf_cost_subtotal_eur,249.18);
 assert.equal(page?.cost_rows.reduce((sum,row)=>sum+row.amount,0),249.18);
 assert.equal(page?.cost_rows.some(row=>row.label.includes('Waarvan BTW')),false);
});


test('Vandebron gas periods survive PDF filtering and reconcile to the invoice total',()=>{
 const html=readFileSync(new URL('../public/index.html',import.meta.url),'utf8');
 const filter=Function(html.slice(html.indexOf('function filterPdfEvidence('),html.indexOf('async function pdfToDataUrls('))+';return filterPdfEvidence;')();
 const first=[
  'Periode 1 7-8-2024 tot 1-1-2025',
  'Omschrijving Aantal Prijs excl. BTW Prijs incl. BTW Bedrag excl. BTW Bedrag incl. BTW',
  'Levering gas',
  'Enkel 125 m³ € 0,3354 € 0,4059 € 41,93 € 50,74',
  'Vaste leveringskosten 147 dagen € 0,1965 € 0,2377 € 28,88 € 34,94',
  'CO, investeringsbijdrage 125 m³ € 0,0047 € 0,0057 € 0,59 € 0,71',
  'Regiotoeslag 125 m³ € 0,0278 € 0,0337 € 3,48 € 4,21',
  '+ Totaal levering € 74,88 € 90,60',
  'Energiebelasting (0 - 1.000) 125 m³ € 0,5830 € 0,7054 € 72,88 € 88,18',
  'Opslag Duurzame Energie en',
  'Klimaattransitie (0 - 1.000) 125 m³ € 0,0000 € 0,0000 € 0,00 € 0,00',
  '+ Totaal overheidsheffingen € 72,88 € 88,18',
  '+ Netbeheerkosten 147 dagen € 0,3958 € 0,4789 € 58,18 € 70,40',
  '= Totaal gas € 205,94 € 249,18',
  'Waarvan BTW 21% € 205,94 € 43,24'
 ].join('\n');
 const second=[
  'Periode 2 1-1-2025 tot 7-8-2025',
  'Omschrijving Aantal Prijs excl. BTW Prijs incl. BTW Bedrag excl. BTW Bedrag incl. BTW',
  'Levering gas',
  'Enkel 269 m³ € 0,3354 € 0,4059 € 90,23 € 109,18',
  'Vaste leveringskosten 218 dagen € 0,1970 € 0,2384 € 42,94 € 51,96',
  'CO, investeringsbijdrage 269 m³ € 0,0047 € 0,0057 € 1,27 € 1,54',
  'Regiotoeslag 269 m³ € 0,0278 € 0,0337 € 7,48 € 9,05',
  '+ Totaal levering € 141,92 € 171,73',
  'Energiebelasting (0 - 1.000) 269 m³ € 0,5782 € 0,6996 € 155,53 € 188,19',
  'Opslag Duurzame Energie en',
  'Klimaattransitie (0 - 1.000) 269 m³ € 0,0000 € 0,0000 € 0,00 € 0,00',
  '+ Totaal overheidsheffingen € 155,53 € 188,19',
  '+ Netbeheerkosten 218 dagen € 87,33 € 105,67',
  '= Totaal gas € 384,78 € 465,59',
  'Waarvan BTW 21% € 384,78 € 80,81'
 ].join('\n');
 const splitLayouts=value=>{
  const lines=value.split('\n'),mid=Math.ceil(lines.length/2);
  return filter(lines.slice(0,mid))+'\n---PDF-LAYOUT---\n'+filter(lines.slice(mid));
 };
 const p1=readPeriodCostTable(splitLayouts(first));
 const p2=readPeriodCostTable(splitLayouts(second));
 assert.equal(p1?.pdf_cost_rows_verified,true);
 assert.equal(p1?.pdf_cost_subtotal_eur,249.18);
 assert.equal(p2?.pdf_cost_rows_verified,true);
 assert.equal(p2?.pdf_cost_subtotal_eur,465.59);
 assert.equal(p1.cost_rows.some(row=>row.label.includes('Waarvan BTW')),false);
 assert.equal(p2.cost_rows.some(row=>row.label.includes('Waarvan BTW')),false);
 const analysis=mergeSourceFields([{page_type:'summary',gas_total_eur:714.77},p1,p2]);
 reconcileCostRows(analysis,[p1,p2]);
 assert.equal(analysis.gas_total_eur,714.77);
 assert.equal(analysis.gas_rate_eur_m3,0.4059);
 assert.equal(analysis.gas_supply_costs_eur,175.43);
 assert.equal(analysis.fixed_gas_costs_eur,86.90);
 assert.equal(analysis.gas_tax_eur,276.37);
 assert.equal(analysis.gas_network_costs_eur,176.07);
 assert.equal(analysis.cost_diagnostics.gas.difference_eur,0);
 assert.equal(analysis.observations.some(x=>x.includes('detailkosten voor gas')),false);
});

test('Original PDF encoding of CO2 survives filtering and reconciles both gas periods',()=>{
 const html=readFileSync(new URL('../public/index.html',import.meta.url),'utf8');
 const filter=Function(html.slice(html.indexOf('function filterPdfEvidence('),html.indexOf('async function pdfToDataUrls('))+';return filterPdfEvidence;')();
 const first=[
  'Periode 1 7-8-2024 tot 1-1-2025',
  'Omschrijving Aantal Prijs excl. BTW Prijs incl. BTW Bedrag excl. BTW Bedrag incl. BTW',
  'Levering gas',
  'Enkel 125 m³ € 0,3354 € 0,4059 € 41,93 € 50,74',
  'Vaste leveringskosten 147 dagen € 0,1965 € 0,2377 € 28,88 € 34,94',
  'COŰ\u0003investeringsbijdrage 125 m³ € 0,0047 € 0,0057 € 0,59 € 0,71',
  'Regiotoeslag 125 m³ € 0,0278 € 0,0337 € 3,48 € 4,21',
  '+ Totaal levering € 74,88 € 90,60',
  'Energiebelasting (0 - 1.000) 125 m³ € 0,5830 € 0,7054 € 72,88 € 88,18',
  'Opslag Duurzame Energie en',
  'Klimaattransitie (0 - 1.000) 125 m³ € 0,0000 € 0,0000 € 0,00 € 0,00',
  '+ Totaal overheidsheffingen € 72,88 € 88,18',
  '+ Netbeheerkosten 147 dagen € 0,3958 € 0,4789 € 58,18 € 70,40',
  '= Totaal gas € 205,94 € 249,18',
  'Waarvan BTW 21% € 205,94 € 43,24'
 ].join('\n');
 const second=[
  'Periode 2 1-1-2025 tot 7-8-2025',
  'Omschrijving Aantal Prijs excl. BTW Prijs incl. BTW Bedrag excl. BTW Bedrag incl. BTW',
  'Levering gas',
  'Enkel 269 m³ € 0,3354 € 0,4059 € 90,23 € 109,18',
  'Vaste leveringskosten 218 dagen € 0,1970 € 0,2384 € 42,94 € 51,96',
  'COŰ\u0003investeringsbijdrage 269 m³ € 0,0047 € 0,0057 € 1,27 € 1,54',
  'Regiotoeslag 269 m³ € 0,0278 € 0,0337 € 7,48 € 9,05',
  '+ Totaal levering € 141,92 € 171,73',
  'Energiebelasting (0 - 1.000) 269 m³ € 0,5782 € 0,6996 € 155,53 € 188,19',
  'Opslag Duurzame Energie en',
  'Klimaattransitie (0 - 1.000) 269 m³ € 0,0000 € 0,0000 € 0,00 € 0,00',
  '+ Totaal overheidsheffingen € 155,53 € 188,19',
  '+ Netbeheerkosten 218 dagen € 87,33 € 105,67',
  '= Totaal gas € 384,78 € 465,59',
  'Waarvan BTW 21% € 384,78 € 80,81'
 ].join('\n');
 const splitLayouts=value=>{
  const lines=value.split('\n'),mid=Math.ceil(lines.length/2);
  return filter(lines.slice(0,mid))+'\n---PDF-LAYOUT---\n'+filter(lines.slice(mid));
 };
 const p1=readPeriodCostTable(splitLayouts(first));
 const p2=readPeriodCostTable(splitLayouts(second));
 assert.equal(p1?.pdf_cost_rows_verified,true);
 assert.equal(p1?.pdf_cost_subtotal_eur,249.18);
 assert.equal(p2?.pdf_cost_rows_verified,true);
 assert.equal(p2?.pdf_cost_subtotal_eur,465.59);
 assert.equal(p1.cost_rows.some(row=>row.label.includes('Waarvan BTW')),false);
 assert.equal(p2.cost_rows.some(row=>row.label.includes('Waarvan BTW')),false);
 const analysis=mergeSourceFields([{page_type:'summary',gas_total_eur:714.77},p1,p2]);
 reconcileCostRows(analysis,[p1,p2]);
 assert.equal(analysis.gas_total_eur,714.77);
 assert.equal(analysis.gas_rate_eur_m3,0.4059);
 assert.equal(analysis.gas_supply_costs_eur,175.43);
 assert.equal(analysis.fixed_gas_costs_eur,86.90);
 assert.equal(analysis.gas_tax_eur,276.37);
 assert.equal(analysis.gas_network_costs_eur,176.07);
 assert.equal(analysis.cost_diagnostics.gas.difference_eur,0);
 assert.equal(analysis.observations.some(x=>x.includes('detailkosten voor gas')),false);
});

test('dual VAT columns must both reconcile within cent rounding tolerance',()=>{
 assert.equal(readPeriodCostTable(gas.replace('€ 113,00 € 136,73','€ 113,02 € 136,73'))?.pdf_cost_subtotal_eur,136.73);
 assert.equal(readPeriodCostTable(gas.replace('€ 113,00 € 136,73','€ 113,03 € 136,73')),null);
 assert.equal(readPeriodCostTable(gas.replace('€ 40,00 € 48,40','€ 41,00 € 48,40')),null);
});

test('PDF evidence retains alternative credit rows with quantity and unit prices',()=>{
 const html=readFileSync(new URL('../public/index.html',import.meta.url),'utf8');
 const filter=Function(html.slice(html.indexOf('function filterPdfEvidence('),html.indexOf('async function pdfToDataUrls('))+';return filterPdfEvidence;')();
 const lines=['Heffingskorting energiebelasting 100 dagen € -1,00 € -100,00','Belastingvermindering energiebelasting 100 dagen € -1,00 € -100,00','Teruggave energiebelasting 100 dagen € -1,00 € -100,00','Terugleververgoeding 100 kWh € -0,10 € -10,00','Vergoeding voor teruglevering 100 kWh € -0,10 € -10,00'];
 assert.equal(filter([...lines,'Klantnummer 123456','Adres Voorbeeldstraat 10']),lines.join('\n'));
});

test('dual VAT tables recognize alternative tax and feed-in credit labels',()=>{
 const original=electricity('1-1-2024 tot 1-7-2024');
 const renamed=original.replace('Vermindering energiebelasting','Teruggave energiebelasting').replace('Enkel (standaard tarief) 0 kWh','Vergoeding voor teruglevering 0 kWh');
 const p=readPeriodCostTable(renamed);
 assert.equal(p?.pdf_cost_subtotal_eur,108.90);
 assert.equal(p?.cost_rows.find(r=>r.kind==='reduction')?.amount,-60.50);
 assert.equal(p?.cost_rows.find(r=>r.kind==='feed_in_credit')?.amount,0);
});

test('inclusive subtotal accepts up to two cents of line-level rounding but rejects larger gaps',()=>{
 const oneCent=electricity('1-1-2024 tot 1-7-2024').replace('€ 40,00 € 48,40','€ 40,00 € 48,41');
 const threeCents=electricity('1-1-2024 tot 1-7-2024').replace('€ 40,00 € 48,40','€ 40,00 € 48,43');
 assert.equal(readPeriodCostTable(oneCent)?.pdf_cost_subtotal_eur,108.90);
 assert.equal(readPeriodCostTable(threeCents),null);
});


test('actual Vandebron 2024-2025 multi-period invoice: meter periods, itemized totals and annual overview reconcile',()=>{
 const header='Omschrijving Aantal Prijs excl. BTW Prijs incl. BTW Bedrag excl. BTW Bedrag incl. BTW';
 const e1=[
  'Periode 1 7-8-2024 tot 1-1-2025','Meterstanden','Telwerk Beginstand Eindstand Verbruik',
  'Normaal 33.119 34.555 1.436 kWh','Dal 17.933 17.933 0 kWh',
  'Normaal (teruglevering) 13.830 14.751 -921 kWh','Dal (teruglevering) 1.971 1.971 -0 kWh',
  'Specificatie',header,'Levering elektriciteit',
  'Enkel 515 kWh € 0,0955 € 0,1155 € 49,16 € 59,48',
  'Vaste leveringskosten 147 dagen € 0,1965 € 0,2377 € 28,88 € 34,94',
  'Vaste terugleveringskosten (3.000 - 4.000) 147 dagen € 0,7858 € 0,9508 € 115,51 € 139,77',
  '+ Totaal levering € 193,55 € 234,19','Teruglevering elektriciteit',
  'Enkel (standaard tarief) 0 kWh € -0,1300 € -0,1573 € 0,00 € 0,00',
  '+ Totaal teruglevering € 0,00 € 0,00',
  'Energiebelasting (0 - 2.900) 515 kWh € 0,1088 € 0,1316 € 56,03 € 67,80',
  'Opslag Duurzame Energie en','Klimaattransitie (0 - 2.900) 515 kWh € 0,0000 € 0,0000 € 0,00 € 0,00',
  'Vermindering energiebelasting 147 dagen € -1,4257 € -1,7251 € -209,58 € -253,59',
  '+ Totaal overheidsheffingen € -153,55 € -185,79',
  '+ Netbeheerkosten 147 dagen € 0,9053 € 1,0954 € 133,08 € 161,03',
  '= Totaal elektriciteit € 173,08 € 209,43'
 ].join('\n');
 const e2=[
  'Periode 2 1-1-2025 tot 7-8-2025','Meterstanden','Telwerk Beginstand Eindstand Verbruik',
  'Normaal 34.555 36.974 2.419 kWh','Dal 17.933 17.933 0 kWh',
  'Normaal (teruglevering) 14.751 16.937 -2.186 kWh','Dal (teruglevering) 1.971 1.971 -0 kWh',
  'Specificatie',header,'Levering elektriciteit',
  'Enkel 233 kWh € 0,0955 € 0,1155 € 22,24 € 26,91',
  'Vaste leveringskosten 218 dagen € 0,1970 € 0,2384 € 42,94 € 51,96',
  'Vaste terugleveringskosten (3.000 - 4.000) 218 dagen € 0,7880 € 0,9534 € 171,77 € 207,84',
  '+ Totaal levering € 236,95 € 286,71','Teruglevering elektriciteit',
  'Enkel (standaard tarief) 0 kWh € -0,1300 € -0,1573 € 0,00 € 0,00',
  '+ Totaal teruglevering € 0,00 € 0,00',
  'Energiebelasting (0 - 2.900) 233 kWh € 0,1015 € 0,1229 € 23,66 € 28,63',
  'Opslag Duurzame Energie en','Klimaattransitie (0 - 2.900) 233 kWh € 0,0000 € 0,0000 € 0,00 € 0,00',
  'Vermindering energiebelasting 218 dagen € -1,4382 € -1,7402 € -313,53 € -379,37',
  '+ Totaal overheidsheffingen € -289,87 € -350,74',
  '+ Netbeheerkosten 218 dagen € 1,0319 € 1,2486 € 224,95 € 272,19',
  '= Totaal elektriciteit € 172,03 € 208,16'
 ].join('\n');
 const g1=[
  'Periode 1 7-8-2024 tot 1-1-2025',header,'Levering gas',
  'Enkel 125 m³ € 0,3354 € 0,4059 € 41,93 € 50,74',
  'Vaste leveringskosten 147 dagen € 0,1965 € 0,2377 € 28,88 € 34,94',
  'COŰ investeringsbijdrage 125 m³ € 0,0047 € 0,0057 € 0,59 € 0,71',
  'Regiotoeslag 125 m³ € 0,0278 € 0,0337 € 3,48 € 4,21',
  '+ Totaal levering € 74,88 € 90,60',
  'Energiebelasting (0 - 1.000) 125 m³ € 0,5830 € 0,7054 € 72,88 € 88,18',
  'Opslag Duurzame Energie en','Klimaattransitie (0 - 1.000) 125 m³ € 0,0000 € 0,0000 € 0,00 € 0,00',
  '+ Totaal overheidsheffingen € 72,88 € 88,18',
  '+ Netbeheerkosten 147 dagen € 0,3958 € 0,4789 € 58,18 € 70,40',
  '= Totaal gas € 205,94 € 249,18'
 ].join('\n');
 const g2=[
  'Periode 2 1-1-2025 tot 7-8-2025',header,'Levering gas',
  'Enkel 269 m³ € 0,3354 € 0,4059 € 90,23 € 109,18',
  'Vaste leveringskosten 218 dagen € 0,1970 € 0,2384 € 42,94 € 51,96',
  'COŰ investeringsbijdrage 269 m³ € 0,0047 € 0,0057 € 1,27 € 1,54',
  'Regiotoeslag 269 m³ € 0,0278 € 0,0337 € 7,48 € 9,05',
  '+ Totaal levering € 141,92 € 171,73',
  'Energiebelasting (0 - 1.000) 269 m³ € 0,5782 € 0,6996 € 155,53 € 188,19',
  'Opslag Duurzame Energie en','Klimaattransitie (0 - 1.000) 269 m³ € 0,0000 € 0,0000 € 0,00 € 0,00',
  '+ Totaal overheidsheffingen € 155,53 € 188,19',
  '+ Netbeheerkosten 218 dagen € 0,4006 € 0,4847 € 87,33 € 105,67',
  '= Totaal gas € 384,78 € 465,59'
 ].join('\n');
 const p1=readPeriodCostTable(e1),p2=readPeriodCostTable(e2),q1=readPeriodCostTable(g1),q2=readPeriodCostTable(g2);
 assert.equal(p1?.pdf_cost_subtotal_eur,209.43);
 assert.equal(p2?.pdf_cost_subtotal_eur,208.16);
 assert.equal(q1?.pdf_cost_subtotal_eur,249.18);
 assert.equal(q2?.pdf_cost_subtotal_eur,465.59);
 assert.deepEqual(sumCoveredElectricityMeters([p1,p2],'7 augustus 2024 tot 7 augustus 2025'),{
  electricity_import_kwh:3855,electricity_feed_in_kwh:3107,electricity_net_kwh:748
 });
 const overview=readPeriodOverview([
  'Meetperiodes elektriciteit en gas',
  'Eindafrekening periode 7 augustus 2024 tot 7 augustus 2025',
  'Elektriciteit','Periode Datum Reden Totaal incl.BTW',
  '1 7-8-2024 tot 1-1-2025 Tariefwijziging € 209,43',
  '2 1-1-2025 tot 7-8-2025 Beëindiging levering € 208,16',
  '= Totaal elektriciteit € 417,59','Gas','Periode Datum Reden Totaal incl.BTW',
  '1 7-8-2024 tot 1-1-2025 Tariefwijziging € 249,18',
  '2 1-1-2025 tot 7-8-2025 Beëindiging levering € 465,59',
  '= Totaal gas € 714,77'
 ].join('\n'));
 assert.equal(overview?.electricity_total_eur,417.59);
 assert.equal(overview?.gas_total_eur,714.77);
 assert.equal(overview?.total_energy_costs_eur,1132.36);
 assert.equal([p1,p2].reduce((n,p)=>n+Math.round(p.pdf_cost_subtotal_eur*100),0),41759);
 assert.equal([q1,q2].reduce((n,p)=>n+Math.round(p.pdf_cost_subtotal_eur*100),0),71477);
});


test('Vandebron PDF evidence filter keeps all relevant 11-page invoice facts and excludes explanatory examples',()=>{
 const html=readFileSync(new URL('../public/index.html',import.meta.url),'utf8');
 const filter=Function(html.slice(html.indexOf('function filterPdfEvidence('),html.indexOf('async function pdfToDataUrls('))+';return filterPdfEvidence;')();
 const lines=[
  'Vandebron','Eindafrekening periode 7 augustus 2024 tot 7 augustus 2025',
  'In rekening gebracht € -2.040,00',
  'Werkelijk verbruik Enkel 748 kWh Enkel 394 m³',
  'Elektriciteit € 520,90','Gas € 262,33','Energiebelasting € 372,80',
  'Vermindering energiebelasting € -632,96','Netbeheerkosten € 609,29',
  'Totaal incl BTW € 1.132,36','Je ontvangt: € 907,64',
  'Meetperiodes elektriciteit en gas','Periode Datum Reden Totaal incl.BTW',
  '= Totaal elektriciteit € 417,59','= Totaal gas € 714,77',
  'Specificatie elektriciteit','Periode 1 7-8-2024 tot 1-1-2025',
  'Telwerk Beginstand Eindstand Verbruik',
  'Normaal 33.119 34.555 1.436 kWh','Dal 17.933 17.933 0 kWh',
  'Normaal (teruglevering) 13.830 14.751 -921 kWh',
  'Dal (teruglevering) 1.971 1.971 -0 kWh',
  'Omschrijving Aantal Prijs excl. BTW Prijs incl. BTW Bedrag excl. BTW Bedrag incl. BTW',
  'Vaste terugleveringskosten (3.000 - 4.000) 147 dagen € 0,7858 € 0,9508 € 115,51 € 139,77',
  'Specificatie gas','Gas 68.304 68.429 125 m³ 1,021099895',
  'Gas 68.429 68.698 269 m³ 1,02413631',
  'Enkel 125 m³ € 0,3354 € 0,4059 € 41,93 € 50,74',
  '= Totaal gas € 205,94 € 249,18',
  'Enkel 269 m³ € 0,3354 € 0,4059 € 90,23 € 109,18',
  '= Totaal gas € 384,78 € 465,59',
  'Stel dat 60% van je verbruik was en je contracttarief €1,00 was',
  'In dit voorbeeld is de korting €0,7125 per kWh',
  'Het verbruiksplafond lag op 2.900 kWh en 1.200 m³',
  'Stroometiket 2024','Onze missie: zo snel mogelijk naar 100% duurzame energie'
 ];
 const filtered=filter(lines);
 const explanatoryStart=31;
 for(const line of lines.slice(0,explanatoryStart))assert.ok(filtered.includes(line),'invoice fact lost: '+line);
 for(const example of lines.slice(explanatoryStart))assert.ok(!filtered.includes(example),'explanatory example leaked: '+example);
});


test('Vandebron financial summary singular advance label is read as paid advances',()=>{
 assert.deepEqual(readAdvanceEvidence('In rekening gebracht € -2.040,00'),[2040]);
 assert.deepEqual(readAdvanceEvidence('In rekening gebrachte termijnbedragen € -2.040,00'),[2040]);
 assert.deepEqual(readAdvanceEvidence('In rekening gebracht € 2.040,00'),[2040]);
 assert.deepEqual(readAdvanceEvidence('Je ontvangt: € 907,64'),[]);
});


test('page analysis applies the Vandebron financial summary advance from the original PDF text layer',async()=>{
 const model={page_type:'summary',total_energy_costs_eur:1132.36,advances_paid_eur:null,discount_eur:0,refund_or_amount_due_eur:907.64,settlement_direction:'refund',observations:[],missing_data:[]};
 const response=await worker.fetch(new Request('https://example.test/api/analyze-energy',{
  method:'POST',headers:{'content-type':'application/json'},
  body:JSON.stringify({mode:'page',pages:['data:image/png;base64,AAAA'],pageTexts:['In rekening gebracht € -2.040,00\nJe ontvangt: € 907,64']})
 }),{RATE_LIMITER:{limit:async()=>({success:true})},AI:{run:async()=>({response:JSON.stringify(model)})}});
 assert.equal(response.status,200);
 const result=await response.json();
 const analysis=JSON.parse(result.pageResult);
 assert.equal(analysis.advances_paid_eur,2040);
 assert.equal(analysis.refund_or_amount_due_eur,907.64);
 assert.equal(analysis.settlement_direction,'refund');
});
