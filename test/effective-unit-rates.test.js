import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const html=readFileSync(new URL('../public/index.html',import.meta.url),'utf8');
const helpers=Function(html.slice(html.indexOf('function effectiveUnitRate('),html.indexOf('function renderAnalysis('))+';return {effectiveUnitRate,combinedVariableTariffs};')();
const rate=helpers.effectiveUnitRate;
const combined=helpers.combinedVariableTariffs;
test('effective rates include all invoice costs without counting advances',()=>{
 assert.equal(rate(95.43,1273).toFixed(5),'0.07496');
 assert.equal(rate(581.48,407.47).toFixed(5),'1.42705');
});
test('unknown or nonpositive usage does not produce a misleading rate',()=>{
 for(const usage of [0,-5,null,undefined,NaN])assert.equal(rate(100,usage),null);
 assert.equal(rate(null,100),null);
 assert.equal(rate(0,100),0);
 assert.equal(rate(-20,100),-0.2);
});

test('variable tariff adds supply and energy tax only for matching period and VAT basis',()=>{
 const rows=[
 {commodity:'electricity',period:'05-09-2023 tot 07-08-2024',basis:'per_unit',unit:'kWh',label:'Elektriciteit enkel tarief',supply:.05349,vat_included:true},
 {commodity:'electricity',period:'05-09-2023 tot 07-08-2024',basis:'per_unit',unit:'kWh',label:'Energiebelasting',tax:.13921,vat_included:true},
 {commodity:'gas',period:'05-09-2023 tot 07-08-2024',basis:'per_unit',unit:'m³',label:'Gastarief',supply:.2033,vat_included:true},
 {commodity:'gas',period:'05-09-2023 tot 07-08-2024',basis:'per_unit',unit:'m³',label:'Energiebelasting',tax:.66215,vat_included:true}
 ];
 const result=combined(rows);
 assert.equal(result.find(x=>x.commodity==='electricity').total,.1927);
 assert.equal(result.find(x=>x.commodity==='gas').total,.86545);
});
test('do not combine rates with mismatched VAT status or missing tax',()=>{
 const rows=[
 {commodity:'electricity',period:'p',basis:'per_unit',unit:'kWh',label:'Leveringstarief',supply:.1,vat_included:true},
 {commodity:'electricity',period:'p',basis:'per_unit',unit:'kWh',label:'Energiebelasting',tax:.2,vat_included:false},
 {commodity:'gas',period:'p',basis:'per_unit',unit:'m³',label:'Gastarief',supply:.1,vat_included:true}
 ];
 assert.deepEqual(combined(rows),[]);
});

test('combined tariff requires explicit VAT status on both rows and a valid period format',()=>{
 const supply={commodity:'gas',period:'05-09-2023 tot 07-08-2024',basis:'per_unit',unit:'m³',label:'Gastarief',supply:.2033,vat_included:true};
 const tax={commodity:'gas',period:supply.period,basis:'per_unit',unit:'m³',label:'Energiebelasting',tax:.66215,vat_included:true};
 assert.equal(combined([supply,tax])[0].total,.86545);
 assert.deepEqual(combined([supply,{...tax,vat_included:null}]),[]);
 assert.deepEqual(combined([{...supply,vat_included:null},tax]),[]);
 assert.deepEqual(combined([{...supply,period:'onbekend'},{...tax,period:'onbekend'}]),[]);
 assert.deepEqual(combined([supply,{...tax,label:'Vermindering energiebelasting'}]),[]);
 assert.deepEqual(combined([{...supply,label:'Vaste levering'},tax]),[]);
});

test('dynamic exchange prices and purchase fees cannot produce a partial combined rate',()=>{
 const period='14-02-2024 tot 01-01-2025';
 const base={commodity:'electricity',basis:'per_unit',unit:'kWh',vat_included:true};
 const rows=[{...base,period:'14-02-2024 tot 01-03-2024',label:'Beursprijs (verbruik)',supply:.07659},{...base,period,label:'Inkoopvergoeding (verbruik)',supply:.04},{...base,period,label:'Energiebelasting',tax:.13165}];
 assert.deepEqual(combined(rows),[]);
 const gas={commodity:'gas',period,basis:'per_unit',unit:'m³',vat_included:true};
 assert.equal(combined([...rows,{...gas,label:'Gastarief',supply:.4},{...gas,label:'Energiebelasting',tax:.7}])[0].total,1.1);
});
