import {normalizeInvoicePeriod} from './period-overview.js';

// Read electricity meter periods independently of whether the cost table can be reconciled.
export function readPeriodMeterData(text){
 if(typeof text!=="string"||text.length>30000)return null;
 const found=[];
 for(const layout of [...new Set(text.split("\n---PDF-LAYOUT---\n"))].slice(0,4)){
  const lines=layout.split(/\r?\n/).map(x=>x.replace(/\s+/g," ").trim()).filter(Boolean);
  const periods=[...new Set(lines.map(x=>x.match(/^Periode\s+\d+\s+(.+)$/i)).filter(Boolean).map(m=>normalizeInvoicePeriod(m[1])).filter(Boolean))];
  if(periods.length!==1||!lines.some(x=>/^Telwerk\s+Beginstand\s+Eindstand\s+Verbruik$/i.test(x)))continue;
  // A single-rate meter has an explicit Enkel import and feed-in register.
  // Never treat a missing feed-in register or a missing dual-rate row as zero.
  const meterRows=lines.map(x=>x.match(/^(Normaal|Dal|Enkel)(\s*\(teruglevering\))?\s+([\d.]+)\s+([\d.]+)\s+([−-]?[\d.]+)\s*kWh$/i)).filter(Boolean);
  const asInt=x=>Number(x.replace(/\./g,"").replace("−","-"));
  const keys=new Set(meterRows.map(m=>m[1].toLowerCase()+Boolean(m[2])));
  const dual=["normaalfalse","normaaltrue","dalfalse","daltrue"];
  const single=["enkelfalse","enkeltrue"];
  const complete=[dual,single].some(expected=>meterRows.length===expected.length&&keys.size===expected.length&&expected.every(k=>keys.has(k)));
  if(!complete||!meterRows.every(m=>[m[3],m[4],m[5]].every(x=>Number.isSafeInteger(asInt(x)))&&asInt(m[4])-asInt(m[3])===Math.abs(asInt(m[5]))&&(m[2]?asInt(m[5])<=0:asInt(m[5])>=0)))continue;
  found.push({period:periods[0],period_meter:{period:periods[0],import_kwh:meterRows.filter(m=>!m[2]).reduce((n,m)=>n+asInt(m[5]),0),feed_kwh:meterRows.filter(m=>m[2]).reduce((n,m)=>n+Math.abs(asInt(m[5])),0)},period_meter_verified:true});
 }
 const unique=[...new Map(found.map(x=>[JSON.stringify(x),x])).values()];
 return unique.length===1?unique[0]:null;
}

