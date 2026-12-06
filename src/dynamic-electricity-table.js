import {normalizeInvoicePeriod} from './period-overview.js';

// Strict parser for the dated, grouped electricity cost and variable-rate
// tables on Pure Energie dynamic invoices. Every cost row must reconcile to
// the printed invoice subtotal before this evidence is accepted.
export function readDynamicElectricityTable(text){
 if(typeof text!=='string'||text.length>30000)return null;
 const found=[];
 const rawLayouts=[...new Set(text.split('\n---PDF-LAYOUT---\n'))].slice(0,5);
 // Merge exact text rows across PDF.js coordinate tolerances. Conflicting
 // duplicate rows remain duplicated and are rejected by the strict parser.
 const merged=[...new Set(rawLayouts.flatMap(layout=>layout.split(/\r?\n/).map(x=>x.trim()).filter(Boolean)))].join('\n');
 for(const layout of [merged,...rawLayouts]){
  const lines=layout.split(/\r?\n/).map(x=>x.trim()).filter(Boolean);
  if(!lines.some(x=>/^Verbruiksoverzicht elektriciteit - 100% groen$/i.test(x)))continue;
  const headings=[
   [/^Beursprijs \(verbruik\)/i,'supply','Beursprijs (verbruik)'],
   [/^Inkoopvergoeding \(verbruik\)/i,'supply','Inkoopvergoeding (verbruik)'],
   [/^Energiebelasting\*/i,'tax','Energiebelasting'],
   [/^Opslag Duurzame Energie- en Klimaattransitie\*/i,'tax','Opslag duurzame energie'],
   [/^Vaste leveringskosten\b/i,'fixed','Vaste leveringskosten'],
   [/^Netbeheerkosten\*/i,'network','Netbeheerkosten'],
   [/^Vermindering energiebelasting\*/i,'reduction','Vermindering energiebelasting']
  ];
  const rows=[],tariffRows=[],seen=new Set();let active=null,invalid=false,total=null;
  const money=s=>Number(s.replace(/\./g,'').replace(',','.'));
  for(const line of lines){
   const heading=headings.find(([p])=>p.test(line));
   if(heading){active=heading;continue;}
   const t=line.match(/^Totale verbruikskosten elektriciteit\s+€\s*([-−]?[\d.]+,\d{2})$/i);
   if(t){if(total!==null)invalid=true;total=money(t[1].replace('−','-'));break;}
   if(!active||!/^\d{1,2}-\d{1,2}-\d{4}\s+tot\b/.test(line))continue;
   const m=line.match(/^(\d{1,2}-\d{1,2}-\d{4}\s+tot\s+\d{1,2}-\d{1,2}-\d{4})\s+(?:(?:\d[\d.]*\s*-\s*\d[\d.]*|Netwerkkosten)\s+)?([\d.]+)\s+([-−]?)€\s*([\d.]+,\d{2,6})\s+([-−]?)€\s*([\d.]+,\d{2})$/i);
   if(!m){invalid=true;break;}
   const period=normalizeInvoicePeriod(m[1]);
   const quantity=money(m[2]);
   const rate=money(m[4])*(m[3]?-1:1);
   const amount=money(m[6])*(m[5]?-1:1);
   const id=active[2]+'|'+period;
   if(!period||seen.has(id)||!Number.isFinite(quantity)||quantity<0||!Number.isFinite(rate)||!Number.isFinite(amount)||(active[1]==='reduction'?amount>0:active[1]!=='supply'&&amount<0)){invalid=true;break;}
   seen.add(id);
   rows.push({commodity:'electricity',kind:active[1],label:active[2],period,amount});
   // The supplier's first page states that all amounts in the invoice include
   // VAT. Keep dynamic exchange prices, purchase compensation and energy tax
   // as separate, dated per-kWh components; do not invent one flat rate.
   if((active[1]==='supply'||active[2]==='Energiebelasting')&&rate>=(active[1]==='supply'?-5:0)&&rate<=5){
    tariffRows.push({commodity:'electricity',kind:active[1],period,label:active[2],supply:active[1]==='supply'?rate:null,tax:active[1]==='tax'?rate:null,vat_included:true,unit:'kWh',basis:'per_unit'});
   }
  }
  if(invalid||total===null||headings.some(h=>!rows.some(r=>r.label===h[2]))||rows.reduce((n,r)=>n+Math.round(r.amount*100),0)!==Math.round(total*100))continue;
  found.push({page_type:'electricity_costs',cost_rows:rows,tariff_rows:tariffRows,pdf_cost_rows_verified:true,pdf_cost_subtotal_eur:total,pdf_has_electricity_evidence:true});
 }
 const unique=[...new Map(found.map(p=>[JSON.stringify(p),p])).values()];
 return unique.length===1?unique[0]:null;
}
