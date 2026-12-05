// Read explicit settlement totals only when all three amounts reconcile.
export function readDynamicSettlement(text){
 if(typeof text!=='string'||text.length>30000)return null;
 const found=[];
 for(const layout of [...new Set(text.split('\n---PDF-LAYOUT---\n'))]){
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
  // Do not infer the absence of gas or other charges from the electricity line.
  const subtotal=read(/^Subtotaal \(incl\. btw\)\s+€\s*(-?[\d.]+,\d{2})$/i);
  const signed=due===null?-refund:due;
  if(subtotal===null||Math.round(subtotal*100)!==Math.round(signed*100)||Math.round(costs*100)-Math.round(advances*100)!==Math.round(signed*100))continue;
  if(lines.some(x=>/^Verbruikskosten gas\b/i.test(x)))continue;
  found.push({page_type:'summary',electricity_total_eur:costs,total_energy_costs_eur:costs,advances_paid_eur:advances,refund_or_amount_due_eur:Math.abs(signed),settlement_direction:due===null?'refund':'due'});
 }
 const unique=[...new Map(found.map(x=>[JSON.stringify(x),x])).values()];
 return unique.length===1?unique[0]:null;
}
