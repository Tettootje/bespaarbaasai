// Compare like-for-like annual scenarios, not historic invoice totals.
// Rates must use the same tax/VAT basis and the same annual consumption.
export function compareContracts(usage,current,offer,options={}){
 const gasApplicable=options.gasApplicable!==false;
 const number=(v,min=0)=>typeof v==="number"&&Number.isFinite(v)&&v>=min&&v<=1e7;
 for(const k of (gasApplicable?["electricity","gas"]:["electricity"]))if(!number(usage[k]))throw new Error("Vul het jaarverbruik in.");
 if(!["incl","excl"].includes(current.vatBasis)||!["incl","excl"].includes(offer.vatBasis))throw new Error("Kies voor beide contracten dezelfde prijsbasis: inclusief btw en energiebelasting, of exclusief.");
 if(current.vatBasis!==offer.vatBasis)throw new Error("De prijsbasis verschilt. Kies voor beide contracten dezelfde btw- en energiebelastingbasis.");
 const calculate=c=>{
  const contractFields=["electricityRate",...(gasApplicable?["gasRate"]:[]),"fixed","feedCosts","feedCredit","discount","exitFee"];
  for(const k of contractFields)if(!number(c[k]))throw new Error("Vul alle contractbedragen in, ook nul.");
  const electricity=usage.electricity*c.electricityRate,gas=gasApplicable?usage.gas*c.gasRate:null;
  const recurring=electricity+(gas??0)+c.fixed+c.feedCosts-c.feedCredit;
  const round=v=>Math.round((v+Number.EPSILON)*100)/100;
  return {electricity:round(electricity),gas:gas===null?null:round(gas),fixed:round(c.fixed),feedCosts:round(c.feedCosts),feedCredit:round(c.feedCredit),recurring:round(recurring),discount:round(c.discount),exitFee:round(c.exitFee),firstYear:round(recurring-c.discount+c.exitFee),vatBasis:c.vatBasis};
 };
 const a=calculate(current),b=calculate(offer);
 return {current:a,offer:b,annualSavings:Math.round((a.recurring-b.recurring)*100)/100,firstYearSavings:Math.round((a.firstYear-b.firstYear)*100)/100};
}

 // Only suggest usage from an approximately full-year invoice.
export function suggestAnnualUsage(data){
 const empty={electricity:null,gas:null};
 const parse=s=>{
  const m=s.match(/^(\d{2})-(\d{2})-(\d{4})$/);
  if(!m)return NaN;
  const d=new Date(Date.UTC(+m[3],+m[2]-1,+m[1]));
  return d.getUTCFullYear()===+m[3]&&d.getUTCMonth()===+m[2]-1&&d.getUTCDate()===+m[1]?d.getTime():NaN;
 };
 const period=String(data.billing_period||'').match(/^(\d{2}-\d{2}-\d{4})\s+tot\s+(\d{2}-\d{2}-\d{4})$/);
 if(!period)return empty;
 const days=(parse(period[2])-parse(period[1]))/86400000;
 if(!(days>=364&&days<=366))return empty;
 const valid=n=>typeof n==='number'&&Number.isFinite(n)&&n>=0;
 const notes=Array.isArray(data.observations)?data.observations:[];
 const conflict=field=>notes.includes("Tegenstrijdige bronwaarden voor "+field+".");
 if(conflict("billing_period"))return empty;
 const meterConflict=Array.isArray(data.invoice_checks)&&data.invoice_checks.some(c=>c?.id==="meter"&&c.status==="conflict");
 const netMismatch=valid(data.electricity_import_kwh)&&typeof data.electricity_net_kwh==="number"&&Number.isFinite(data.electricity_net_kwh)&&Math.abs(data.electricity_import_kwh-data.electricity_net_kwh)>1;
 return {
  electricity:!meterConflict&&!netMismatch&&!["electricity_import_kwh","electricity_feed_in_kwh","electricity_net_kwh"].some(conflict)&&valid(data.electricity_import_kwh)&&data.electricity_feed_in_kwh===0?data.electricity_import_kwh:null,
  gas:!conflict("gas_m3")&&valid(data.gas_m3)?data.gas_m3:null
 };
}
