// Read explicit settlement totals only when all three amounts reconcile.
import {normalizeInvoicePeriod} from './period-overview.js';

function readExplicitEndSettlement(text){
 if(typeof text!=='string'||text.length>30000)return null;
 const rawLayouts=[...new Set(text.split('\n---PDF-LAYOUT---\n'))];
 const lines=[...new Set(rawLayouts.flatMap(layout=>layout.split(/\r?\n/).map(x=>x.replace(/\s+/g,' ').trim()).filter(Boolean)))];
 const periodValues=[...new Set(lines.map(x=>x.match(/^Eindafrekening periode (.+)$/i)).filter(Boolean).map(m=>normalizeInvoicePeriod(m[1])).filter(Boolean))];
 if(periodValues.length!==1)return null;
 const read=(regex)=>{
  const values=[...new Set(lines.map(line=>line.match(regex)).filter(Boolean).map(m=>{
   const raw=m[1].replace(/\s/g,'').replace(/−/g,'-');
   return Number(raw.replace(/\./g,'').replace(',','.'));
  }).filter(Number.isFinite))];
  return values.length===1?values[0]:null;
 };
 const total=read(/^Totaal incl\.?\s*btw\s+€\s*([−-]?\s*(?:\d{1,3}(?:[.\s]\d{3})+|\d+),\d{2})$/i);
 const advancesRaw=read(/^In rekening gebracht\s+€\s*([−-]?\s*(?:\d{1,3}(?:[.\s]\d{3})+|\d+),\d{2})/i);
 const refund=read(/^(?:Je ontvangt:|Door je te ontvangen)\s+€\s*([−-]?\s*(?:\d{1,3}(?:[.\s]\d{3})+|\d+),\d{2})$/i);
 const due=read(/^(?:Je betaalt:|Je dient te betalen:|Te betalen:|Door je te betalen)\s+€\s*([−-]?\s*(?:\d{1,3}(?:[.\s]\d{3})+|\d+),\d{2})$/i);
 if(total===null||advancesRaw===null||(refund===null)===(due===null))return null;
 const advances=Math.abs(advancesRaw),settlement=refund===null?due:refund;
 if(settlement===null||settlement<0)return null;
 const difference=refund===null?total-advances:advances-total;
 if(Math.abs(difference-settlement)>0.02)return null;
 const gasValues=[...new Set(lines.map(line=>line.match(/Werkelijk verbruik\b.*?\bEnkel\s+([\d.,]+)\s*m(?:³|3)(?:\s|$)/i)).filter(Boolean).map(m=>Number(m[1].replace(/\./g,'').replace(',','.'))).filter(Number.isFinite))];
 if(gasValues.length>1)return null;
 const supplier=lines.some(line=>/^(?:www\.)?vandebron(?:\s+energie(?:\s+b\.v\.)?)?(?:\.nl)?\b/i.test(line))?'Vandebron':null;
 const result={
  page_type:'summary',
  ...(supplier?{supplier}:{}),
  billing_period:periodValues[0],
  total_energy_costs_eur:total,
  advances_paid_eur:advances,
  refund_or_amount_due_eur:settlement,
  settlement_direction:due===null?'refund':'due',
  annual_total_fields:['total_energy_costs_eur','advances_paid_eur','refund_or_amount_due_eur']
 };
 if(gasValues.length===1){result.gas_m3=gasValues[0];result.annual_total_fields.push('gas_m3');}
 return result;
}

