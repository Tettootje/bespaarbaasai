// Select only pages that the existing cost retry endpoint can safely handle.
// Never spend another request on a verified table or a summary/meter page.
export function selectCostRetries(results,pageTexts,limit=3){
 const candidates=[];
 for(let i=0;i<results.length;i++){
  let data;try{data=typeof results[i]==='string'?JSON.parse(results[i]):results[i];}catch{continue;}
  if(!data||data.pdf_cost_rows_verified===true||['summary','meter_readings','advances'].includes(data.page_type))continue;
  const text=typeof pageTexts[i]==='string'?pageTexts[i]:'';
  const heading=/(?:^|\n)(?:Kostenoverzicht|Kostenspecificatie|Specificatie|Kosten|Verbruiksoverzicht)\s+(?:elektriciteit|stroom|gas)\b/i.test(text);
  const total=/(?:^|\n)(?:Subtotaal|Totaal|Totale verbruikskosten)\s+(?:elektriciteit|stroom|gas)\b[^\n]*€/i.test(text);
  const column=/(?:^|\n)(?:Omschrijving[^\n]*Bedrag|Kosten\s*\(\s*\d+\s*\/\s*\d+\s*\)|kWh\s+Tarief\s+Bedrag)/i.test(text);
  const rows=Array.isArray(data.cost_rows)?data.cost_rows:[];
  const classified=['electricity_costs','gas_costs'].includes(data.page_type);
  if(!classified&&!(heading&&total&&column))continue;
  const numeric=rows.filter(r=>typeof r?.amount==='number'&&Number.isFinite(r.amount));
  const subtotal=data.pdf_cost_subtotal_eur;
  const mismatch=typeof subtotal==='number'&&Number.isFinite(subtotal)&&numeric.length===rows.length&&Math.abs(numeric.reduce((sum,r)=>sum+Math.round(r.amount*100),0)-Math.round(subtotal*100))>2;
  const score=data.cost_conflict?5:mismatch?4:!rows.length?3:numeric.length!==rows.length?2:1;
  candidates.push({i,score});
 }
 return candidates.sort((a,b)=>b.score-a.score||a.i-b.i).slice(0,Math.max(0,Math.min(3,Number.isInteger(limit)?limit:0)));
}
