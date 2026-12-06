import test from "node:test";
import {readFileSync} from "node:fs";
import vm from "node:vm";
import assert from "node:assert/strict";
import worker,{mergeSourceFields,combineRetryFields,combineRetryRows,reconcileCostRows,extractMeterPeriodRanges,extractVerifiedCostRows,readAdvanceEvidence,mergeTariffEvidence,extractCostPageEvidence} from "../src/index.js";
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


test("retry deduplicates equivalent fixed-cost aliases from the same page only",()=>{
 const original=samplePages()[2];
 delete original.pdf_cost_rows_verified;
 const fixed=original.cost_rows.find(r=>r.kind==="fixed");
 const retry={page_type:"gas_costs",cost_rows:[{...fixed,label:"Vastrecht gas"}]};
 const merged=combineRetryRows(original,retry);
 assert.equal(merged.cost_rows.length,4);
 const a={gas_total_eur:639.5};reconcileCostRows(a,[merged,samplePages()[3]]);
 assert.equal(a.fixed_gas_costs_eur,130);
 assert.equal(a.cost_diagnostics.gas.difference_eur,0);
 const changed=combineRetryRows(original,{page_type:"gas_costs",cost_rows:[{...fixed,label:"Vastrecht gas",amount:121}]});
 assert.equal(changed.cost_rows.length,4);assert.equal(changed.cost_conflict,true);
});
test("alternate PDF layouts recover a complete table when the initial layout is incomplete",()=>{
 const full=sampleTexts[3],partial=full.replace("€ 0,80000 € 1,60","€ 1,60");
 const p=extractVerifiedCostRows(partial+"\n---PDF-LAYOUT---\n"+full);
 assert.ok(p.pdf_cost_rows_verified);
 assert.equal(p.tariff_rows.find(r=>r.supply!==null).supply,0.8);
 assert.equal(p.cost_rows.length,4);
});
test("repeated tariff with missing VAT is shown once; conflicting rates are withheld",()=>{
 const rate={commodity:"gas",period:p1,label:"Gastarief",unit:"m³",basis:"per_unit",supply:0.5,tax:null,vat_included:true};
 assert.deepEqual(mergeTariffEvidence([{...rate,vat_included:null},rate]),[rate]);
 assert.deepEqual(mergeTariffEvidence([rate,{...rate,supply:0.7}]),[]);
 assert.equal(mergeTariffEvidence([rate,{...rate,period:p2,supply:0.8}]).length,2);
});
test("full PDF evidence merge recovers two gas periods and independent advances",async()=>{
 const pages=samplePages();
 const source={...invoiceSummary,advances_paid_eur:null};
 const advances={page_type:"other",pdf_advance_amounts:readAdvanceEvidence("In mindering gebrachte termijnbedragen € -1.300,00")};
 const response=await call({mode:"merge",results:[source,advances,...pages].map(p=>JSON.stringify(p))});
 assert.equal(response.status,200);const {analysis}=await response.json();
 assertCosts(analysis);assert.equal(analysis.advances_paid_eur,1300);
 assert.equal(analysis.gas_rate_eur_m3_status,"multiple");
 assert.equal(analysis.tariff_rows.filter(r=>r.commodity==="gas"&&r.supply!==null).length,2);
});

