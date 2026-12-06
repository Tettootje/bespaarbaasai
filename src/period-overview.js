// Read explicit whole-invoice figures from an identifiable multi-period overview.
// Never treat the financial overview's electricity/gas delivery charges as all-in totals.
const months=['januari','februari','maart','april','mei','juni','juli','augustus','september','oktober','november','december'];
const monthNumbers=new Map([
 ['jan',1],['januari',1],['january',1],
 ['feb',2],['februari',2],['february',2],
 ['mrt',3],['maa',3],['mar',3],['maart',3],['march',3],
 ['apr',4],['april',4],
 ['mei',5],['may',5],
 ['jun',6],['juni',6],['june',6],
 ['jul',7],['juli',7],['july',7],
 ['aug',8],['augustus',8],['august',8],
 ['sep',9],['sept',9],['september',9],
 ['okt',10],['oct',10],['oktober',10],['october',10],
 ['nov',11],['november',11],
 ['dec',12],['december',12]
]);
export function normalizeInvoicePeriod(value){
 if(typeof value!=='string')return null;
 const monthNumber=s=>monthNumbers.get(s.toLowerCase().replace(/\\.$/,''));
 const date=s=>{
  const iso=s.match(/^(\\d{4})-(\\d{1,2})-(\\d{1,2})$/);
  const n=s.match(/^(\\d{1,2})[-./](\\d{1,2})[-./](\\d{4})$/);
  const w=s.match(/^(\\d{1,2})\\s+([a-z.]+)\\s+(\\d{4})$/i);
  if(!iso&&!n&&!w)return null;
  const d=Number(iso?iso[3]:(n||w)[1]),m=Number(iso?iso[2]:(n?n[2]:monthNumber(w[2]))),y=Number(iso?iso[1]:(n||w)[3]);
  const t=new Date(Date.UTC(y,m-1,d));
  if(!Number.isInteger(m)||m<1||m>12||t.getUTCFullYear()!==y||t.getUTCMonth()!==m-1||t.getUTCDate()!==d)return null;
  return {text:String(d).padStart(2,'0')+'-'+String(m).padStart(2,'0')+'-'+y,time:t.getTime()};
 };
 const parts=value.trim().split(/\\s+(?:t\\/m|tot|to)\\s+/i);
 if(parts.length!==2)return null;
 let a=date(parts[0]),b=date(parts[1]);
 // Some suppliers label a charge period by whole months (e.g. "sep 2023 t/m aug 2024").
 // Normalize that explicit month span to its first and last calendar days so
 // these cost rows can be reconciled without pretending it is the invoice's meter period.
 if(!a||!b){
  const monthYear=s=>{const m=s.trim().match(/^([a-z.]+)\\s+(\\d{4})$/i);if(!m)return null;const month=monthNumber(m[1]),year=Number(m[2]);return Number.isInteger(month)&&month>=1&&month<=12&&year>=1900&&year<=2200?{month,year}:null;};
  const first=monthYear(parts[0]),last=monthYear(parts[1]);
  if(!first||!last)return null;
  const firstDate=new Date(Date.UTC(first.year,first.month-1,1));
  const lastDate=new Date(Date.UTC(last.year,last.month,0));
  a={text:'01-'+String(first.month).padStart(2,'0')+'-'+first.year,time:firstDate.getTime()};
  b={text:String(lastDate.getUTCDate()).padStart(2,'0')+'-'+String(last.month).padStart(2,'0')+'-'+last.year,time:lastDate.getTime()};
 }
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
