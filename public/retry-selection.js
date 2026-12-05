export function selectInvoiceRetries(results,pageTexts,limit=3){
 const candidates=[];
 for(let i=0;i<results.length;i++){
  let data;try{data=typeof results[i]==='string'?JSON.parse(results[i]):results[i];}catch{continue;}
  if(!data)continue;
  const text=typeof pageTexts[i]==='string'?pageTexts[i]:'';
  const rows=Array.isArray(data.cost_rows)?data.cost_rows:[];
  const classifiedCost=['electricity_costs','gas_costs'].includes(data.page_type);
  const heading=/(?:^|\n)(?:Kostenoverzicht|Kostenspecificatie|Specificatie|Kosten|Verbruiksoverzicht)\s+(?:elektriciteit|stroom|gas)\b/i.test(text);
  const total=/(?:^|\n)(?:Subtotaal|Totaal|Totale verbruikskosten)\s+(?:elektriciteit|stroom|gas)\b[^\n]*€/i.test(text);
  const column=/(?:^|\n)(?:Omschrijving[^\n]*Bedrag|Kosten\s*\(\s*\d+\s*\/\s*\d+\s*\)|kWh\s+Tarief\s+Bedrag)/i.test(text);
  if(data.pdf_cost_rows_verified!==true&&(classifiedCost||(!['summary','meter_readings','advances'].includes(data.page_type)&&heading&&total&&column))){
   const numeric=rows.filter(r=>typeof r?.amount==='number'&&Number.isFinite(r.amount));
   const subtotal=data.pdf_cost_subtotal_eur;
   const mismatch=typeof subtotal==='number'&&Number.isFinite(subtotal)&&numeric.length===rows.length&&Math.abs(numeric.reduce((sum,r)=>sum+Math.round(r.amount*100),0)-Math.round(subtotal*100))>2;
   const score=data.cost_conflict?8:mismatch?7:!rows.length?6:numeric.length!==rows.length?5:3;
   candidates.push({i,mode:'retry_costs',score});
  }
  const hasMeterEvidence=data.page_type==='meter_readings'||/meterstanden|meterstand|telwerk|meterwissel|verbruiksoverzicht\s+(?:elektriciteit|gas)|afgenomen\s+kwh|teruggeleverd\s+kwh/i.test(text);
  if(hasMeterEvidence&&!classifiedCost&&data.page_type!=='advances'){
   const ranges=Array.isArray(data.meter_period_ranges)?data.meter_period_ranges:[];
   const hasImport=/afgenomen|afname|verbruik stroom/i.test(text);
   const hasFeed=/teruggeleverd|teruglevering/i.test(text);
   const hasNet=/netto stroom/i.test(text);
   const hasGas=/gasverbruik|gas afgenomen|m³/i.test(text);
   const missingRanges=ranges.length===0;
   const missingElectricity=(hasImport&&typeof data.electricity_import_kwh!=='number')||(hasFeed&&typeof data.electricity_feed_in_kwh!=='number')||(hasNet&&typeof data.electricity_net_kwh!=='number');
   const missingGas=hasGas&&typeof data.gas_m3!=='number';
   const mismatch=typeof data.electricity_import_kwh==='number'&&typeof data.electricity_feed_in_kwh==='number'&&typeof data.electricity_net_kwh==='number'&&Math.abs(data.electricity_import_kwh-data.electricity_feed_in_kwh-data.electricity_net_kwh)>1;
   if(missingRanges||missingElectricity||missingGas||mismatch)candidates.push({i,mode:'retry_meter',score:mismatch?9:(missingRanges?2:0)+(missingElectricity?2:0)+(missingGas?2:0)+4});
  }
  const settlementEvidence=/in rekening gebrachte termijnbedragen|in mindering gebrachte termijnbedragen|totaal betaalde termijnbedragen|betaalde voorschotten|te ontvangen|terug te ontvangen|bij te betalen|eindafrekening|eindsaldo|terugbetaling|terugstorting/i.test(text);
  if(settlementEvidence&&!classifiedCost&&data.page_type!=='meter_readings'){
   const totalCost=typeof data.total_energy_costs_eur==='number';
   const advances=typeof data.advances_paid_eur==='number';
   const refund=typeof data.refund_or_amount_due_eur==='number';
   const direction=['refund','due'].includes(data.settlement_direction);
   const signed=direction?(data.settlement_direction==='refund'?-Math.abs(data.refund_or_amount_due_eur):Math.abs(data.refund_or_amount_due_eur)):null;
   const difference=totalCost&&advances&&refund&&direction?Math.round((data.total_energy_costs_eur-data.advances_paid_eur-(typeof data.discount_eur==='number'?data.discount_eur:0)-signed)*100):null;
   if(!totalCost||!advances||!refund||!direction||Math.abs(difference)>2)candidates.push({i,mode:'retry_settlement',score:difference!==null&&Math.abs(difference)>2?10:4});
  }
 }
 const bestByPage=new Map();
 for(const candidate of candidates){const old=bestByPage.get(candidate.i);if(!old||candidate.score>old.score)bestByPage.set(candidate.i,candidate);}
 return [...bestByPage.values()].sort((a,b)=>b.score-a.score||a.i-b.i).slice(0,Math.max(0,Math.min(3,Number.isInteger(limit)?limit:0)));
}
export function selectCostRetries(results,pageTexts,limit=3){
 return selectInvoiceRetries(results,pageTexts,limit).filter(x=>x.mode==='retry_costs');
}
