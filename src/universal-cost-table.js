import {classifyInvoiceCost} from './invoice-vocabulary.js';
import {normalizeInvoicePeriod} from './period-overview.js';

// Conservative fallback for simple, explicitly labelled single-commodity
// tables. Unknown lines, ambiguous monetary columns or inconsistent totals
// cause rejection rather than guessed data.
export function readUniversalCostTable(text){
 if(typeof text!=='string'||text.length>30000)return null;
 const matches=[];
 for(const layout of [...new Set(text.split('\n---PDF-LAYOUT---\n'))].slice(0,5)){
  const lines=layout.split(/\r?\n/).map(x=>x.trim()).filter(Boolean);
  const headings=lines.map((l,i)=>({i,m:l.match(/^(?:Kostenoverzicht|Kostenspecificatie|Specificatie|Kosten|Kostenopbouw|Kostendetails)\s+(elektriciteit|stroom|gas)$/i)})).filter(x=>x.m);
  if(headings.length!==1)continue;
  const {i,m}=headings[0],commodity=m[1].toLowerCase()==='gas'?'gas':'electricity';
  const period=normalizeInvoicePeriod((lines[i+1]||'').replace(/^Periode\s*:?\s*/i,''));
  if(!period||!/^(?:Omschrijving|Kostenpost)\s+(?:Bedrag|Kosten)\s+(?:incl\.?|inclusief)\s+btw$/i.test(lines[i+2]||''))continue;
  const rows=[],seen=new Set();let total=null,bad=false;
  // One explicit euro amount, with Dutch decimal notation and at most one sign.
  const readMoney=line=>{
   const m=line.match(/^(.+?)\s+((?:[-−]\s*)?(?:€|EUR)\s*(?:[-−]\s*)?(?:\d{1,3}(?:[.\u00a0\u202f ]\d{3})+|\d+),\d{2}(?:\s*[-−])?)$/i);
   if(!m||/€|\bEUR\b/i.test(m[1]))return null;
   const signs=(m[2].match(/[-−]/g)||[]).length;
   if(signs>1)return null;
   const amount=Number(m[2].replace(/€|EUR|[-−.\s]/gi,'').replace(',','.'))*(signs?-1:1);
   return Number.isFinite(amount)&&Math.abs(amount)<=1e7?{label:m[1].trim(),amount}:null;
  };
  for(const line of lines.slice(i+3)){
   const r=readMoney(line);
   if(!r){bad=true;break;}
   const t=r.label.match(/^Totaal\s+(elektriciteit|stroom|gas)$/i);
   if(t){if((t[1].toLowerCase()==='gas')!==(commodity==='gas'))bad=true;total=r.amount;break;}
   const {label,amount}=r,kind=classifyInvoiceCost({label,amount},commodity);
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
