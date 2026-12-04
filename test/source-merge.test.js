import test from "node:test";
import {readFileSync} from "node:fs";
import vm from "node:vm";
import assert from "node:assert/strict";
import worker,{mergeSourceFields,combineRetryRows,reconcileCostRows,extractMeterPeriodRanges,extractVerifiedCostRows,readAdvanceEvidence} from "../src/index.js";
const summary={page_type:"summary",supplier:"Voorbeeld Energie",electricity_total_eur:120,gas_total_eur:80,advances_paid_eur:250,discount_eur:10,refund_or_amount_due_eur:60,settlement_direction:"refund"};
const row=(commodity,kind,amount,label=kind,period="01-01-2025 tot 31-12-2025")=>({commodity,kind,amount,period,label});
test("summary can be last; partial totals do not override it",()=>{const a=mergeSourceFields([{page_type:"gas_costs",gas_total_eur:30},summary]);assert.equal(a.gas_total_eur,80);assert.equal(a.total_energy_costs_eur,200);});
test("conflicting explicit totals remain unknown",()=>{assert.equal(mergeSourceFields([summary,{annual_total_fields:["advances_paid_eur"],advances_paid_eur:100}]).advances_paid_eur,null);});
test("retry recovers gas rows on unclassified page",()=>{const a=combineRetryRows({page_type:"other"},{page_type:"gas_costs",cost_rows:[row("gas","network",20)]});assert.equal(a.cost_rows.length,1);});
test("merge endpoint reconciles full cost rows without any AI call",async()=>{const pages=[{page_type:"electricity_costs",cost_rows:[row("electricity","supply",90),row("electricity","network",30)]},{page_type:"gas_costs",cost_rows:[row("gas","supply",60),row("gas","network",20)]},summary];const response=await worker.fetch(new Request("https://example.test/api/analyze-energy",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({mode:"merge",results:pages.map(p=>JSON.stringify(p))})}),{RATE_LIMITER:{limit:async()=>({success:true})},AI:{run:async()=>{throw Error("unexpected AI call");}}});assert.equal(response.status,200);const {analysis}=await response.json();assert.equal(analysis.network_costs_eur,30);assert.equal(analysis.gas_network_costs_eur,20);assert.equal(analysis.refund_or_amount_due_eur,60);});

test("reconcile accepts exact duplicate rows and negative tax reduction",()=>{
 const a={electricity_total_eur:100,gas_total_eur:80,observations:[]};
 const pages=[{page_type:"electricity_costs",cost_rows:[row("electricity","supply",120),row("electricity","network",10),row("electricity","tax", -30),row("electricity","tax",-30)]},{page_type:"gas_costs",cost_rows:[row("gas","supply",70),row("gas","network",10)]}];
 reconcileCostRows(a,pages);
 assert.equal(a.network_costs_eur,10);assert.equal(a.electricity_tax_eur,-30);assert.equal(a.gas_network_costs_eur,10);
});
test("reconcile rejects conflicting duplicate line amounts",()=>{
 const a={electricity_total_eur:100,gas_total_eur:80,observations:[]};
 const pages=[{page_type:"electricity_costs",cost_rows:[row("electricity","supply",120),row("electricity","network",10),row("electricity","tax",-30),{...row("electricity","tax",-29),source_page:4}]},{page_type:"gas_costs",cost_rows:[row("gas","supply",70),row("gas","network",10)]}];
 reconcileCostRows(a,pages);assert.equal(a.network_costs_eur,null);assert.ok(a.cost_diagnostics.electricity.invalid);
});
test("reconcile rejects missing period instead of guessing",()=>{
 const a={electricity_total_eur:100,gas_total_eur:80,observations:[]};
 const pages=[{page_type:"electricity_costs",cost_rows:[{...row("electricity","supply",120),period:""},row("electricity","network",10),row("electricity","tax",-30)]},{page_type:"gas_costs",cost_rows:[row("gas","supply",70),row("gas","network",10)]}];
 reconcileCostRows(a,pages);assert.equal(a.network_costs_eur,null);assert.ok(a.cost_diagnostics.electricity.invalid);
});