test("PDF table heading and date override a wrong AI page type and row periods",async()=>{
 const evidence="Specificatie Gas\nKosten (2/2)\n07-08-2026 tot 08-08-2026\nGastarief 1,03 m³ € 0,69004 € 0,71\nSubtotaal gas (2/2) € 9,97";
 assert.deepEqual(extractCostPageEvidence(evidence),{page_type:"gas_costs",period:"07-08-2026 tot 08-08-2026"});
 const response=await call({mode:"page",pages:["data:image/jpeg;base64,AA=="],pageTexts:[evidence]},async()=>({response:JSON.stringify({
  page_type:"other",period:"07-08-2025 tot 07-08-2026",
  cost_rows:[{commodity:"gas",kind:"supply",label:"Gastarief",amount:0.71,period:"07-08-2025 tot 07-08-2026"}],
  tariff_rows:[{commodity:"gas",label:"Gastarief",supply:0.69004,tax:null,unit:"m³",basis:"per_unit",period:"07-08-2025 tot 07-08-2026"}]
 })}));
 assert.equal(response.status,200);const parsed=JSON.parse((await response.json()).pageResult);
 assert.equal(parsed.page_type,"gas_costs");
 assert.equal(parsed.cost_rows[0].period,"07-08-2026 tot 08-08-2026");
 assert.equal(parsed.tariff_rows[0].period,"07-08-2026 tot 08-08-2026");
});
test("VAT specification page cannot contribute detail cost rows",async()=>{
 const response=await call({mode:"page",pages:["data:image/jpeg;base64,AA=="],pageTexts:["Btw-specificatie voor ondernemers\nBelaste leveringskosten € 1.045,28"]},async()=>({response:JSON.stringify({page_type:"gas_costs",cost_rows:[row("gas","fixed",107.88)]})}));
 const parsed=JSON.parse((await response.json()).pageResult);
 assert.equal(parsed.page_type,"other");assert.deepEqual(parsed.cost_rows,[]);
});
test("reconciliation ignores non-cost pages and normalizes fixed charge aliases",()=>{
 const a={gas_total_eur:813.48,observations:[]};
 const first="07-08-2025 tot 07-08-2026",second="07-08-2026 tot 08-08-2026";
 const p1={page_type:"gas_costs",cost_rows:[
  row("gas","supply",199.44,"Gastarief",first),row("gas","network",185,"Distributiesysteembeheer (transport)",first),
  row("gas","tax",311.19,"Energiebelasting",first),row("gas","fixed",107.88,"Vaste leveringskosten aug 2025 t/m jul 2026",first)
 ]};
 const p2={page_type:"gas_costs",cost_rows:[
  row("gas","supply",0.71,"Gastarief",second),row("gas","network",0.52,"Distributiesysteembeheer (transport)",second),
  row("gas","tax",0.75,"Energiebelasting",second),row("gas","fixed",7.99,"Vaste leveringskosten aug 2026",second)
 ]};
 const duplicate={page_type:"gas_costs",cost_rows:[row("gas","fixed",107.88,"Vaste leveringskosten",first)]};
 const unrelated={page_type:"other",cost_rows:[row("gas","fixed",107.88,"Vaste leveringskosten",first)]};
 reconcileCostRows(a,[p1,p2,duplicate,unrelated]);
 assert.equal(a.cost_diagnostics.gas.difference_eur,0);
 assert.equal(a.cost_diagnostics.gas.rows,9);
 assert.equal(a.cost_diagnostics.gas.unique_rows,8);
 assert.equal(a.fixed_gas_costs_eur,115.87);
});
test("retry chooses one coherent row set instead of appending the second read",()=>{
 const period="01-01-2025 tot 31-12-2025";
 const first={page_type:"gas_costs",cost_rows:[row("gas","supply",199.44,"Gastarief",period),row("gas","fixed",107.88,"Vaste leveringskosten aug 2025",period)]};
 const retry={page_type:"gas_costs",cost_rows:[row("gas","supply",199.44,"Gastarief",period),row("gas","fixed",107.88,"Vaste leveringskosten",period)]};
 const merged=combineRetryRows(first,retry);
 assert.equal(merged.cost_rows.length,2);
});

