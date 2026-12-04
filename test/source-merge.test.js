import test from "node:test";
import {readFileSync} from "node:fs";
import vm from "node:vm";
import assert from "node:assert/strict";
import worker,{mergeSourceFields,combineRetryRows,reconcileCostRows,extractMeterPeriodRanges,extractVerifiedCostRows} from "../src/index.js";
const summary={page_type:"summary",supplier:"Voorbeeld Energie",electricity_total_eur:120,gas_total_eur:80,advances_paid_eur:250,discount_eur:10,refund_or_amount_due_eur:60,settlement_direction:"refund"};
const row=(commodity,kind,amount)=>({commodity,kind,amount,period:"01-01-2025 tot 31-12-2025",label:kind});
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
 const summary={page_type:"summary",billing_period:"07-08-2025 tot 07-08-2026"};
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
 const p1="07-08-2025 tot 31-12-2025",p2="01-01-2026 tot 07-08-2026";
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
  {page_type:"electricity_costs",cost_rows:[{...row("electricity","supply",765),label:"Stroomverbruik"}]},
  {page_type:"gas_costs",cost_rows:[{...row("gas","supply",435.31),label:"Gasverbruik"}]}
 ];
 reconcileCostRows(a,pages);
 assert.equal(a.cost_diagnostics.electricity.invalid,true);
 assert.equal(a.cost_diagnostics.gas.invalid,true);
 assert.equal(a.network_costs_eur,null);
 assert.equal(a.gas_network_costs_eur,null);
});

test("extracts valid start and end dates from meter reading PDF text",()=>{
 const text="Verbruik vorige meter\\nStartdatum 07-08-2025 Einddatum 10-04-2026\\nVerbruik nieuwe meter\\nStartdatum 10-04-2026 Einddatum 08-08-2026";
 assert.deepEqual(extractMeterPeriodRanges(text),[
  {start:"07-08-2025",end:"10-04-2026"},
  {start:"10-04-2026",end:"08-08-2026"}
 ]);
 assert.deepEqual(extractMeterPeriodRanges("Startdatum 31-02-2025 Einddatum 01-03-2025"),[]);
});
test("derives full invoice period from meter pages, ignoring contract tariff periods",()=>{
 const merged=mergeSourceFields([
  {page_type:"meter_readings",meter_period_ranges:[{start:"07-08-2025",end:"10-04-2026"}]},
  {page_type:"meter_readings",meter_period_ranges:[{start:"10-04-2026",end:"08-08-2026"}]},
  {page_type:"electricity_costs",billing_period:"07-08-2025 tot 07-08-2026"},
  {page_type:"gas_costs",billing_period:"07-08-2026 tot 08-08-2026"}
 ]);
 assert.equal(merged.billing_period,"07-08-2025 tot 08-08-2026");
 assert.ok(!merged.observations.some(x=>x.includes("billing_period")));
 assert.ok(!merged.missing_data.includes("billing_period"));
});