test("classifies Dutch cost labels even when the AI kind is wrong",()=>{
 const a={electricity_total_eur:100,gas_total_eur:80,observations:[]};
 const pages=[
  {page_type:"electricity_costs",cost_rows:[
   {...row("electricity","other",120),label:"Levering elektriciteit"},
   {...row("electricity","other",10),label:"Distributiesysteembeheer"},
   {...row("electricity","other",-30),label:"Vermindering energiebelasting"}
  ]},
  {page_type:"gas_costs",cost_rows:[
   {...row("gas","other",70),label:"Levering gas"},
   {...row("gas","other",10),label:"Netbeheerkosten gas"}
  ]}
 ];
 reconcileCostRows(a,pages);
 assert.equal(a.network_costs_eur,10);
 assert.equal(a.tax_reduction_eur,-30);
 assert.equal(a.gas_network_costs_eur,10);
});
test("diagnostic names unknown Dutch cost labels and page",()=>{
 const a={electricity_total_eur:100,gas_total_eur:80,observations:[]};
 const pages=[{page_type:"electricity_costs",cost_rows:[{...row("electricity","other",120),label:"Correctie onbekend",source_page:3}]},{page_type:"gas_costs",cost_rows:[]}];
 reconcileCostRows(a,pages);
 assert.ok(a.cost_diagnostics.electricity.reasons.some(x=>x.includes("pagina 3")&&x.includes("Correctie onbekend")));
});

test("billing period comes only from the invoice summary, not tariff periods",()=>{
 const summary={page_type:"summary",billing_period:"01-03-2024 tot 01-03-2025"};
 const tariffs={page_type:"electricity_costs",billing_period:"01-01-2026 tot 31-12-2026"};
 const merged=mergeSourceFields([summary,tariffs]);
 assert.equal(merged.billing_period,summary.billing_period);
});
test("billing period stays unknown if only tariff validity periods exist",()=>{
 const merged=mergeSourceFields([{page_type:"electricity_costs",billing_period:"01-01-2026 tot 31-12-2026"},{page_type:"gas_costs",billing_period:"01-01-2025 tot 31-12-2025"}]);
 assert.equal(merged.billing_period,null);
 assert.ok(merged.missing_data.includes("billing_period"));
});

test("reconciles multi-period electricity and gas rows without mixing periods",()=>{
 const a={electricity_total_eur:200,gas_total_eur:160,observations:[]};
 const p1="01-03-2024 tot 31-12-2025",p2="01-01-2026 tot 01-03-2025";
 const pages=[
  {page_type:"electricity_costs",cost_rows:[
   row("electricity","supply",60),row("electricity","network",15),row("electricity","tax",20),row("electricity","reduction",-10),row("electricity","fixed",10),row("electricity","feed_in",5)
  ].map(r=>({...r,period:p1}))},
  {page_type:"electricity_costs",cost_rows:[
   row("electricity","supply",60),row("electricity","network",15),row("electricity","tax",20),row("electricity","reduction",-10),row("electricity","fixed",10),row("electricity","feed_in",5)
  ].map(r=>({...r,period:p2}))},
  {page_type:"gas_costs",cost_rows:[
   row("gas","supply",50),row("gas","network",10),row("gas","tax",15),row("gas","fixed",5)
  ].map(r=>({...r,period:p1}))},
  {page_type:"gas_costs",cost_rows:[
   row("gas","supply",50),row("gas","network",10),row("gas","tax",15),row("gas","fixed",5)
  ].map(r=>({...r,period:p2}))}
 ];
 reconcileCostRows(a,pages);
 assert.equal(a.electricity_supply_costs_eur,120);
 assert.equal(a.network_costs_eur,30);
 assert.equal(a.electricity_tax_eur,40);
 assert.equal(a.tax_reduction_eur,-20);
 assert.equal(a.feed_in_costs_eur,10);
 assert.equal(a.fixed_electricity_costs_eur,20);
 assert.equal(a.gas_supply_costs_eur,100);
 assert.equal(a.gas_network_costs_eur,20);
 assert.equal(a.gas_tax_eur,30);
 assert.equal(a.fixed_gas_costs_eur,10);
 assert.equal(a.cost_diagnostics.electricity.invalid,false);
 assert.equal(a.cost_diagnostics.gas.invalid,false);
});

test("does not accept consumption or meter-reading rows as monetary costs",()=>{
 const a={electricity_total_eur:100,gas_total_eur:80,observations:[]};
 const pages=[
  {page_type:"electricity_costs",cost_rows:[{...row("electricity","supply",600),label:"Stroomverbruik"}]},
  {page_type:"gas_costs",cost_rows:[{...row("gas","supply",320.5),label:"Gasverbruik"}]}
 ];
 reconcileCostRows(a,pages);
 assert.equal(a.cost_diagnostics.electricity.invalid,true);
 assert.equal(a.cost_diagnostics.gas.invalid,true);
 assert.equal(a.network_costs_eur,null);
 assert.equal(a.gas_network_costs_eur,null);
});