test("Budget Thuis two-period arithmetic reconciles exactly without duplicated page rows",()=>{
 const a={electricity_total_eur:451.31,gas_total_eur:813.48,observations:[]};
 const e1="07-08-2025 tot 07-08-2026",e2="07-08-2026 tot 08-08-2026";
 const g1=e1,g2=e2;
 const pages=[
  {page_type:"electricity_costs",cost_rows:[
   row("electricity","supply",60.62,"Elektriciteit normaal/enkel tarief",e1),
   row("electricity","feed_in",348.04,"Terugleverkosten",e1),
   row("electricity","network",469.07,"Distributiesysteembeheer (transport)",e1),
   row("electricity","tax",88.89,"Energiebelasting",e1),
   row("electricity","reduction",-631.47,"Vermindering energiebelasting",e1),
   row("electricity","fixed",107.88,"Vaste leveringskosten aug 2025 t/m jul 2026",e1)
  ],tariff_rows:[
   {commodity:"electricity",period:e1,label:"Elektriciteit normaal/enkel tarief",supply:0.07924,tax:null,vat_included:true,unit:"kWh",basis:"per_unit"},
   {commodity:"electricity",period:e1,label:"Energiebelasting",supply:null,tax:0.1162,vat_included:true,unit:"kWh",basis:"per_unit"}
  ]},
  {page_type:"electricity_costs",cost_rows:[
   row("electricity","feed_in",0.70,"Terugleverkosten",e2),
   row("electricity","network",1.31,"Distributiesysteembeheer (transport)",e2),
   row("electricity","tax",0,"Energiebelasting",e2),
   row("electricity","reduction",-1.72,"Vermindering energiebelasting",e2),
   row("electricity","fixed",7.99,"Vaste leveringskosten aug 2026",e2)
  ],tariff_rows:[
   {commodity:"electricity",period:e2,label:"Energiebelasting",supply:null,tax:0,vat_included:true,unit:"kWh",basis:"per_unit"}
  ]},
  {page_type:"gas_costs",cost_rows:[
   row("gas","supply",199.44,"Gastarief",g1),
   row("gas","network",185,"Distributiesysteembeheer (transport)",g1),
   row("gas","tax",311.19,"Energiebelasting",g1),
   row("gas","fixed",107.88,"Vaste leveringskosten aug 2025 t/m jul 2026",g1)
  ],tariff_rows:[
   {commodity:"gas",period:g1,label:"Gastarief",supply:0.45924,tax:null,vat_included:true,unit:"m³",basis:"per_unit"},
   {commodity:"gas",period:g1,label:"Energiebelasting",supply:null,tax:0.71656,vat_included:true,unit:"m³",basis:"per_unit"}
  ]},
  {page_type:"gas_costs",cost_rows:[
   row("gas","supply",0.71,"Gastarief",g2),
   row("gas","network",0.52,"Distributiesysteembeheer (transport)",g2),
   row("gas","tax",0.75,"Energiebelasting",g2),
   row("gas","fixed",7.99,"Vaste leveringskosten aug 2026",g2)
  ],tariff_rows:[
   {commodity:"gas",period:g2,label:"Gastarief",supply:0.69004,tax:null,vat_included:true,unit:"m³",basis:"per_unit"},
   {commodity:"gas",period:g2,label:"Energiebelasting",supply:null,tax:0.72892,vat_included:true,unit:"m³",basis:"per_unit"}
  ]}
 ];
 const merged=mergeSourceFields(pages);
 a.tariff_rows=mergeTariffEvidence(pages.flatMap(p=>p.tariff_rows||[]));
 reconcileCostRows(a,pages);
 assert.equal(a.cost_diagnostics.electricity.difference_eur,0);
 assert.equal(a.cost_diagnostics.gas.difference_eur,0);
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
 assert.equal(merged.gas_rate_eur_m3_status,"multiple");
 assert.equal(a.tariff_rows.filter(r=>r.commodity==="gas"&&r.supply!==null).length,2);
});