test("reconciles the actual two-period Budget Thuis electricity and gas cost pages",()=>{
 const a={electricity_total_eur:451.31,gas_total_eur:813.48,observations:[]};
 const p1="07-08-2025 tot 07-08-2026",p2="07-08-2026 tot 08-08-2026";
 const make=(commodity,items,period)=>({page_type:commodity==="gas"?"gas_costs":"electricity_costs",cost_rows:items.map(([kind,label,amount])=>({...row(commodity,kind,amount),label,period}))});
 const pages=[
  make("electricity",[
   ["supply","Elektriciteit normaal/enkel tarief",60.62],
   ["feed_in","Terugleverkosten",348.04],
   ["network","Distributiesysteembeheer (transport)",469.07],
   ["tax","Energiebelasting",88.89],
   ["reduction","Vermindering energiebelasting",-631.47],
   ["fixed","Vaste leveringskosten",107.88]
  ],p1),
  make("electricity",[
   ["feed_in","Terugleverkosten",0.70],
   ["network","Distributiesysteembeheer (transport)",1.31],
   ["tax","Energiebelasting",0],
   ["reduction","Vermindering energiebelasting",-1.72],
   ["fixed","Vaste leveringskosten",7.99]
  ],p2),
  make("gas",[
   ["supply","Gastarief",199.44],
   ["network","Distributiesysteembeheer (transport)",185],
   ["tax","Energiebelasting",311.19],
   ["fixed","Vaste leveringskosten",107.88]
  ],p1),
  make("gas",[
   ["supply","Gastarief",0.71],
   ["network","Distributiesysteembeheer (transport)",0.52],
   ["tax","Energiebelasting",0.75],
   ["fixed","Vaste leveringskosten",7.99]
  ],p2)
 ];
 reconcileCostRows(a,pages);
 assert.equal(a.cost_diagnostics.electricity.difference_eur,0);
 assert.equal(a.cost_diagnostics.gas.difference_eur,0);
 assert.equal(a.cost_diagnostics.electricity.invalid,false);
 assert.equal(a.cost_diagnostics.gas.invalid,false);
 assert.equal(a.electricity_supply_costs_eur,60.62);
 assert.equal(a.feed_in_costs_eur,348.74);
 assert.equal(a.network_costs_eur,470.38);
 assert.equal(a.electricity_tax_eur,88.89);
 assert.equal(a.tax_reduction_eur,-633.19);
 assert.equal(a.fixed_electricity_costs_eur,115.87);
 assert.equal(a.gas_supply_costs_eur,200.15);
 assert.equal(a.gas_network_costs_eur,185.52);
 assert.equal(a.gas_tax_eur,311.94);
 assert.equal(a.fixed_gas_costs_eur,115.87);
});