test("extracts valid start and end dates from meter reading PDF text",()=>{
 const text="Verbruik vorige meter\\nStartdatum 01-03-2024 Einddatum 15-09-2024\\nVerbruik nieuwe meter\\nStartdatum 15-09-2024 Einddatum 02-03-2025";
 assert.deepEqual(extractMeterPeriodRanges(text),[
  {start:"01-03-2024",end:"15-09-2024"},
  {start:"15-09-2024",end:"02-03-2025"}
 ]);
 assert.deepEqual(extractMeterPeriodRanges("Startdatum 31-02-2025 Einddatum 01-03-2025"),[]);
});
test("derives full invoice period from meter pages, ignoring contract tariff periods",()=>{
 const merged=mergeSourceFields([
  {page_type:"meter_readings",meter_period_ranges:[{start:"01-03-2024",end:"15-09-2024"}]},
  {page_type:"meter_readings",meter_period_ranges:[{start:"15-09-2024",end:"02-03-2025"}]},
  {page_type:"electricity_costs",billing_period:"01-03-2024 tot 01-03-2025"},
  {page_type:"gas_costs",billing_period:"01-03-2025 tot 02-03-2025"}
 ]);
 assert.equal(merged.billing_period,"01-03-2024 tot 02-03-2025");
 assert.ok(!merged.observations.some(x=>x.includes("billing_period")));
 assert.ok(!merged.missing_data.includes("billing_period"));
});