test("Budget Thuis original four cost pages reconcile from PDF subtotals and ignore an AI duplicate",async()=>{
 const budgetPages=[
  [
   "Specificatie Elektriciteit","Kosten (1/2)","07-08-2025 tot 07-08-2026",
   "(Gemiddeld)","tarief incl.","btw","Type contract Hoeveelheid btw Bedrag",
   "Elektriciteit normaal/enkel tarief 765 kWh € 0,07924 € 60,62",
   "Terugleverkosten 365 dagen € 0,95 € 348,04",
   "Distributiesysteembeheer (transport) 365 dagen € 1,28512 € 469,07",
   "Energiebelasting 765 kWh € 0,11620 € 88,89",
   "Vermindering energiebelasting 365 dagen € -1,73005 € -631,47",
   "Vaste leveringskosten € 8,99 € 107,88",
   "Subtotaal elektriciteit (1/2) € 443,03"
  ].join("\n"),
  [
   "Specificatie Elektriciteit","Kosten (2/2)","07-08-2026 tot 08-08-2026",
   "(Gemiddeld)","tarief incl.","btw","Type contract Hoeveelheid btw Bedrag",
   "Terugleverkosten Budget Energie Variabel 1 dagen € 0,70 € 0,70",
   "Distributiesysteembeheer (transport) Budget Energie Variabel 1 dagen € 1,31000 € 1,31",
   "Energiebelasting Budget Energie Variabel 0 kWh € 0,00000 € 0,00",
   "Vermindering energiebelasting Budget Energie Variabel 1 dagen € -1,72000 € -1,72",
   "Vaste leveringskosten Budget Energie Variabel aug 2026 € 7,99 € 7,99",
   "Subtotaal elektriciteit (2/2) € 8,28"
  ].join("\n"),
  [
   "Specificatie Gas","Kosten (1/2)","07-08-2025 tot 07-08-2026",
   "(Gemiddeld)","tarief incl.","btw","Type contract Hoeveelheid btw Bedrag",
   "Gastarief 434,28 m³ € 0,45924 € 199,44",
   "Distributiesysteembeheer (transport) 365 dagen € 0,50685 € 185,00",
   "Energiebelasting 434,28 m³ € 0,71656 € 311,19",
   "Vaste leveringskosten € 8,99 € 107,88",
   "Subtotaal gas (1/2) € 803,51"
  ].join("\n"),
  [
   "Specificatie Gas","Kosten (2/2)","07-08-2026 tot 08-08-2026",
   "(Gemiddeld)","tarief incl.","btw","Type contract Hoeveelheid btw Bedrag",
   "Gastarief Budget Energie Variabel 1,03 m³ € 0,69004 € 0,71",
   "Distributiesysteembeheer (transport) Budget Energie Variabel 1 dagen € 0,52000 € 0,52",
   "Energiebelasting Budget Energie Variabel 1,03 m³ € 0,72892 € 0,75",
   "Vaste leveringskosten Budget Energie Variabel aug 2026 € 7,99 € 7,99",
   "Subtotaal gas (2/2) € 9,97"
  ].join("\n")
 ];
 const parsed=[];
 for(const pageText of budgetPages){
  const response=await call({mode:"page",pages:["data:image/jpeg;base64,AA=="],pageTexts:[pageText]},async()=>{throw Error("AI should not run when the PDF cost subtotal verifies");});
  assert.equal(response.status,200);
  const page=JSON.parse((await response.json()).pageResult);
  assert.equal(page.pdf_cost_rows_verified,true);
  parsed.push(page);
 }
 const summary={page_type:"summary",supplier:"Budget Thuis",billing_period:"07-08-2025 tot 08-08-2026",
  electricity_import_kwh:3656,electricity_feed_in_kwh:2891,electricity_net_kwh:765,gas_m3:435.31,
  electricity_total_eur:451.31,gas_total_eur:813.48,total_energy_costs_eur:1264.79,
  advances_paid_eur:2210,discount_eur:200,refund_or_amount_due_eur:1145.21,settlement_direction:"refund"};
 const duplicate={page_type:"gas_costs",cost_rows:[row("gas","fixed",107.88,"Vaste leveringskosten","01-01-2025 tot 31-12-2025")]};
 const merged=await call({mode:"merge",results:[...parsed.map(p=>JSON.stringify(p)),JSON.stringify(duplicate),JSON.stringify(summary)]});
 assert.equal(merged.status,200);
 const {analysis}=await merged.json();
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
 assert.equal(analysis.cost_diagnostics.electricity.difference_eur,0);
 assert.equal(analysis.cost_diagnostics.gas.difference_eur,0);
 assert.equal(analysis.cost_diagnostics.gas.rows,8);
 assert.equal(analysis.cost_diagnostics.gas.used_pdf_verified_pages,true);
 assert.equal(analysis.refund_or_amount_due_eur,1145.21);
 assert.equal(analysis.gas_rate_eur_m3_status,"multiple");
});


test("verified PDF rounding keeps detail costs but rejects larger or unverified differences",()=>{
 const page={page_type:"gas_costs",pdf_cost_rows_verified:true,pdf_cost_subtotal_eur:80,cost_rows:[row("gas","supply",60),row("gas","network",20)]};
 for(const [total,verified,expected] of [[80.01,true,20],[80.02,true,20],[80.03,true,null],[80.01,false,null]]){
  const a={gas_total_eur:total};
  reconcileCostRows(a,[{...page,pdf_cost_rows_verified:verified}]);
  assert.equal(a.gas_network_costs_eur,expected);
 }
});


test("recovers annual totals only from complete verified periods",()=>{
 const period="07-08-2024 tot 07-08-2025";
 const make=(commodity,range,amount)=>({page_type:commodity+"_costs",period:range,pdf_cost_rows_verified:true,pdf_cost_subtotal_eur:amount,cost_rows:[{commodity,kind:"supply",label:"Leveringskosten",period:range,amount}]});
 const s={page_type:"summary",billing_period:period};
 const a=make("electricity","07-08-2024 tot 01-01-2025",100),b=make("electricity","01-01-2025 tot 07-08-2025",200),g=make("gas",period,400);
 const merged=mergeSourceFields([s,a,b,g]);
 assert.equal(merged.electricity_total_eur,300);assert.equal(merged.gas_total_eur,400);assert.equal(merged.total_energy_costs_eur,700);
 assert.equal(mergeSourceFields([s,a,g]).electricity_total_eur,null);
 assert.equal(mergeSourceFields([s,a,{...b,pdf_cost_rows_verified:false},g]).electricity_total_eur,null);
 assert.equal(mergeSourceFields([s,a,b,{...b,pdf_cost_subtotal_eur:201},g]).electricity_total_eur,null);
 assert.equal(mergeSourceFields([{...s,electricity_total_eur:310},a,b,g]).electricity_total_eur,310);
});


