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

test('monthly and annual costs use the exact invoice period',()=>{
 const source=html.slice(html.indexOf('function periodCostProjection('),html.indexOf('function renderAnalysis('));
 const project=Function(source+';return {periodCostProjection,costProjectionRows};')();
 const result=project.costProjectionRows({billing_period:'05-09-2023 tot 07-08-2024',total_energy_costs_eur:676.91,electricity_total_eur:95.43,gas_total_eur:581.48,advances_paid_eur:2040});
 assert.equal(result.days,337);
 assert.equal(result.rows.find(x=>x.key==='total_energy_costs_eur').period,676.91);
 assert.ok(Math.abs(result.rows.find(x=>x.key==='total_energy_costs_eur').monthly-61.1366)<0.001);
 assert.ok(Math.abs(result.rows.find(x=>x.key==='total_energy_costs_eur').annual-733.6389)<0.001);
 assert.equal(result.rows.some(x=>x.key==='advances_paid_eur'),false);
});
test('invalid or missing invoice period prevents projections',()=>{
 const source=html.slice(html.indexOf('function periodCostProjection('),html.indexOf('function renderAnalysis('));
 const project=Function(source+';return {periodCostProjection,costProjectionRows};')();
 assert.equal(project.costProjectionRows({billing_period:'31-02-2024 tot 31-03-2024',total_energy_costs_eur:100}),null);
 assert.equal(project.costProjectionRows({total_energy_costs_eur:100}),null);
});

test('dashboard has separate electricity, gas and total cost cards',()=>{
 assert.match(html,/Jouw energiekosten in één oogopslag/);
 assert.match(html,/gemiddeld per maand/);
 assert.match(html,/per jaar/);
 const source=html.slice(html.indexOf('function periodCostProjection('),html.indexOf('function renderCostDashboard('));
 const project=Function(source+';return {costProjectionRows};')();
 const result=project.costProjectionRows({billing_period:'05-09-2023 tot 07-08-2024',electricity_total_eur:95.43,gas_total_eur:581.48,total_energy_costs_eur:676.91});
 assert.equal(result.rows.find(x=>x.key==='electricity_total_eur').monthly.toFixed(2),'8.62');
 assert.equal(result.rows.find(x=>x.key==='gas_total_eur').monthly.toFixed(2),'52.52');
 assert.equal(result.rows.find(x=>x.key==='total_energy_costs_eur').monthly.toFixed(2),'61.14');
});

test('dashboard renders actual monthly and annual amounts instead of unknown values',()=>{
 const source=html.slice(html.indexOf('function periodCostProjection('),html.indexOf('function renderAnalysis('));
 const element=()=>({style:{},children:[],textContent:'',append(...children){this.children.push(...children)}});
 const document={createElement:element};
 const euro=n=>Number.isFinite(n)?n.toFixed(2):'Niet gevonden';
 const {costProjectionRows,renderCostDashboard}=Function('document','euro',source+';return {costProjectionRows,renderCostDashboard};')(document,euro);
 const data={billing_period:'05-09-2023 tot 07-08-2024',electricity_total_eur:95.43,gas_total_eur:581.48,total_energy_costs_eur:676.91};
 const root=element();
 renderCostDashboard(data,costProjectionRows(data),root);
 const cards=root.children[1].children;
 assert.equal(cards[0].children[1].textContent,'8.62');
 assert.equal(cards[1].children[1].textContent,'52.52');
 assert.equal(cards[2].children[1].textContent,'61.14');
 assert.equal(cards[2].children[3].textContent,'733.64 per jaar');
});
