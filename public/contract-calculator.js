// Compare like-for-like annual scenarios, not historic invoice totals.
// Rates must use the same tax/VAT basis and the same annual consumption.
export function compareContracts(usage,current,offer){
 const number=(v,min=0)=>typeof v==="number"&&Number.isFinite(v)&&v>=min&&v<=1e7;
 for(const k of ["electricity","gas"])if(!number(usage[k]))throw new Error("Vul het jaarverbruik in.");
 const calculate=c=>{
  for(const k of ["electricityRate","gasRate","fixed","feedCosts","feedCredit","discount","exitFee"])if(!number(c[k]))throw new Error("Vul alle contractbedragen in, ook nul.");
  const recurring=usage.electricity*c.electricityRate+usage.gas*c.gasRate+c.fixed+c.feedCosts-c.feedCredit;
  const round=v=>Math.round((v+Number.EPSILON)*100)/100;
  return {recurring:round(recurring),firstYear:round(recurring-c.discount+c.exitFee)};
 };
 const a=calculate(current),b=calculate(offer);
 return {current:a,offer:b,annualSavings:Math.round((a.recurring-b.recurring)*100)/100,firstYearSavings:Math.round((a.firstYear-b.firstYear)*100)/100};
}