test("gas retry does not confuse distinct supply surcharges with the base tariff",()=>{
 const period="07-08-2024 tot 01-01-2025";
 const rows=[row("gas","supply",100,"Enkel",period),row("gas","supply",3,"CO₂ investeringsbijdrage",period),row("gas","supply",5,"Regiotoeslag",period)];
 const page={page_type:"gas_costs",cost_rows:rows};
 assert.equal(combineRetryRows(page,{...page,cost_rows:[...rows].reverse()}).cost_conflict,false);
 assert.equal(combineRetryRows(page,{...page,cost_rows:[{...rows[0],label:"Gastarief",amount:101},...rows.slice(1)]}).cost_conflict,true);
});


test("retry fills missing invoice fields but does not silently replace conflicting readings",()=>{
 const original={page_type:"summary",electricity_import_kwh:1000,gas_m3:300};
 const retried=combineRetryFields(original,{electricity_import_kwh:1100,gas_m3:300,electricity_feed_in_kwh:200},"meter");
 assert.equal(retried.electricity_import_kwh,null);
 assert.equal(retried.gas_m3,300);
 assert.equal(retried.electricity_feed_in_kwh,200);
 const merged=mergeSourceFields([retried]);
 assert.equal(merged.electricity_import_kwh,null);
 assert.ok(merged.observations.includes("Tegenstrijdige bronwaarden voor electricity_import_kwh."));
});
test("conflicting retry settlement is unknown unless explicit PDF advance evidence resolves it",()=>{
 const p=combineRetryFields({page_type:"summary",advances_paid_eur:1000},{advances_paid_eur:1200},"settlement");
 assert.equal(mergeSourceFields([p]).advances_paid_eur,null);
 assert.equal(mergeSourceFields([{...p,pdf_advance_amounts:[1000]}]).advances_paid_eur,1000);
});


test("mixed combined meter headings and unlabelled sections stay unclassified",()=>{
 const combined=extractMeterPeriodRanges("Meterstanden elektriciteit en gas\nStartdatum 01-01-2024 Einddatum 31-12-2024");
 assert.deepEqual(combined,[{start:"01-01-2024",end:"31-12-2024"}]);
 const unlabelled=extractMeterPeriodRanges("Meterstanden\nStartdatum 01-01-2024 Einddatum 31-12-2024");
 assert.deepEqual(unlabelled,[{start:"01-01-2024",end:"31-12-2024"}]);
 assert.deepEqual(extractMeterPeriodRanges("Meterstanden gas\nStartdatum 31-12-2024 Einddatum 01-01-2024"),[]);
});


test("frontend never reconstructs an unknown invoice total from component totals",()=>{
 const html=readFileSync(new URL("../public/index.html",import.meta.url),"utf8");
 const start=html.indexOf("function renderAnalysis(data)");
 const end=html.indexOf("const metrics=",start);
 assert.ok(start>=0&&end>start);
 const prepare=Function("data",html.slice(start+"function renderAnalysis(data){".length,end)+";return data;");
 const a=prepare({total_energy_costs_eur:null,electricity_total_eur:100,gas_total_eur:200,observations:["Tegenstrijdige bronwaarden voor total_energy_costs_eur."]});
 assert.equal(a.total_energy_costs_eur,null);
 assert.equal(prepare({total_energy_costs_eur:300}).total_energy_costs_eur,300);
});


test("cost projection does not fall back to a partial page period when billing period is unknown",()=>{
 const html=readFileSync(new URL("../public/index.html",import.meta.url),"utf8");
 const start=html.indexOf("function periodCostProjection(data)");
 const end=html.indexOf("function costProjectionRows(data)",start);
 assert.ok(start>=0&&end>start);
 const project=Function(html.slice(start,end)+";return periodCostProjection;")();
 const period="01-01-2024 tot 01-01-2025";
 assert.equal(project({billing_period:null,period}),null);
 assert.equal(project({billing_period:"",period}),null);
 assert.equal(project({billing_period:"31-02-2024 tot 01-01-2025",period}),null);
 assert.equal(project({billing_period:period}).days,366);
 assert.equal(project({period}).days,366);
});