const p1="01-03-2024 tot 01-03-2025",p2="01-03-2025 tot 02-03-2025";
const makeText=(commodity,period,lines,subtotal)=>["Specificatie "+(commodity==="gas"?"Gas":"Elektriciteit"),"Kosten (1/2) "+period,"tarief incl. btw",...lines,"Subtotaal "+(commodity==="gas"?"gas":"elektriciteit")+" (1/2) € "+subtotal].join("\n");
const sampleTexts=[
 makeText("electricity",p1,["Elektriciteit normaal/enkel tarief 500 kWh € 0,20000 € 100,00","Terugleverkosten 365 dagen € 0,30 € 109,50","Distributiesysteembeheer (transport) 365 dagen € 1,00000 € 365,00","Energiebelasting 500 kWh € 0,10000 € 50,00","Vermindering energiebelasting 365 dagen € -1,00000 € -365,00","Vaste leveringskosten € 10,00 € 120,00"],"379,50"),
 makeText("electricity",p2,["Terugleverkosten 1 dagen € 0,30 € 0,30","Distributiesysteembeheer (transport) 1 dagen € 1,00 € 1,00","Energiebelasting 0 kWh € 0,00000 € 0,00","Vermindering energiebelasting 1 dagen € -1,00 € -1,00","Vaste leveringskosten € 10,00 € 10,00"],"10,30"),
 makeText("gas",p1,["Gastarief 300 m³ € 0,50000 € 150,00","Distributiesysteembeheer (transport) 365 dagen € 0,40 € 146,00","Energiebelasting 300 m³ € 0,70000 € 210,00","Vaste leveringskosten € 10,00 € 120,00"],"626,00"),
 makeText("gas",p2,["Gastarief 2 m³ € 0,80000 € 1,60","Distributiesysteembeheer (transport) 1 dagen € 0,40 € 0,40","Energiebelasting 2 m³ € 0,75 € 1,50","Vaste leveringskosten € 10,00 € 10,00"],"13,50")
];
const samplePages=()=>sampleTexts.map(extractVerifiedCostRows);
const invoiceSummary={page_type:"summary",supplier:"Voorbeeld Energie",electricity_import_kwh:2000,electricity_feed_in_kwh:1500,electricity_total_eur:389.8,gas_total_eur:639.5,gas_m3:302,total_energy_costs_eur:1029.3,advances_paid_eur:1300,discount_eur:100,refund_or_amount_due_eur:370.7,settlement_direction:"refund"};
function assertCosts(a){
 assert.equal(a.electricity_supply_costs_eur,100);
 assert.equal(a.feed_in_costs_eur,109.8);
 assert.equal(a.network_costs_eur,366);
 assert.equal(a.electricity_tax_eur,50);
 assert.equal(a.tax_reduction_eur,-366);
 assert.equal(a.fixed_electricity_costs_eur,130);
 assert.equal(a.gas_supply_costs_eur,151.6);
 assert.equal(a.gas_network_costs_eur,146.4);
 assert.equal(a.gas_tax_eur,211.5);
 assert.equal(a.fixed_gas_costs_eur,130);
}
test("verifies four synthetic PDF cost pages and keeps per-unit tariffs",()=>{
 const pages=samplePages();
 assert.deepEqual(pages.map(p=>p.cost_rows.length),[6,5,4,4]);
 assert.deepEqual(pages.map(p=>p.pdf_cost_subtotal_eur),[379.5,10.3,626,13.5]);
 assert.equal(pages[2].tariff_rows.find(r=>r.supply!==null).supply,0.5);
 assert.equal(pages[3].tariff_rows.find(r=>r.supply!==null).supply,0.8);
 assert.ok(pages.every(p=>p.tariff_rows.every(r=>r.basis==="per_unit")));
 const a={...invoiceSummary};reconcileCostRows(a,pages);assertCosts(a);
});
test("rejects cost rows with an unmatched subtotal or missing amount column",()=>{
 assert.equal(extractVerifiedCostRows(sampleTexts[2].replace("626,00","627,00")),null);
 assert.equal(extractVerifiedCostRows(sampleTexts[2].replace("€ 0,50000 € 150,00","€ 150,00")),null);
});
test("does not merge AI retry rows into PDF-subtotal-verified rows",()=>{
 const original=samplePages()[2];
 assert.deepEqual(combineRetryRows(original,{page_type:"gas_costs",cost_rows:[row("gas","supply",99)]}),original);
});
test("regression: summary totals and zero tax without period do not invalidate balanced cost rows",()=>{
 const pages=samplePages();
 const summary={...invoiceSummary,cost_rows:[{commodity:"electricity",kind:"supply",label:"Totale kosten elektriciteit",amount:389.8,period:null},{commodity:"gas",kind:"supply",label:"Totale kosten gas",amount:639.5,period:null}]};
 pages[1].cost_rows.find(r=>r.kind==="tax").period=null;
 const a={...invoiceSummary};reconcileCostRows(a,[summary,...pages]);
 assertCosts(a);
 assert.equal(a.cost_diagnostics.electricity.ignored_aggregate_rows,1);
 assert.equal(a.cost_diagnostics.gas.ignored_aggregate_rows,1);
});
test("missing tax amount is not assumed to be zero",()=>{
 const pages=samplePages();pages[1].cost_rows.find(r=>r.kind==="tax").amount=null;
 const a={...invoiceSummary};reconcileCostRows(a,pages);
 assert.equal(a.electricity_tax_eur,null);assert.ok(a.cost_diagnostics.electricity.invalid);
});
test("a missing first-period supply rate cannot be presented as the sole annual rate",()=>{
 const pages=samplePages();pages[2].tariff_rows=[];
 const merged=mergeSourceFields([invoiceSummary,...pages]);
 assert.equal(merged.gas_rate_eur_m3,null);assert.equal(merged.gas_rate_eur_m3_status,"incomplete");
});
const call=(body,model)=>worker.fetch(new Request("https://example.test/api/analyze-energy",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(body)}),{RATE_LIMITER:{limit:async()=>({success:true})},AI:{run:model|| (async()=>{throw Error("unexpected AI call");})}});
test("page endpoint applies verified PDF evidence over erroneous AI cost rows",async()=>{
 const response=await call({mode:"page",pages:["data:image/jpeg;base64,AA=="],pageTexts:[sampleTexts[0]]},async()=>{throw Error("AI should not run on verified digital cost page");});
 assert.equal(response.status,200);const p=JSON.parse((await response.json()).pageResult);
 assert.equal(p.pdf_cost_rows_verified,true);assert.equal(p.cost_rows.length,6);
});
test("meter pages with explicit validated dates bypass vision AI",async()=>{
 const response=await call({mode:"page",pages:["data:image/jpeg;base64,AA=="],pageTexts:["Specificatie Gas\\nStartdatum 01-03-2024 Einddatum 15-09-2024\\nStartdatum 15-09-2024 Einddatum 02-03-2025"]},async()=>{throw Error("AI should not run on verified meter page");});
 assert.equal(response.status,200);const p=JSON.parse((await response.json()).pageResult);
 assert.equal(p.page_type,"meter_readings");assert.equal(p.meter_period_ranges.length,2);
});
test("page endpoint classifies meter pages even when AI misclassifies them",async()=>{
 const response=await call({mode:"page",pages:["data:image/jpeg;base64,AA=="],pageTexts:["Specificatie Gas\nStartdatum 01-03-2024 Einddatum 15-09-2024\nStartdatum 15-09-2024 Einddatum 02-03-2025"]},async()=>({response:JSON.stringify({page_type:"gas_costs"})}));
 assert.equal(response.status,200);const p=JSON.parse((await response.json()).pageResult);
 assert.equal(p.page_type,"meter_readings");assert.equal(p.meter_period_ranges.length,2);
});
test("preserves meter date ranges extracted by vision from a scanned PDF page",async()=>{
 const ranges=[{start:"07-08-2025",end:"10-04-2026"},{start:"10-04-2026",end:"08-08-2026"}];
 const response=await call({mode:"page",pages:["data:image/jpeg;base64,AA=="],pageTexts:[""]},async()=>({response:JSON.stringify({page_type:"meter_readings",meter_period_ranges:ranges})}));
 assert.equal(response.status,200);
 const page=JSON.parse((await response.json()).pageResult);
 assert.deepEqual(page.meter_period_ranges,ranges);
 assert.equal(mergeSourceFields([page]).billing_period,"07-08-2025 tot 08-08-2026");
});
test("analyzes pages in bounded parallel batches of three",async()=>{
 let active=0,maximum=0,calls=0;
 const model=async()=>{
  active++;calls++;maximum=Math.max(maximum,active);
  await new Promise(resolve=>setTimeout(resolve,3));
  active--;
  return {response:JSON.stringify({page_type:"other"})};
 };
 const pages=Array.from({length:7},()=>"data:image/jpeg;base64,AA==");
 const response=await call({mode:"analyze",pages,pageTexts:Array(7).fill("")},model);
 assert.equal(response.status,200);assert.equal(calls,7);assert.equal(maximum,3);
});
test("reconstructs the Budget Thuis billing period from both meter-change ranges",()=>{
 const ranges=[
  {start:"07-08-2025",end:"10-04-2026"},
  {start:"10-04-2026",end:"08-08-2026"}
 ];
 const merged=mergeSourceFields([
  {page_type:"meter_readings",meter_period_ranges:ranges},
  {page_type:"meter_readings",meter_period_ranges:ranges}
 ]);
 assert.equal(merged.billing_period,"07-08-2025 tot 08-08-2026");
});
test("recovers a zero electricity-tax row from its unique page period and balances the actual invoice",()=>{
 const first={page_type:"electricity_costs",period:"07-08-2025 tot 07-08-2026",cost_rows:[
  row("electricity","supply",60.62,"Elektriciteit normaal/enkel tarief","07-08-2025 tot 07-08-2026"),
  row("electricity","feed_in",348.04,"Terugleverkosten","07-08-2025 tot 07-08-2026"),
  row("electricity","network",469.07,"Distributiesysteembeheer (transport)","07-08-2025 tot 07-08-2026"),
  row("electricity","tax",88.89,"Energiebelasting","07-08-2025 tot 07-08-2026"),
  row("electricity","reduction",-631.47,"Vermindering energiebelasting","07-08-2025 tot 07-08-2026"),
  row("electricity","fixed",107.88,"Vaste leveringskosten","07-08-2025 tot 07-08-2026")
 ]};
 const second={page_type:"electricity_costs",period:"07-08-2026 tot 08-08-2026",cost_rows:[
  row("electricity","feed_in",0.70,"Terugleverkosten","07-08-2026 tot 08-08-2026"),
  row("electricity","network",1.31,"Distributiesysteembeheer (transport)","07-08-2026 tot 08-08-2026"),
  row("electricity","tax",0,"Energiebelasting",null),
  row("electricity","reduction",-1.72,"Vermindering energiebelasting","07-08-2026 tot 08-08-2026"),
  row("electricity","fixed",7.99,"Vaste leveringskosten","07-08-2026 tot 08-08-2026")
 ]};
 const analysis={electricity_total_eur:451.31,observations:[]};
 reconcileCostRows(analysis,[first,second]);
 assert.equal(analysis.cost_diagnostics.electricity.invalid,false);
 assert.equal(analysis.cost_diagnostics.electricity.difference_eur,0);
 assert.equal(analysis.electricity_supply_costs_eur,60.62);
 assert.equal(analysis.feed_in_costs_eur,348.74);
 assert.equal(analysis.network_costs_eur,470.38);
 assert.equal(analysis.electricity_tax_eur,88.89);
 assert.equal(analysis.tax_reduction_eur,-633.19);
 assert.equal(analysis.fixed_electricity_costs_eur,115.87);
});
test("aggregates the two Budget Thuis gas cost periods without changing their classifications",()=>{
 const first={page_type:"gas_costs",period:"07-08-2025 tot 07-08-2026",cost_rows:[
  row("gas","supply",199.44,"Gastarief","07-08-2025 tot 07-08-2026"),
  row("gas","network",185,"Distributiesysteembeheer (transport)","07-08-2025 tot 07-08-2026"),
  row("gas","tax",311.19,"Energiebelasting","07-08-2025 tot 07-08-2026"),
  row("gas","fixed",107.88,"Vaste leveringskosten","07-08-2025 tot 07-08-2026")
 ]};
 const second={page_type:"gas_costs",period:"07-08-2026 tot 08-08-2026",cost_rows:[
  row("gas","supply",0.71,"Gastarief","07-08-2026 tot 08-08-2026"),
  row("gas","network",0.52,"Distributiesysteembeheer (transport)","07-08-2026 tot 08-08-2026"),
  row("gas","tax",0.75,"Energiebelasting","07-08-2026 tot 08-08-2026"),
  row("gas","fixed",7.99,"Vaste leveringskosten","07-08-2026 tot 08-08-2026")
 ]};
 const analysis={gas_total_eur:813.48,observations:[]};
 reconcileCostRows(analysis,[first,second]);
 assert.equal(analysis.cost_diagnostics.gas.invalid,false);
 assert.equal(analysis.cost_diagnostics.gas.difference_eur,0);
 assert.equal(analysis.gas_supply_costs_eur,200.15);
 assert.equal(analysis.gas_network_costs_eur,185.52);
 assert.equal(analysis.gas_tax_eur,311.94);
 assert.equal(analysis.fixed_gas_costs_eur,115.87);
});
test("shows separate gas delivery rates when the invoice has two contract periods",()=>{
 const first={page_type:"gas_costs",cost_rows:[row("gas","supply",199.44,"Gastarief","07-08-2025 tot 07-08-2026")],tariff_rows:[{commodity:"gas",period:"07-08-2025 tot 07-08-2026",label:"Gastarief",supply:0.45924,tax:null,vat_included:true,unit:"m³",basis:"per_unit"}]};
 const second={page_type:"gas_costs",cost_rows:[row("gas","supply",0.71,"Gastarief","07-08-2026 tot 08-08-2026")],tariff_rows:[{commodity:"gas",period:"07-08-2026 tot 08-08-2026",label:"Gastarief",supply:0.69004,tax:null,vat_included:true,unit:"m³",basis:"per_unit"}]};
 const merged=mergeSourceFields([first,second]);
 assert.equal(merged.gas_rate_eur_m3,null);
 assert.equal(merged.gas_rate_eur_m3_status,"multiple");
});
test("normalizes a model-serialized zero cost amount without treating null as zero",async()=>{
 const response=await call({mode:"page",pages:["data:image/jpeg;base64,AA=="],pageTexts:[""]},async()=>({response:JSON.stringify({page_type:"electricity_costs",cost_rows:[
  {commodity:"electricity",kind:"tax",label:"Energiebelasting",period:"07-08-2026 tot 08-08-2026",amount:"0,00"},
  {commodity:"electricity",kind:"tax",label:"Energiebelasting",period:"07-08-2026 tot 08-08-2026",amount:null}
 ]})}));
 assert.equal(response.status,200);
 const page=JSON.parse((await response.json()).pageResult);
 assert.equal(page.cost_rows[0].amount,0);
 assert.equal(page.cost_rows[1].amount,null);
});
test("full synthetic nine-page merge derives period and all costs without additional AI",async()=>{
 const meter={page_type:"meter_readings",meter_period_ranges:[{start:"01-03-2024",end:"15-09-2024"},{start:"15-09-2024",end:"02-03-2025"}]};
 const pages=[invoiceSummary,meter,...samplePages(),meter,{page_type:"other"},{page_type:"other"}];
 const response=await call({mode:"merge",results:pages.map(p=>JSON.stringify(p))});
 assert.equal(response.status,200);const {analysis}=await response.json();
 assertCosts(analysis);assert.equal(analysis.billing_period,"01-03-2024 tot 02-03-2025");
 assert.equal(analysis.refund_or_amount_due_eur,370.7);
 assert.equal(analysis.electricity_rate_eur_kwh,0.2);
 assert.equal(analysis.gas_rate_eur_m3,null);assert.equal(analysis.gas_rate_eur_m3_status,"multiple");
 assert.ok(analysis.tariff_rows.some(r=>r.commodity==="gas"&&r.supply===0.5));
 assert.ok(analysis.tariff_rows.some(r=>r.commodity==="gas"&&r.supply===0.8));
});
test("frontend scripts have valid JavaScript syntax",()=>{
 const html=readFileSync(new URL("../public/index.html",import.meta.url),"utf8");
 const scripts=[...html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/gi)].map(m=>m[1]).filter(x=>x.trim());
 assert.ok(scripts.length);for(const script of scripts)new vm.Script(script);
});
test("PDF.js split table columns are joined by physical coordinates and filtered",()=>{
 const html=readFileSync(new URL("../public/index.html",import.meta.url),"utf8");
 const start=html.indexOf("function pdfEvidenceLines("),end=html.indexOf("async function pdfToDataUrls(",start);
 const f=vm.runInNewContext(html.slice(start,end)+"\n({pdfEvidenceLines,filterPdfEvidence})");
 const items=[];
 const cell=(str,x,y)=>items.push({str,transform:[9,0,0,9,x,y],hasEOL:true});
 cell("Specificatie Gas",10,800);cell("Kosten (1/2)",10,780);cell(p1,340,783);
 cell("Gastarief",10,730);cell("300 m³",300,730);cell("€ 0,50000",400,730);cell("€ 150,00",500,730);
 cell("Subtotaal gas (1/2)",10,700);cell("€ 150,00",500,700);cell("Klantnummer: fictief",10,760);
 const evidence=f.filterPdfEvidence(f.pdfEvidenceLines(items.reverse()));
 assert.ok(!evidence.includes("Klantnummer"));
 assert.equal(extractVerifiedCostRows(evidence).cost_rows[0].amount,150);
});

