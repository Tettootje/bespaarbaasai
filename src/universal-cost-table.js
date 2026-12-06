import {classifyInvoiceCost} from './invoice-vocabulary.js';
import {normalizeInvoicePeriod} from './period-overview.js';


function mergePdfLayouts(rawLayouts){
 const lines=[...new Set(rawLayouts.flatMap(layout=>layout.split(/\r?\n/).map(x=>x.replace(/\s+/g,' ').trim()).filter(Boolean)))];
 // Put printed commodity totals after all rows from all coordinate layouts.
 // This prevents a complete-looking first layout from hiding a conflicting
 // row that appears later in another OCR/PDF.js layout.
 const totals=lines.filter(x=>/^Totaal\s+(?:gas|elektriciteit|stroom)\s+€\s*/i.test(x));
 const totalSet=new Set(totals);
 return [...lines.filter(x=>!totalSet.has(x)),...totals].join('\n');
}


function readAverageCostTable(text){
 const rawLayouts=[...new Set(text.split('\n---PDF-LAYOUT---\n'))].slice(0,5);
 // Combine all distinct PDF.js text layouts. The merged view is authoritative:
 // no complete-looking variant may hide conflicting evidence in another.
 const layouts=[mergePdfLayouts(rawLayouts)],found=[];
 const money=s=>Number(s.replace(/\s/g,'').replace(/\./g,'').replace(',','.').replace(/−/g,'-'));
 for(const layout of layouts){
  const lines=layout.split(/\r?\n/).map(x=>x.replace(/\s+/g,' ').trim()).filter(Boolean);
  const joined=lines.join('\n');
  const date='(\\d{1,2}[-./]\\d{1,2}[-./]\\d{4})';
  const starts=[...new Set([...joined.matchAll(new RegExp('\\bStartdatum\\s*:?\\s*'+date,'gi'))].map(m=>m[1]))];
  const ends=[...new Set([...joined.matchAll(new RegExp('\\bEinddatum\\s*:?\\s*'+date,'gi'))].map(m=>m[1]))];
  const startPeriod=starts.length===1&&ends.length===1?normalizeInvoicePeriod(starts[0]+' tot '+ends[0]):null;
  const printedPeriods=[...new Set([...joined.matchAll(new RegExp('\\bPeriode\\s*:?\\s*'+date+'\\s+(?:tot|t/m|to)\\s*'+date,'gi'))].map(m=>normalizeInvoicePeriod(m[1]+' tot '+m[2])).filter(Boolean))];
  if(starts.length>1||ends.length>1||printedPeriods.length>1)continue;
  if(starts.length!==ends.length)continue;
  if(starts.length===1&&!startPeriod)continue;
  if(startPeriod&&printedPeriods.length===1&&startPeriod!==printedPeriods[0])continue;
  const period=startPeriod||printedPeriods[0];
  const headerIndices=lines.map((x,i)=>/^Leveringskosten$/i.test(x)?i:-1).filter(i=>i>=0);
  if(!period||headerIndices.length!==1)continue;
  const header=headerIndices[0];
  if(!lines.slice(header,header+5).some(x=>/Hoeveelheid/i.test(x)&&/tarief\s+incl\.?\s+btw/i.test(x)&&/Bedrag/i.test(x)))continue;
  const totals=lines.map((line,index)=>({line,index,match:line.match(/^Totaal\s+(gas|elektriciteit|stroom)\s+€\s*([−-]?\s*[\d.]+,\d{2})$/i)})).filter(x=>x.match&&x.index>header);
  if(totals.length!==1)continue;
  const {line:totalLine,index:totalIndex,match:totalMatch}=totals[0];
  const commodity=totalMatch[1].toLowerCase()==='gas'?'gas':'electricity';
  const total=money(totalMatch[2]),rows=[],tariffRows=[],seenLabels=new Set();let bad=false;
  for(const line of lines.slice(header+1,totalIndex)){
   const euros=[...line.matchAll(/€\s*([−-]?(?:\d{1,3}(?:[.\s]\d{3})+|\d+),\d{2,6})(?!\d)/g)];
   if(!euros.length)continue;
   if(euros.length!==2){bad=true;break;}
   const first=euros[0].index;
   let label=line.slice(0,first).trim();
   label=label.replace(/\s+(?:(?:\d{1,3}(?:[.\s]\d{3})+|\d+(?:[,.]\d+)?)\s*(?:kWh|m³|m3|dagen)|[a-z]{3,9}\.?\s+\d{4}\s+t\/m\s+[a-z]{3,9}\.?\s+\d{4})$/i,'').trim();
   const amount=money(euros[1][1]),kind=classifyInvoiceCost({label,amount},commodity);
   const identity=label.toLowerCase().replace(/\s+/g,' ').trim();
   if(!label||!kind||!Number.isFinite(amount)||(commodity==='gas'&&!['supply','network','tax','fixed'].includes(kind))||seenLabels.has(identity)){bad=true;break;}
   seenLabels.add(identity);
   rows.push({commodity,kind,label,period,amount});
   // The first monetary column is a per-unit tariff only when the row itself
   // explicitly states kWh or m³. Daily and monthly rates stay out of tariff_rows.
   const unitMatch=line.match(/\b(kWh|m(?:³|3|m\^3))\s*€/i);
   if(unitMatch&&(kind==='supply'||kind==='tax')){
    const unit=/^m/i.test(unitMatch[1])?'m³':'kWh',rate=money(euros[0][1]);
    if(Number.isFinite(rate)&&rate>=(kind==='supply'&&commodity==='electricity'?-5:0)&&rate<=5){
     tariffRows.push({commodity,period,label:kind==='tax'?'Energiebelasting':label,unit,basis:'per_unit',supply:kind==='supply'?rate:null,tax:kind==='tax'?rate:null,vat_included:true});
    }
   }
  }
  // A separate network row is not universal: some suppliers show it elsewhere
  // or have no such row. Only accept the table when its visible rows reconcile
  // exactly to the printed commodity total; absent categories remain unknown.
  if(bad||!rows.some(r=>r.kind==='supply')||rows.reduce((n,r)=>n+Math.round(r.amount*100),0)!==Math.round(total*100))continue;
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
 const rawLayouts=[...new Set(text.split('\n---PDF-LAYOUT---\n'))].slice(0,5);
 // Parse one merged evidence view so conflicting OCR alternatives cannot be
 // ignored just because another individual layout looks complete.
 const mergedLayout=mergePdfLayouts(rawLayouts);
 const matches=[];
 for(const layout of [mergedLayout]){
  const lines=layout.split(/\r?\n/).map(x=>x.trim()).filter(Boolean);
  const headings=lines.map((l,i)=>({i,m:l.match(/^(?:Kostenoverzicht|Kostenspecificatie|Specificatie|Kosten)\s+(elektriciteit|stroom|gas)$/i)})).filter(x=>x.m);
  if(headings.length!==1)continue;
  const {i,m}=headings[0],commodity=m[1].toLowerCase()==='gas'?'gas':'electricity';
  const periodIndices=lines.map((line,index)=>/^Periode\b/i.test(line)&&index>i&&index<i+5?index:-1).filter(index=>index>=0);
  if(periodIndices.length>1)continue;
  let periodText,headerIndex;
  if(periodIndices.length===1){
   const periodIndex=periodIndices[0];
   periodText=lines[periodIndex].replace(/^Periode\s*:?\s*/i,'').trim();
   headerIndex=periodIndex+1;
   if(!periodText){periodText=lines[headerIndex]||'';headerIndex++;}
   else if(!normalizeInvoicePeriod(periodText)&&lines[headerIndex]&&normalizeInvoicePeriod(periodText+' '+lines[headerIndex])){
    periodText+=' '+lines[headerIndex];headerIndex++;
   }
  }else{
   // Some supplier-neutral layouts print the date range directly under the
   // commodity heading without a "Periode" label.
   periodText=lines[i+1]||'';
   headerIndex=i+2;
  }
  const period=normalizeInvoicePeriod(periodText);
  if(!period||!/^Omschrijving\s+Bedrag\s+(?:incl\.?\s*btw|inclusief\s+btw)$/i.test(lines[headerIndex]||''))continue;
  const totals=lines.map((line,index)=>({line,index,match:line.match(/^Totaal\s+(elektriciteit|stroom|gas)\s+€\s*([-−]?\d+(?:\.\d{3})*,\d{2})$/i)})).filter(x=>x.match&&x.index>headerIndex);
  if(totals.length!==1)continue;
  const {index:totalIndex,match:t}=totals[0];
  if((t[1].toLowerCase()==='gas')!==(commodity==='gas'))continue;
  const parse=s=>Number(s.replace(/\./g,'').replace(',','.').replace('−','-'));
  const total=parse(t[2]),rows=[],seen=new Set();let bad=false;
  for(const line of lines.slice(headerIndex+1,totalIndex)){
   const r=line.match(/^([^€\d][^€]*?)\s+€\s*([-−]?\d+(?:\.\d{3})*,\d{2})$/);
   if(!r){bad=true;break;}
   const label=r[1].trim(),amount=parse(r[2]),kind=classifyInvoiceCost({label,amount},commodity);
   const key=label.toLowerCase().replace(/\s+/g,' ');
   if(!kind||!Number.isFinite(amount)||seen.has(key)||(commodity==='gas'&&!['supply','network','tax','fixed'].includes(kind))||(kind==='reduction'&&amount>0)){bad=true;break;}
   seen.add(key);rows.push({commodity,kind,label,period,amount});
  }
  // Network charges are not always printed in the same table. A table is
  // accepted only when its visible, classified rows reconcile to its subtotal;
  // missing categories are left unknown by the reconciliation layer.
  if(bad||!Number.isFinite(total)||!rows.some(r=>r.kind==='supply')||rows.reduce((n,r)=>n+Math.round(r.amount*100),0)!==Math.round(total*100))continue;
  matches.push({page_type:commodity+'_costs',period,cost_rows:rows,tariff_rows:[],pdf_cost_rows_verified:true,pdf_cost_subtotal_eur:total});
 }
 const unique=[...new Map(matches.map(p=>[JSON.stringify(p),p])).values()];
 return unique.length===1?unique[0]:null;
}