export function readDynamicSettlement(text){
 const explicitEnd=readExplicitEndSettlement(text);
 if(explicitEnd)return explicitEnd;

 if(typeof text!=='string'||text.length>30000)return null;
 const rawLayouts=[...new Set(text.split('\n---PDF-LAYOUT---\n'))];
 // PDF.js can place summary, meter-register and total lines in different
 // coordinate-tolerance layouts. Merge exact evidence lines first; conflicting
 // duplicates remain visible to the strict checks below.
 const merged=[...new Set(rawLayouts.flatMap(layout=>layout.split(/\r?\n/).map(x=>x.trim()).filter(Boolean)))].join('\n');
 const layouts=[merged,...rawLayouts];
 const found=[];
 for(const layout of layouts){
  const lines=layout.split(/\r?\n/).map(x=>x.trim());
  if(!lines.some(x=>/^Jaarafrekening \d{4}\/\d{4}$/i.test(x)))continue;
  const read=re=>{
   const values=[...new Set(lines.map(x=>x.match(re)).filter(Boolean).map(m=>Number(m[1].replace(/\./g,'').replace(',','.'))))];
   return values.length===1&&Number.isFinite(values[0])?values[0]:null;
  };
  const costs=read(/^Verbruikskosten elektriciteit - 100% groen\s+€\s*(-?[\d.]+,\d{2})$/i);
  const advances=read(/^Totaal betaalde termijnbedragen:\s*€\s*([\d.]+,\d{2})$/i);
  const refund=read(/^Door je te ontvangen\s+€\s*([\d.]+,\d{2})$/i);
  const due=read(/^Door je te betalen\s+€\s*([\d.]+,\d{2})$/i);
  if(costs===null||advances===null||(refund===null)===(due===null))continue;
  const subtotal=read(/^Subtotaal \(incl\. btw\)\s+€\s*(-?[\d.]+,\d{2})$/i);
  const signed=due===null?-refund:due;
  if(subtotal===null||Math.round(subtotal*100)!==Math.round(signed*100)||Math.round(costs*100)-Math.round(advances*100)!==Math.round(signed*100))continue;
  if(lines.some(x=>/^Verbruikskosten gas\b/i.test(x)))continue;
  const groups=new Map();
  let meterInvalid=false;
  for(const line of lines){
   const m=line.match(/^(Normaal|Laag|Teruglevering normaal|Teruglevering laag)\s+([\d.]+)\s+\(P4\)\s+(\d{1,2}-\d{1,2}-\d{4})\s+([\d.]+)\s+\(P4\)\s+(\d{1,2}-\d{1,2}-\d{4})\s+(\d+)\s+([\d.]+)$/i);
   if(!m)continue;
   const period=normalizeInvoicePeriod(m[3]+' tot '+m[5]),kind=m[1].toLowerCase(),start=Number(m[2].replace(/\./g,'')),end=Number(m[4].replace(/\./g,'')),usage=Number(m[7].replace(/\./g,''));
   if(!period||end-start!==usage||usage<0){meterInvalid=true;break;}
   if(!groups.has(period))groups.set(period,new Map());
   if(groups.get(period).has(kind)){meterInvalid=true;break;}
   groups.get(period).set(kind,{start,end,usage});
  }
  const time=s=>{const [d,m,y]=s.split('-').map(Number);return Date.UTC(y,m-1,d);};
  const ordered=[...groups].sort((a,b)=>time(a[0].split(' tot ')[0])-time(b[0].split(' tot ')[0]));
  const keys=['normaal','laag','teruglevering normaal','teruglevering laag'];
  let meter={};
  if(!meterInvalid&&ordered.length&&ordered.every(([p,g],i)=>keys.every(k=>g.has(k))&&(i===0||(ordered[i-1][0].split(' tot ')[1]===p.split(' tot ')[0]&&keys.every(k=>ordered[i-1][1].get(k).end===g.get(k).start))))){
   const imp=ordered.reduce((n,[p,g])=>n+g.get('normaal').usage+g.get('laag').usage,0),feed=ordered.reduce((n,[p,g])=>n+g.get('teruglevering normaal').usage+g.get('teruglevering laag').usage,0);
   const totals=[...new Set(lines.map(x=>x.match(/^Totaal verbruik\s+([\d.]+)$/i)).filter(Boolean).map(m=>Number(m[1].replace(/\./g,''))))];
   if(totals.length===1&&totals[0]===imp&&feed===0)meter={billing_period:ordered[0][0].split(' tot ')[0]+' tot '+ordered.at(-1)[0].split(' tot ')[1],electricity_import_kwh:imp,electricity_feed_in_kwh:feed,electricity_net_kwh:imp};
  }
  found.push({...meter,page_type:'summary',electricity_total_eur:costs,total_energy_costs_eur:costs,advances_paid_eur:advances,refund_or_amount_due_eur:Math.abs(signed),settlement_direction:due===null?'refund':'due'});
 }
 // All layouts must agree on the settlement. Meter values are added only when
 // a complete, internally consistent meter table is available.
 const core=p=>JSON.stringify([p.electricity_total_eur,p.total_energy_costs_eur,p.advances_paid_eur,p.refund_or_amount_due_eur,p.settlement_direction]);
 const unique=[...new Map(found.map(x=>[core(x),x])).values()];
 if(unique.length!==1)return null;
 const result=unique[0],meterKeys=['billing_period','electricity_import_kwh','electricity_feed_in_kwh','electricity_net_kwh'];
 const meters=[...new Map(found.filter(p=>meterKeys.every(k=>p[k]!==undefined)).map(p=>[JSON.stringify(meterKeys.map(k=>p[k])),p])).values()];
 if(meters.length===1)for(const key of meterKeys)result[key]=meters[0][key];
 return result;
}