test("verifies actual Budget Thuis electricity and gas cost pages against printed subtotals",()=>{
 const electricity1=extractVerifiedCostRows(`Specificatie Elektriciteit
Kosten (1/2) 07-08-2025 tot 07-08-2026
Elektriciteit normaal/enkel tarief 765 kWh € 0,07924 € 60,62
Terugleverkosten 365 dagen € 0,95 € 348,04
Distributiesysteembeheer (transport) 365 dagen € 1,28512 € 469,07
Energiebelasting 765 kWh € 0,11620 € 88,89
Vermindering energiebelasting 365 dagen € -1,73005 € -631,47
Vaste leveringskosten aug 2025 t/m jul 2026 € 8,99 € 107,88
Subtotaal elektriciteit (1/2) € 443,03`);
 const electricity2=extractVerifiedCostRows(`Specificatie Elektriciteit
Kosten (2/2) 07-08-2026 tot 08-08-2026
Terugleverkosten 1 dagen € 0,70 € 0,70
Distributiesysteembeheer (transport) 1 dagen € 1,31000 € 1,31
Energiebelasting 0 kWh € 0,00000 € 0,00
Vermindering energiebelasting 1 dagen € -1,72000 € -1,72
Vaste leveringskosten aug 2026 € 7,99 € 7,99
Subtotaal elektriciteit (2/2) € 8,28`);
 const gas1=extractVerifiedCostRows(`Specificatie Gas
Kosten (1/2) 07-08-2025 tot 07-08-2026
Gastarief 434,28 m³ € 0,45924 € 199,44
Distributiesysteembeheer (transport) 365 dagen € 0,50685 € 185,00
Energiebelasting 434,28 m³ € 0,71656 € 311,19
Vaste leveringskosten aug 2025 t/m jul 2026 € 8,99 € 107,88
Subtotaal gas (1/2) € 803,51`);
 const gas2=extractVerifiedCostRows(`Specificatie Gas
Kosten (2/2) 07-08-2026 tot 08-08-2026
Gastarief 1,03 m³ € 0,69004 € 0,71
Distributiesysteembeheer (transport) 1 dagen € 0,52000 € 0,52
Energiebelasting 1,03 m³ € 0,72892 € 0,75
Vaste leveringskosten aug 2026 € 7,99 € 7,99
Subtotaal gas (2/2) € 9,97`);
 assert.equal(electricity1.pdf_cost_subtotal_eur,443.03);
 assert.equal(electricity2.pdf_cost_subtotal_eur,8.28);
 assert.equal(gas1.pdf_cost_subtotal_eur,803.51);
 assert.equal(gas2.pdf_cost_subtotal_eur,9.97);
 assert.deepEqual([electricity1.cost_rows.length,electricity2.cost_rows.length,gas1.cost_rows.length,gas2.cost_rows.length],[6,5,4,4]);
 const a={electricity_total_eur:451.31,gas_total_eur:813.48,observations:[]};
 reconcileCostRows(a,[electricity1,electricity2,gas1,gas2]);
 assert.equal(a.cost_diagnostics.electricity.difference_eur,0);
 assert.equal(a.cost_diagnostics.gas.difference_eur,0);
 assert.equal(a.cost_diagnostics.electricity.invalid,false);
 assert.equal(a.cost_diagnostics.gas.invalid,false);
 assert.equal(a.electricity_supply_costs_eur,60.62);
 assert.equal(a.feed_in_costs_eur,348.74);
 assert.equal(a.network_costs_eur,470.38);
 assert.equal(a.electricity_tax_eur,88.89);
 assert.equal(a.tax_reduction_eur,-633.19);
 assert.equal(a.fixed_electricity_costs_eur,115.87);
 assert.equal(a.gas_supply_costs_eur,200.15);
 assert.equal(a.gas_network_costs_eur,185.52);
 assert.equal(a.gas_tax_eur,311.94);
 assert.equal(a.fixed_gas_costs_eur,115.87);
});
test("does not trust PDF cost rows when their printed subtotal does not reconcile",()=>{
 const result=extractVerifiedCostRows(`Specificatie Gas
Kosten (1/2) 07-08-2025 tot 07-08-2026
Gastarief 100 m³ € 0,50 € 50,00
Subtotaal gas (1/2) € 51,00`);
 assert.equal(result,null);
});
test("does not merge AI retry rows into PDF-subtotal-verified rows",()=>{
 const original={page_type:"gas_costs",pdf_cost_rows_verified:true,cost_rows:[row("gas","supply",50)]};
 const retry={page_type:"gas_costs",cost_rows:[row("gas","supply",51)]};
 assert.deepEqual(combineRetryRows(original,retry),original);
});

test("page endpoint applies verified PDF cost evidence over AI extraction",async()=>{
 const pageText=`Specificatie Elektriciteit
Kosten (1/2) 07-08-2025 tot 07-08-2026
Elektriciteit normaal/enkel tarief 765 kWh € 0,07924 € 60,62
Terugleverkosten 365 dagen € 0,95 € 348,04
Distributiesysteembeheer (transport) 365 dagen € 1,28512 € 469,07
Energiebelasting 765 kWh € 0,11620 € 88,89
Vermindering energiebelasting 365 dagen € -1,73005 € -631,47
Vaste leveringskosten aug 2025 t/m jul 2026 € 8,99 € 107,88
Subtotaal elektriciteit (1/2) € 443,03`;
 const response=await worker.fetch(new Request("https://example.test/api/analyze-energy",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({mode:"page",pages:["data:image/jpeg;base64,AA=="],pageTexts:[pageText]})}),{RATE_LIMITER:{limit:async()=>({success:true})},AI:{run:async()=>({response:JSON.stringify({page_type:"other",cost_rows:[]})})}});
 assert.equal(response.status,200);
 const payload=await response.json();const page=JSON.parse(payload.pageResult);
 assert.equal(page.page_type,"electricity_costs");assert.equal(page.pdf_cost_rows_verified,true);
 assert.equal(page.pdf_cost_subtotal_eur,443.03);assert.equal(page.cost_rows.length,6);
});
test("page endpoint classifies meter pages from narrow PDF date evidence",async()=>{
 const pageText="Specificatie Gas\\nStartdatum 07-08-2025 Einddatum 10-04-2026\\nStartdatum 10-04-2026 Einddatum 08-08-2026";
 const response=await worker.fetch(new Request("https://example.test/api/analyze-energy",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({mode:"page",pages:["data:image/jpeg;base64,AA=="],pageTexts:[pageText]})}),{RATE_LIMITER:{limit:async()=>({success:true})},AI:{run:async()=>({response:JSON.stringify({page_type:"gas_costs"})})}});
 assert.equal(response.status,200);
 const payload=await response.json();const page=JSON.parse(payload.pageResult);
 assert.equal(page.page_type,"meter_readings");
 assert.equal(page.meter_period_ranges.length,2);
});

