// Read explicit whole-invoice figures from an identifiable multi-period overview.
// Never treat the financial overview's electricity/gas delivery charges as all-in totals.
const months=['januari','februari','maart','april','mei','juni','juli','augustus','september','oktober','november','december'];
export function normalizeInvoicePeriod(value){
 if(typeof value!=='string')return null;
 const date=s=>{
  const iso=s.match(/^(\\d{4})-(\\d{1,2})-(\\d{1,2})$/);
  const n=s.match(/^(\\d{1,2})[-./](\\d{1,2})[-./](\\d{4})$/);
  const w=s.match(/^(\\d{1,2})\\s+([a-z]+)\\s+(\\d{4})$/i);
  if(!iso&&!n&&!w)return null;
  const d=Number(iso?iso[3]:(n||w)[1]),m=Number(iso?iso[2]:(n?n[2]:months.indexOf(w[2].toLowerCase())+1)),y=Number(iso?iso[1]:(n||w)[3]);
  const t=new Date(Date.UTC(y,m-1,d));
  if(t.getUTCFullYear()!==y||t.getUTCMonth()!==m-1||t.getUTCDate()!==d)return null;
  return {text:String(d).padStart(2,'0')+'-'+String(m).padStart(2,'0')+'-'+y,time:t.getTime()};
 };
 const parts=value.trim().split(/\s+(?:tot|to)\s+/i);
 if(parts.length!==2)return null;
 const a=date(parts[0]),b=date(parts[1]);
 return a&&b&&b.time>a.time&&b.time-a.time<=1100*86400000?a.text+' tot '+b.text:null;
}
export function readPeriodOverview(text){
 if(typeof text!=='string'||text.length>30000)return null;
 const layouts=[...new Set(text.split('\n---PDF-LAYOUT---\n'))];
 const found=[];
 for(const layout of layouts){
  const lines=layout.split(/\r?\n/).map(x=>x.replace(/\s+/g,' ').trim()).filter(Boolean);
  if(!lines.some(x=>/^Meetperiodes elektriciteit en gas$/i.test(x)))continue;
  if(!lines.some(x=>/^Periode Datum Reden Totaal\s*incl\.?\s*btw$/i.test(x)))continue;
  const periods=[...new Set(lines.map(x=>x.match(/^Eindafrekening periode (.+)$/i)).filter(Boolean).map(m=>normalizeInvoicePeriod(m[1])).filter(Boolean))];
  if(periods.length!==1)continue;
  const values=label=>[...new Set(lines.map(x=>x.match(new RegExp('^=?\\s*Totaal '+label+'\\s+€?\\s*([−-]?[\\d.]+,\\d{2})$','i'))).filter(Boolean).map(m=>Number(m[1].replace(/\./g,'').replace(',','.').replace('−','-'))).filter(Number.isFinite))];
  const e=values('elektriciteit'),g=values('gas');
  if(e.length!==1||g.length!==1)continue;
  found.push({page_type:'summary',billing_period:periods[0],electricity_total_eur:e[0],gas_total_eur:g[0],total_energy_costs_eur:Math.round((e[0]+g[0])*100)/100,annual_total_fields:['electricity_total_eur','gas_total_eur','total_energy_costs_eur'],period_overview_verified:true});
 }
 const unique=[...new Map(found.map(x=>[JSON.stringify(x),x])).values()];
 return unique.length===1?unique[0]:null;
}

// Prefer the explicit annual overview only when it agrees with an independent
// invoice-wide total if one exists. Unverified AI subtotal guesses never win.
export function verifiedOverview(pages){
 const entries=pages.filter(p=>p?.period_overview_verified===true&&normalizeInvoicePeriod(p.billing_period)&&Number.isFinite(p.electricity_total_eur)&&Number.isFinite(p.gas_total_eur)&&Number.isFinite(p.total_energy_costs_eur)&&Math.round(p.electricity_total_eur*100)+Math.round(p.gas_total_eur*100)===Math.round(p.total_energy_costs_eur*100));
 if(!entries.length)return null;
 const keys=new Set(entries.map(p=>JSON.stringify([normalizeInvoicePeriod(p.billing_period),p.electricity_total_eur,p.gas_total_eur,p.total_energy_costs_eur])));
 if(keys.size!==1)return null;
 const p=entries[0];
 const other=pages.filter(x=>x?.period_overview_verified!==true&&(x?.page_type==='summary'||x?.annual_total_fields?.includes('total_energy_costs_eur'))&&Number.isFinite(x.total_energy_costs_eur));
 if(other.some(x=>Math.round(x.total_energy_costs_eur*100)!==Math.round(p.total_energy_costs_eur*100))&&!other.some(x=>Math.round(x.total_energy_costs_eur*100)===Math.round(p.total_energy_costs_eur*100)))return null;
 return p;
}