// Read explicitly labelled dual-VAT cost tables. Do not mix subtotal or
// VAT-only columns into the itemized amounts.
export function readPeriodCostTable(text){
 if(typeof text!=='string'||text.length>30000)return null;
 const found=[];
 const rawLayouts=[...new Set(text.split("\n---PDF-LAYOUT---\n"))].slice(0,4);
 const mergedLayout=[...new Set(rawLayouts.flatMap(layout=>layout.split(/\r?\n/).map(x=>x.replace(/\s+/g," ").trim()).filter(Boolean)))].join("\n");
 // PDF.js can split one table differently at each coordinate tolerance.
 // Subtotal reconciliation rejects any conflicting OCR rows in this union.
 for(const layout of [mergedLayout,...rawLayouts]){
  const lines=layout.split(/\r?\n/).map(x=>x.replace(/\s+/g,' ').trim()).filter(Boolean);
  const periods=[...new Set(lines.map(x=>x.match(/^Periode\s+\d+\s+(.+)$/i)).filter(Boolean).map(m=>normalizeInvoicePeriod(m[1])).filter(Boolean))];
  if(periods.length!==1)continue;
  const period=periods[0];
  const header=lines.findIndex(x=>/^Omschrijving\b/i.test(x));
  if(header<0)continue;
  // OCR on photographed invoices often misreads "excl./incl. btw" or splits
  // the header across lines. The two Bedrag columns are the important signal:
  // the final amount on every cost row is the amount including VAT.
  const headerBlock=lines.slice(header,Math.min(lines.length,header+8)).join(' ');
  const headerHasAmounts=(headerBlock.match(/bedrag/gi)||[]).length>=2;
  if(!/\bAantal\b/i.test(headerBlock)||!/Prijs/i.test(headerBlock)||!headerHasAmounts||!/bedrag.{0,14}in/i.test(headerBlock))continue;
  const totalMatches=lines.map((line,index)=>({line,index,match:line.match(/^=?\s*Totaal\s+(gas|elektriciteit)\b/i)})).filter(x=>x.match);
  if(totalMatches.length!==1)continue;
  const totalLine=totalMatches[0].line,totalIndex=totalMatches[0].index;
  const commodity=totalMatches[0].match[1].toLowerCase()==='gas'?'gas':'electricity';
  const unit=commodity==='gas'?'m³':'kWh';
  const currency=line=>[...line.matchAll(/€\s*([−-]?\s*(?:\d{1,3}(?:[.\s]\d{3})+|\d+)[,.]\d{2,6})(?!\d)/g)].map(m=>{
   const raw=m[1].replace(/\s/g,'').replace(/−/g,'-');
   const value=Number(raw.includes(',')?raw.replace(/\./g,'').replace(',','.'):raw);
   return {raw,value};
  });
  const rows=[],tariffs=[];
  let exclusiveCents=0;
  let returning=false,bad=false;
  for(let i=header+1;i<totalIndex;i++){
   let line=lines[i];
   if(/^Levering\s+(?:elektriciteit|gas)\b/i.test(line)){returning=false;continue;}
   if(/^Teruglevering\s+elektriciteit\b/i.test(line)){returning=true;continue;}
   if(/^\+?\s*Totaal\s+(?:levering|teruglevering|overheidsheffingen)\b/i.test(line))continue;
   if(/^Opslag Duurzame Energie en\b/i.test(line)&&/^Klimaattransitie\b/i.test(lines[i+1]||'')){
    line+=' '+lines[++i];
   }
   const patterns=[
    [/^Vaste terugleverings?kosten\b/i,'feed_in'],
    [/^(?:Terugleververgoeding|Vergoeding\s+(?:voor\s+)?teruglevering)\b/i,'feed_in_credit'],
    [/^(?:Vermindering energiebelasting|Heffingskorting energiebelasting|Belastingvermindering energiebelasting|Teruggave energiebelasting)\b/i,'reduction'],
    [/^\+?\s*Netbeheerkosten\b/i,'network'],
    [/^Vaste leveringskosten\b/i,'fixed'],
    [/^Energiebelasting\b/i,'tax'],
    [/^Opslag Duurzame Energie en\b/i,'tax'],
    [/^CO[\s,.;:₂2Ű\u0000-\u001f-]*investeringsbijdrage\b/i,'supply'],
    [/^Regiotoeslag\b/i,'supply'],
    [/^Enkel\b/i,returning?'feed_in_credit':'supply']
   ];
   const match=patterns.map(([pattern,kind])=>({label:line.match(pattern)?.[0],kind})).find(x=>x.label);
   if(!match)continue;
   const amounts=currency(line);
   if(!amounts.length||!amounts.every(x=>Number.isFinite(x.value))){bad=true;break;}
   // Prefer the last currency value: the invoice's final column is Bedrag incl. btw.
   const amount=amounts.at(-1).value;
   // On a dual-VAT table a single surviving monetary column is ambiguous.
   if(amounts.length<2||amounts.length>4||!amounts.slice(-2).every(x=>/[,.]\d{2}$/.test(x.raw))){bad=true;break;}
   if((match.kind==='reduction'||match.kind==='feed_in_credit')&&amount>0){bad=true;break;}
   const label=match.kind==='feed_in_credit'?'Terugleververgoeding':match.label.replace(/^\+\s*/,'').replace(/^CO.*investeringsbijdrage$/i,'CO₂ investeringsbijdrage');
   exclusiveCents+=Math.round(amounts.at(-2).value*100);
   rows.push({commodity,kind:match.kind,label,period,amount});
   const isBase=match.kind==='supply'&&/^Enkel\b/i.test(match.label);
   const isTax=match.kind==='tax'&&/^Energiebelasting\b/i.test(match.label);
   const unitPattern=commodity==='gas'?/\d[\d.,]*\s*m\s*(?:³|\^?\s*3|\?)\s*€/i:/\d[\d.,]*\s*kWh\s*€/i;
   // Unit prices are only reliable when all four monetary columns were read.
   if(amounts.length>=4&&(isBase||isTax)&&unitPattern.test(line)&&amounts[1].value>=(commodity==='electricity'&&isBase?-5:0)&&amounts[1].value<=5){
    tariffs.push({commodity,period,label:isBase?'Enkel leveringstarief':'Energiebelasting',unit,basis:'per_unit',supply:isBase?amounts[1].value:null,tax:isTax?amounts[1].value:null,vat_included:true});
   }
  }
  const totalAmounts=currency(totalLine);
  if(bad||!rows.length||!rows.some(r=>r.kind==='supply')||!rows.some(r=>r.kind==='network')||totalAmounts.length!==2)continue;
  const subtotal=totalAmounts.at(-1).value;
  const sum=rows.reduce((n,r)=>n+Math.round(r.amount*100),0);
  if(!Number.isFinite(subtotal)||Math.abs(sum-Math.round(subtotal*100))>2)continue;
  // Both amount columns must reconcile, allowing small per-line VAT rounding differences.
  if(Math.abs(exclusiveCents-Math.round(totalAmounts[0].value*100))>2)continue;
  const page={page_type:commodity+'_costs',period,cost_rows:rows,tariff_rows:mergeTariffsForPeriod(tariffs),pdf_cost_rows_verified:true,pdf_cost_subtotal_eur:subtotal};
  const meterEvidence=commodity==='electricity'?readPeriodMeterData(layout):null;
  if(meterEvidence)Object.assign(page,meterEvidence);
  found.push(page);

 }
 const unique=[...new Map(found.map(x=>[JSON.stringify(x),x])).values()];
 return unique.length===1?unique[0]:null;
}