test("split date heading and VAT column heading retain exact rates",()=>{
 const text=["Specificatie Gas",p1,"Kosten (1/2)","(Gemiddeld)","tarief incl.","Type contract Hoeveelheid btw Bedrag","Gastarief 100 m³ € 0,50000 € 50,00","Subtotaal gas (1/2) € 50,00"].join("\n");
 const p=extractVerifiedCostRows(text);
 assert.equal(p.cost_rows[0].period,p1);assert.equal(p.tariff_rows[0].vat_included,true);
 assert.equal(p.tariff_rows[0].supply,0.5);
 assert.equal(extractVerifiedCostRows(text.replace("Kosten (1/2)","Kosten (1/2)\n"+p2)),null);
});

test("explicit advance evidence survives an incorrect page classification and rejects conflicting totals",()=>{
 const values=readAdvanceEvidence("In mindering gebrachte termijnbedragen € -1.300,00\nIn mindering gebrachte termijnbedragen € -1.000,00 € -300,00");
 assert.deepEqual(values,[1300]);
 const a=mergeSourceFields([{...invoiceSummary,advances_paid_eur:null},{page_type:"other",pdf_advance_amounts:values}]);
 assert.equal(a.advances_paid_eur,1300);assert.ok(!a.missing_data.includes("advances_paid_eur"));
 const b=mergeSourceFields([{page_type:"other",pdf_advance_amounts:[1300]},{page_type:"other",pdf_advance_amounts:[1200]}]);
 assert.equal(b.advances_paid_eur,null);assert.ok(b.missing_data.includes("advances_paid_eur"));
});
test("PDF credit evidence is retained by the page API even when AI omits the advance",async()=>{
 const response=await call({mode:"page",pages:["data:image/jpeg;base64,AA=="],pageTexts:["In mindering gebrachte termijnbedragen € -1.300,00"]},async()=>({response:JSON.stringify({page_type:"other",advances_paid_eur:null})}));
 assert.equal(response.status,200);const page=JSON.parse((await response.json()).pageResult);
 assert.deepEqual(page.pdf_advance_amounts,[1300]);
 const merged=await call({mode:"merge",results:[JSON.stringify(invoiceSummary),JSON.stringify(page)]});
 assert.equal(merged.status,200);assert.equal((await merged.json()).analysis.advances_paid_eur,1300);
});
test("gas tariff parsing accepts split superscripts without accepting daily prices",()=>{
 const text=sampleTexts[2].replaceAll("m³","m ³");
 const p=extractVerifiedCostRows(text);assert.ok(p);
 assert.equal(p.tariff_rows.find(r=>r.supply!==null).supply,0.5);
 assert.equal(p.tariff_rows.find(r=>r.tax!==null).tax,0.7);
 assert.equal(p.tariff_rows.length,2);
});
test("direct tariff evidence can survive an incomplete cost table without certifying the subtotal",()=>{
 const text=sampleTexts[2].replace("626,00","627,00");
 assert.equal(extractVerifiedCostRows(text),null);
 assert.equal(extractVerifiedCostRows(text,true).tariff_rows.find(r=>r.supply!==null).supply,0.5);
});
test("targeted retries preserve original and recovered gas tariff rows",()=>{
 const original={page_type:"gas_costs",cost_rows:[],tariff_rows:[{commodity:"gas",period:p1,label:"Gastarief",unit:"m 3",basis:"per_unit",supply:0.5,tax:null}]};
 const retry={page_type:"gas_costs",cost_rows:[],tariff_rows:[{commodity:"gas",period:p2,label:"Gastarief",unit:"m^3",basis:"per_unit",supply:0.8,tax:null}]};
 const merged=combineRetryRows(original,retry);
 assert.deepEqual(merged.tariff_rows.map(r=>r.unit),["m³","m³"]);
 assert.deepEqual(merged.tariff_rows.map(r=>r.supply),[0.5,0.8]);
});

