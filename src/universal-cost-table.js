import {classifyInvoiceCost} from './invoice-vocabulary.js';
import {normalizeInvoicePeriod} from './period-overview.js';


function readAverageCostTable(text){
 const layouts=[...new Set(text.split('\n---PDF-LAYOUT---\n'))].slice(0,5),found=[];
 const money=s=>Number(s.replace(/\s/g,'').replace(/\./g,'').replace(',','.').replace('−','-'));
 for(const layout of layouts){
  const lines=layout.split(/\r?\n/).map(x=>x.replace(/\s+/g,' ').trim()).filter(Boolean);
  const start=lines.find(x=>/^Startdatum\s+\d{1,2}[-./]\d{1,2}[-./]\d{4}\s+Einddatum\s+\d{1,2}[-./]\d{1,2}[-./]\d{4}(?:\s+Verbruik\s+in\s+(?:kWh|m(?:³|3)))?$/i.test(x));
  const periodMatch=start?.match(/^Startdatum\s+(\S+)\s+Einddatum\s+(\S+)(?:\s+Verbruik\s+in\s+(?:kWh|m(?:³|3)))?$/i);
  const period=periodMatch?normalizeInvoicePeriod(periodMatch[1]+' tot '+periodMatch[2]):null;
  const header=lines.findIndex(x=>/^Leveringskosten$/i.test(x));
  if(!period||header<0||!lines.slice(header,header+5).some(x=>/Hoeveelheid/i.test(x)&&/tarief\s+incl\.?\s+btw/i.test(x)&&/Bedrag/i.test(x)))continue;
  const totalLine=lines.slice(header+1).find(x=>/^Totaal\s+(gas|elektriciteit|stroom)\s+€\s*[\d.]+,\d{2}$/i.test(x));
  if(!totalLine)continue;
  const commodity=/gas/i.test(totalLine.split(/\s+/)[1])?'gas':'electricity';
  const totalMatch=totalLine.match(/€\s*([\d.]+,\d{2})$/),total=money(totalMatch[1]);
  const rows=[],tariffRows=[];let bad=false;
  for(const line of lines.slice(header+1,lines.indexOf(totalLine))){
   if(/^Totaal\b/i.test(line))continue;
   const euros=[...line.matchAll(/€\s*([−-]?(?:\d{1,3}(?:[.\s]\d{3})+|\d+),\d{2,6})(?!\d)/g)];
   if(!euros.length)continue;
   if(euros.length!==2){bad=true;break;}
   const first=euros[0].index;
   let label=line.slice(0,first).trim();
   label=label.replace(/\s+(?:(?:\d{1,3}(?:[.\s]\d{3})+|\d+(?:[,.]\d+)?)\s*(?:kWh|m³|m3|dagen)|[a-z]{3}\s+\d{4}\s+t\/m\s+[a-z]{3}\s+\d{4})$/i,'').trim();
   const amount=money(euros[1][1]),kind=classifyInvoiceCost({label,amount},commodity);
   if(!kind||!Number.isFinite(amount)||(commodity==='gas'&&!['supply','network','tax','fixed'].includes(kind))){bad=true;break;}
   rows.push({commodity,kind,label,period,amount});
   // The first monetary column is a per-unit tariff only when the row itself
   // explicitly states kWh or m³. Daily and monthly rates stay out of tariff_rows.
   const unitMatch=line.match(/\b(kWh|m(?:³|3|\^3))\s*€/i);
   if(unitMatch&&(kind==='supply'||kind==='tax')){
    const unit=/^m/i.test(unitMatch[1])?'m³':'kWh',rate=money(euros[0][1]);
    if(Number.isFinite(rate)&&rate>=(kind==='supply'&&commodity==='electricity'?-5:0)&&rate<=5){
     tariffRows.push({commodity,period,label:kind==='tax'?'Energiebelasting':label,unit,basis:'per_unit',supply:kind==='supply'?rate:null,tax:kind==='tax'?rate:null,vat_included:true});
    }
   }
  }
  if(bad||!rows.some(r=>r.kind==='supply')||!rows.some(r=>r.kind==='network')||rows.reduce((n,r)=>n+Math.round(r.amount*100),0)!==Math.round(total*100))continue;
  found.push({page_type:commodity+'_costs',period,cost_rows:rows,tariff_rows:tariffRows,pdf_cost_rows_verified:true,pdf_cost_subtotal_eur:total});
 }
 const unique=[...new Map(found.map(x=>[JSON.stringify(x),x])).values()];
 return unique.length===1?unique[0]:null;
}

// Conservative fallback for simple, explicitly labelled single-commodity
// tables. Unknown lines, ambiguous monetary columns or inconsistent totals
// cause rejection rather than guessed data.
export function readUniversalCostTable(text){
 if(typeof text!=='string'||text.length>30000)return null;
 const average=readAverageCostTable(text);
 if(average)return average;
 const matches=[];
 for(const layout of [...new Set(text.split('\n---PDF-LAYOUT---\n'))].slice(0,5)){
  const lines=layout.split(/\r?\n/).map(x=>x.trim()).filter(Boolean);
  const headings=lines.map((l,i)=>({i,m:l.match(/^(?:Kostenoverzicht|Kostenspecificatie|Specificatie|Kosten)\s+(elektriciteit|stroom|gas)$/i)})).filter(x=>x.m);
  if(headings.length!==1)continue;
  const {i,m}=headings[0],commodity=m[1].toLowerCase()==='gas'?'gas':'electricity';
  const period=normalizeInvoicePeriod((lines[i+1]||'').replace(/^Periode\s*:?\s*/i,''));
  if(!period||!/^Omschrijving\s+Bedrag\s+incl\.?\s+btw$/i.test(lines[i+2]||''))continue;
  const rows=[],seen=new Set();let total=null,bad=false;
  const parse=s=>Number(s.replace(/\./g,'').replace(',','.').replace('−','-'));
  for(const line of lines.slice(i+3)){
   const t=line.match(/^Totaal\s+(elektriciteit|stroom|gas)\s+€\s*([-−]?\d+(?:\.\d{3})*,\d{2})$/i);
   if(t){if((t[1].toLowerCase()==='gas')!==(commodity==='gas'))bad=true;total=parse(t[2]);break;}
   const r=line.match(/^([^€\d][^€]*?)\s+€\s*([-−]?\d+(?:\.\d{3})*,\d{2})$/);
   if(!r){bad=true;break;}
   const label=r[1].trim(),amount=parse(r[2]),kind=classifyInvoiceCost({label,amount},commodity);
   const key=label.toLowerCase().replace(/\s+/g,' ');
   if(!kind||!Number.isFinite(amount)||seen.has(key)||(commodity==='gas'&&!['supply','network','tax','fixed'].includes(kind))||(kind==='reduction'&&amount>0)){bad=true;break;}
   seen.add(key);rows.push({commodity,kind,label,period,amount});
  }
  if(bad||!Number.isFinite(total)||!rows.some(r=>r.kind==='supply')||!rows.some(r=>r.kind==='network')||rows.reduce((n,r)=>n+Math.round(r.amount*100),0)!==Math.round(total*100))continue;
  matches.push({page_type:commodity+'_costs',period,cost_rows:rows,tariff_rows:[],pdf_cost_rows_verified:true,pdf_cost_subtotal_eur:total});
 }
 const unique=[...new Map(matches.map(p=>[JSON.stringify(p),p])).values()];
 return unique.length===1?unique[0]:null;
}