function mergeTariffsForPeriod(rows){
 const groups=new Map();
 for(const row of rows){
  const key=JSON.stringify([row.commodity,row.period,row.label,row.unit,row.basis]);
  if(!groups.has(key))groups.set(key,[]);
  groups.get(key).push(row);
 }
 const result=[];
 for(const entries of groups.values()){
  const values=new Set(entries.map(x=>x.supply??x.tax));
  if(values.size!==1)continue;
  result.push(entries[0]);
 }
 return result;
}
export function sumCoveredElectricityMeters(pages,billingPeriod){
 const period=normalizeInvoicePeriod(billingPeriod);if(!period)return null;
 const toTime=s=>{const [d,m,y]=s.split('-').map(Number);return Date.UTC(y,m-1,d);};
 const [start,end]=period.split(' tot ').map(toTime),byPeriod=new Map();
 for(const p of pages){
  let records=[];
  if(p?.period_meters_verified===true&&Array.isArray(p.period_meters)){
   records=p.period_meters;
  }else if(p?.period_meter_verified===true&&p.period_meter){
   records=[p.period_meter];
  }else continue;
  for(const m of records){
   const range=normalizeInvoicePeriod(m?.period);
   if(!range||![m.import_kwh,m.feed_kwh].every(v=>Number.isFinite(v)&&v>=0))return null;
   const [a,b]=range.split(' tot ').map(toTime);
   if(!Number.isFinite(a)||!Number.isFinite(b)||b<=a)return null;
   const value={a,b,imp:m.import_kwh,feed:m.feed_kwh};
   if(byPeriod.has(range)&&JSON.stringify(byPeriod.get(range))!==JSON.stringify(value))return null;
   byPeriod.set(range,value);
  }
 }
 const values=[...byPeriod.values()].sort((a,b)=>a.a-b.a);
 if(!values.length||values[0].a!==start||values.at(-1).b!==end||values.some((v,i)=>i>0&&v.a!==values[i-1].b))return null;
 const imp=values.reduce((n,v)=>n+v.imp,0),feed=values.reduce((n,v)=>n+v.feed,0);
 return {electricity_import_kwh:imp,electricity_feed_in_kwh:feed,electricity_net_kwh:imp-feed};
}