test("real Budget Thuis invoice: explicit advance, both gas periods and reconciled gas costs",()=>{
 const advanceText="In mindering gebrachte termijnbedragen € -2.210,00";
 assert.deepEqual(readAdvanceEvidence(advanceText),[2210]);
 assert.deepEqual(readAdvanceEvidence("In mindering gebrachte termijnbedragen € -1.826,42 € -383,58"),[]);
 const gasFirst=extractVerifiedCostRows([
  "Specificatie Gas",
  "Kosten (1/2) 07-08-2025 tot 07-08-2026",
  "tarief incl.",
  "Gastarief 434,28 m³ € 0,45924 € 199,44",
  "Distributiesysteembeheer (transport) 365 dagen € 0,50685 € 185,00",
  "Energiebelasting 434,28 m³ € 0,71656 € 311,19",
  "Vaste leveringskosten aug 2025 t/m jul 2026 € 8,99 € 107,88",
  "Subtotaal gas (1/2) € 803,51"
 ].join("\n"));
 const gasSecond=extractVerifiedCostRows([
  "Specificatie Gas",
  "Kosten (2/2) 07-08-2026 tot 08-08-2026",
  "tarief incl.",
  "Gastarief Budget Energie Variabel 1,03 m³ € 0,69004 € 0,71",
  "Distributiesysteembeheer (transport) Budget Energie Variabel 1 dagen € 0,52000 € 0,52",
  "Energiebelasting Budget Energie Variabel 1,03 m³ € 0,72892 € 0,75",
  "Vaste leveringskosten Budget Energie Variabel aug 2026 € 7,99 € 7,99",
  "Subtotaal gas (2/2) € 9,97"
 ].join("\n"));
 assert.ok(gasFirst?.pdf_cost_rows_verified);assert.ok(gasSecond?.pdf_cost_rows_verified);
 assert.equal(gasFirst.tariff_rows.find(r=>r.supply!==null).supply,0.45924);
 assert.equal(gasFirst.tariff_rows.find(r=>r.tax!==null).tax,0.71656);
 assert.equal(gasSecond.tariff_rows.find(r=>r.supply!==null).supply,0.69004);
 assert.equal(gasSecond.tariff_rows.find(r=>r.tax!==null).tax,0.72892);
 const summary={page_type:"summary",supplier:"Budget Thuis",electricity_total_eur:451.31,gas_total_eur:813.48,total_energy_costs_eur:1264.79,advances_paid_eur:null,discount_eur:200,refund_or_amount_due_eur:1145.21,settlement_direction:"refund"};
 const pages=[gasFirst,gasSecond,{page_type:"other",pdf_advance_amounts:[2210]},summary];
 const merged=mergeSourceFields(pages);
 assert.equal(merged.advances_paid_eur,2210);
 assert.equal(merged.gas_rate_eur_m3,null);assert.equal(merged.gas_rate_eur_m3_status,"multiple");
 const analysis={...merged,gas_total_eur:813.48,electricity_total_eur:451.31,total_energy_costs_eur:1264.79};
 reconcileCostRows(analysis,pages);
 assert.equal(analysis.gas_supply_costs_eur,200.15);
 assert.equal(analysis.gas_network_costs_eur,185.52);
 assert.equal(analysis.gas_tax_eur,311.94);
 assert.equal(analysis.fixed_gas_costs_eur,115.87);
 assert.equal(Number((2210+200-1264.79).toFixed(2)),1145.21);
});

