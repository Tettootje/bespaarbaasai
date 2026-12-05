import {normalizeInvoicePeriod} from './period-overview.js';

// Read electricity meter periods independently of whether the cost table can be reconciled.
export function readPeriodMeterData(text){
 if(typeof text!=="string"||text.length>30000)return null;
 const found=[];
 for(const layout of [...new Set(text.split("\\n---PDF-LAYOUT---\\n"))].slice(0,4)){
  const lines=layout.split(/\\r?\\n/).map(x=>x.replace(/\\s+/g," ").trim()).filter(Boolean);
  const periods=[...new Set(lines.map(x=>x.match(/^Periode\\s+\\d+\\s+(.+)$/i)).filter(Boolean).map(m=>normalizeInvoicePeriod(m[1])).filter(Boolean))];
  if(periods.length!==1||!lines.some(x=>/^Telwerk\\s+Beginstand\\s+Eindstand\\s+Verbruik$/i.test(x)))continue;
  const meterRows=lines.map(x=>x.match(/^(Normaal|Dal)(\\s*\\(teruglevering\\))?\\s+([\\d.]+)\\s+([\\d.]+)\\s+([−-]?[\\d.]+)\\s*kWh$/i)).filter(Boolean);
  const asInt=x=>Number(x.replace(/\\./g,"").replace("−","-"));
  const keys=new Set(meterRows.map(m=>m[1].toLowerCase()+Boolean(m[2])));
  if(meterRows.length!==4||keys.size!==4||!meterRows.every(m=>[m[3],m[4],m[5]].every(x=>Number.isFinite(asInt(x)))&&asInt(m[4])-asInt(m[3])===Math.abs(asInt(m[5]))&&(m[2]?asInt(m[5])<=0:asInt(m[5])>=0)))continue;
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
 for(const layout of [...new Set(text.split('\n---PDF-LAYOUT---\n'))].slice(0,4)){
  const lines=layout.split(/\r?\n/).map(x=>x.replace(/\s+/g,' ').trim()).filter(Boolean);
  const periods=[...new Set(lines.map(x=>x.match(/^Periode\s+\d+\s+(.+)$/i)).filter(Boolean).map(m=>normalizeInvoicePeriod(m[1])).filter(Boolean))];
  if(periods.length!==1)continue;
  const period=periods[0];
  const header=lines.findIndex(x=>/^Omschrijving\s+Aantal\s+Prijs\s*excl\.?\s*btw\s+Prijs\s*incl\.?\s*btw\s+Bedrag\s*excl\.?\s*btw\s+Bedrag\s*incl\.?\s*btw$/i.test(x));
  if(header<0)continue;
  const section=lines.slice(header+1);
  const electricity=section.some(x=>/^Levering elektriciteit$/i.test(x)),gas=section.some(x=>/^Levering gas$/i.test(x));
  if(electricity===gas)continue;
  const commodity=gas?'gas':'electricity',unit=gas?'m³':'kWh';
  const currency=x=>[...x.matchAll(/€\s*([−-]?\s*\d[\d.]*,\d{2,6})(?!\d)/g)].map(m=>({raw:m[1],value:Number(m[1].replace(/\s/g,'').replace(/\./g,'').replace(',','.').replace('−','-'))}));
  const totalPattern=gas?/^=?\s*Totaal gas\s*€/i:/^=?\s*Totaal elektriciteit\s*€/i;
  const totals=section.filter(x=>totalPattern.test(x));
  if(totals.length!==1)continue;
  const total=currency(totals[0]);
  if(total.length!==2||!total.every(x=>Number.isFinite(x.value)&&/,\d{2}$/.test(x.raw)))continue;
  const subtotal=total[1].value,rows=[],tariffs=[];
  let returning=false,bad=false;
  for(let i=0;i<section.length;i++){
   let line=section[i];
   if(totalPattern.test(line))break;
   if(/^Levering (?:elektriciteit|gas)$/i.test(line)){returning=false;continue;}
   if(/^Teruglevering elektriciteit$/i.test(line)){returning=true;continue;}
   if(/^\+?\s*Totaal teruglevering\b/i.test(line)){returning=false;continue;}
   if(/^\+?\s*Totaal (?:levering|overheidsheffingen)\b/i.test(line))continue;
   if(/^Opslag Duurzame Energie en$/i.test(line)&&/^Klimaattransitie\b/i.test(section[i+1]||''))line+=' '+section[++i];
   const amounts=currency(line);
   if(!amounts.length)continue;
   const patterns=[
    [/^Vaste terugleverings?kosten\b/i,'feed_in'],
    [/^Vermindering energiebelasting\b/i,'reduction'],
    [/^\+?\s*Netbeheerkosten\b/i,'network'],
    [/^Vaste leveringskosten\b/i,'fixed'],
    [/^Energiebelasting\b/i,'tax'],
    [/^Opslag Duurzame Energie en Klimaattransitie\b/i,'tax'],
    [/^CO[₂2]\s+investeringsbijdrage\b/i,'supply'],
    [/^Regiotoeslag\b/i,'supply'],
    [/^Enkel\b/i,returning?'feed_in_credit':'supply']
   ];
   const match=patterns.map(([p,k])=>({label:line.match(p)?.[0],kind:k})).find(x=>x.label);
   if(!match||amounts.length!==4||!amounts.every(x=>Number.isFinite(x.value))||!amounts.slice(2).every(x=>/,\d{2}$/.test(x.raw))){bad=true;break;}
   const amount=amounts[3].value;
   if((match.kind==='reduction'||match.kind==='feed_in_credit')&&amount>0){bad=true;break;}
   const label=match.kind==='feed_in_credit'?'Terugleververgoeding':match.label.replace(/^\+\s*/,'');
   rows.push({commodity,kind:match.kind,label,period,amount});
   const isBase=match.kind==='supply'&&/^Enkel$/i.test(match.label);
   const isTax=match.kind==='tax'&&/^Energiebelasting$/i.test(match.label);
   if((isBase||isTax)&&(gas?/\d\s*m(?:³|3|\^3)\s*€/i:/\d\s*kWh\s*€/i).test(line)&&amounts[1].value>=0&&amounts[1].value<=5){
    tariffs.push({commodity,period,label:isBase?'Enkel leveringstarief':'Energiebelasting',unit,basis:'per_unit',supply:isBase?amounts[1].value:null,tax:isTax?amounts[1].value:null,vat_included:true});
   }
  }
  if(bad||!rows.length||!rows.some(r=>r.kind==='supply')||!rows.some(r=>r.kind==='network')||rows.reduce((n,r)=>n+Math.round(r.amount*100),0)!==Math.round(subtotal*100))continue;
  const page={page_type:commodity+'_costs',period,cost_rows:rows,tariff_rows:tariffs,pdf_cost_rows_verified:true,pdf_cost_subtotal_eur:subtotal};
  // Meter evidence is independently verified; cost reconciliation may still fail.
  const meterEvidence=electricity?readPeriodMeterData(layout):null;
  if(meterEvidence)Object.assign(page,meterEvidence);
  found.push(page);
 }
 const unique=[...new Map(found.map(x=>[JSON.stringify(x),x])).values()];
 return unique.length===1?unique[0]:null;
}

export function sumCoveredElectricityMeters(pages,billingPeriod){
 const period=normalizeInvoicePeriod(billingPeriod);if(!period)return null;
 const toTime=s=>{const [d,m,y]=s.split('-').map(Number);return Date.UTC(y,m-1,d);};
 const [start,end]=period.split(' tot ').map(toTime),byPeriod=new Map();
 for(const p of pages){
  const m=p?.period_meter;
  if(p?.period_meter_verified!==true||!m)continue;
  const range=normalizeInvoicePeriod(m.period);
  if(!range||range!==p.period||![m.import_kwh,m.feed_kwh].every(v=>Number.isFinite(v)&&v>=0))return null;
  const [a,b]=range.split(' tot ').map(toTime);
  const value={a,b,imp:m.import_kwh,feed:m.feed_kwh};
  if(byPeriod.has(range)&&JSON.stringify(byPeriod.get(range))!==JSON.stringify(value))return null;
  byPeriod.set(range,value);
 }
 const values=[...byPeriod.values()].sort((a,b)=>a.a-b.a);
 if(!values.length||values[0].a!==start||values.at(-1).b!==end||values.some((v,i)=>i>0&&v.a!==values[i-1].b))return null;
 const imp=values.reduce((n,v)=>n+v.imp,0),feed=values.reduce((n,v)=>n+v.feed,0);
 return {electricity_import_kwh:imp,electricity_feed_in_kwh:feed,electricity_net_kwh:imp-feed};
}