test("public frontend inline scripts have valid JavaScript syntax",()=>{
 const html=readFileSync(new URL("../public/index.html",import.meta.url),"utf8");
 const scripts=[...html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/gi)].map(match=>match[1]).filter(code=>code.trim());
 assert.ok(scripts.length>0);
 for(const script of scripts) new vm.Script(script);
});

test("full Budget Thuis nine-page merge preserves totals, derives period and reconciles every cost page",async()=>{
 const p1="07-08-2025 tot 07-08-2026",p2="07-08-2026 tot 08-08-2026";
 const page=(commodity,period,items)=>({page_type:commodity==="gas"?"gas_costs":"electricity_costs",...extractVerifiedCostRows(
  (commodity==="gas"?"Specificatie Gas\\n":"Specificatie Elektriciteit\\n")+
  "Kosten "+period+"\\n"+
  items.map(([kind,label,amount])=>label+" € "+String(amount.toFixed(2)).replace(".",",")).join("\\n")+
  "\\nSubtotaal "+(commodity==="gas"?"gas":"elektriciteit")+" (1/2) € "+items.reduce((a,x)=>a+x[2],0).toFixed(2).replace(".",",")
 )});
 const summary={page_type:"summary",supplier:"Budget Thuis",electricity_import_kwh:3656,electricity_feed_in_kwh:2891,electricity_net_kwh:765,gas_m3:435.31,electricity_total_eur:451.31,gas_total_eur:813.48,total_energy_costs_eur:1264.79,advances_paid_eur:2210,discount_eur:200,refund_or_amount_due_eur:1145.21,settlement_direction:"refund"};
 const elec1=extractVerifiedCostRows(`Specificatie Elektriciteit
Kosten (1/2) 07-08-2025 tot 07-08-2026
Elektriciteit normaal/enkel tarief 765 kWh € 0,07924 € 60,62
Terugleverkosten 365 dagen € 0,95 € 348,04
Distributiesysteembeheer (transport) 365 dagen € 1,28512 € 469,07
Energiebelasting 765 kWh € 0,11620 € 88,89
Vermindering energiebelasting 365 dagen € -1,73005 € -631,47
Vaste leveringskosten aug 2025 t/m jul 2026 € 8,99 € 107,88
Subtotaal elektriciteit (1/2) € 443,03`);
 const elec2=extractVerifiedCostRows(`Specificatie Elektriciteit
Kosten (2/2) 07-08-2026 tot 08-08-2026
Terugleverkosten 1 dagen € 0,70 € 0,70
Distributiesysteembeheer (transport) 1 dagen € 1,31000 € 1,31
Energiebelasting 0 kWh € 0,00000 € 0,00
Vermindering energiebelasting 1 dagen € -1,72000 € -1,72
Vaste leveringskosten aug 2026 € 7,99 € 7,99
Subtotaal elektriciteit (2/2) € 8,28`);
 const gas1=extractVerifiedCostRows(`Specificatie Gas
Kosten (1/2) 07-08-2025 tot 07-08-2026
Gastarief 434,28 m³ € 0,45924 € 199,44
Distributiesysteembeheer (transport) 365 dagen € 0,50685 € 185,00
Energiebelasting 434,28 m³ € 0,71656 € 311,19
Vaste leveringskosten aug 2025 t/m jul 2026 € 8,99 € 107,88
Subtotaal gas (1/2) € 803,51`);
 const gas2=extractVerifiedCostRows(`Specificatie Gas
Kosten (2/2) 07-08-2026 tot 08-08-2026
Gastarief 1,03 m³ € 0,69004 € 0,71
Distributiesysteembeheer (transport) 1 dagen € 0,52000 € 0,52
Energiebelasting 1,03 m³ € 0,72892 € 0,75
Vaste leveringskosten aug 2026 € 7,99 € 7,99
Subtotaal gas (2/2) € 9,97`);
 const tariff=(commodity,period,supply,tax)=>[
  {commodity,period,label:commodity==="gas"?"Gastarief":"Elektriciteit normaal/enkel tarief",supply,tax:null,vat_included:true,unit:commodity==="gas"?"m³":"kWh",basis:"per_unit"},
  ...(tax===null?[]:[{commodity,period,label:"Energiebelasting",supply:null,tax,vat_included:true,unit:commodity==="gas"?"m³":"kWh",basis:"per_unit"}])
 ];
 elec1.tariff_rows=tariff("electricity",p1,0.07924,0.11620);
 gas1.tariff_rows=tariff("gas",p1,0.45924,0.71656);
 gas2.tariff_rows=tariff("gas",p2,0.69004,0.72892);
 const pages=[summary,
  {page_type:"meter_readings",meter_period_ranges:[{start:"07-08-2025",end:"10-04-2026"},{start:"10-04-2026",end:"08-08-2026"}]},
  {page_type:"meter_readings",meter_period_ranges:[{start:"07-08-2025",end:"10-04-2026"},{start:"10-04-2026",end:"08-08-2026"}]},
  elec1,elec2,gas1,gas2,{page_type:"other"},{page_type:"other"}
 ];
 const response=await worker.fetch(new Request("https://example.test/api/analyze-energy",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({mode:"merge",results:pages.map(p=>JSON.stringify(p))})}),{RATE_LIMITER:{limit:async()=>({success:true})},AI:{run:async()=>{throw Error("unexpected AI call");}}});
 assert.equal(response.status,200);
 const {analysis}=await response.json();
 assert.equal(analysis.billing_period,"07-08-2025 tot 08-08-2026");
 assert.equal(analysis.electricity_total_eur,451.31);assert.equal(analysis.gas_total_eur,813.48);
 assert.equal(analysis.total_energy_costs_eur,1264.79);
 assert.equal(analysis.electricity_supply_costs_eur,60.62);
 assert.equal(analysis.feed_in_costs_eur,348.74);
 assert.equal(analysis.network_costs_eur,470.38);
 assert.equal(analysis.electricity_tax_eur,88.89);
 assert.equal(analysis.tax_reduction_eur,-633.19);
 assert.equal(analysis.fixed_electricity_costs_eur,115.87);
 assert.equal(analysis.gas_supply_costs_eur,200.15);
 assert.equal(analysis.gas_network_costs_eur,185.52);
 assert.equal(analysis.gas_tax_eur,311.94);
 assert.equal(analysis.fixed_gas_costs_eur,115.87);
 assert.equal(analysis.electricity_rate_eur_kwh,0.07924);
 assert.equal(analysis.gas_rate_eur_m3,null);
 assert.equal(analysis.refund_or_amount_due_eur,1145.21);
 assert.ok(!analysis.observations.some(x=>x.includes("eindafrekening sluit niet aan")));
});