test("real invoice text-layer filter retains the advance line and both gas tariff tables",()=>{
 const html=readFileSync(new URL("../public/index.html",import.meta.url),"utf8");
 const start=html.indexOf("function pdfEvidenceLines("),end=html.indexOf("async function pdfToDataUrls(",start);
 const f=vm.runInNewContext(html.slice(start,end)+"\n({pdfEvidenceLines,filterPdfEvidence})");
 const page1=[];const cell=(items,str,x,y)=>items.push({str,transform:[9,0,0,9,x,y],hasEOL:true});
 cell(page1,"In mindering gebrachte termijnbedragen",10,800);cell(page1,"€ -2.210,00",500,800);
 const advance=f.filterPdfEvidence(f.pdfEvidenceLines(page1.reverse()));
 assert.deepEqual(readAdvanceEvidence(advance),[2210]);
 const page6=[];cell(page6,"Specificatie Gas",10,800);cell(page6,"Kosten (1/2)",10,780);cell(page6,p1,340,780);
 for(const [label,qty,rate,total,y] of [
  ["Gastarief","434,28 m³","€ 0,45924","€ 199,44",730],
  ["Distributiesysteembeheer (transport)","365 dagen","€ 0,50685","€ 185,00",710],
  ["Energiebelasting","434,28 m³","€ 0,71656","€ 311,19",690],
  ["Vaste leveringskosten","aug 2025 t/m jul 2026","€ 8,99","€ 107,88",670]
 ]){cell(page6,label,10,y);cell(page6,qty,300,y);cell(page6,rate,410,y);cell(page6,total,520,y);}
 cell(page6,"Subtotaal gas (1/2)",10,640);cell(page6,"€ 803,51",520,640);
 const evidence=f.filterPdfEvidence(f.pdfEvidenceLines(page6.reverse()));
 const parsed=extractVerifiedCostRows(evidence);
 assert.ok(parsed?.pdf_cost_rows_verified);
 assert.equal(parsed.tariff_rows.find(r=>r.supply!==null).supply,0.45924);
 assert.equal(parsed.tariff_rows.find(r=>r.tax!==null).tax,0.71656);
});
