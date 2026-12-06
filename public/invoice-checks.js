// Arithmetic checks, not a statistical accuracy score.
export function invoiceChecks(a){
 const n=v=>typeof v==='number'&&Number.isFinite(v);
 const cents=v=>Math.round(v*100);
 const check=(id,ready,ok)=>({id,status:!ready?'unknown':ok?'consistent':'conflict'});
 const only=a.electricity_only_invoice===true&&a.gas_total_eur==null&&a.gas_m3==null;
 const usage=[a.electricity_import_kwh,a.electricity_feed_in_kwh,a.electricity_net_kwh].every(n)&&a.electricity_import_kwh>=0&&a.electricity_feed_in_kwh>=0;
 const costs=n(a.electricity_total_eur)&&n(a.total_energy_costs_eur)&&(only||n(a.gas_total_eur));
 const settlement=[a.total_energy_costs_eur,a.advances_paid_eur,a.refund_or_amount_due_eur].every(n)&&a.advances_paid_eur>=0&&a.refund_or_amount_due_eur>=0&&(!n(a.discount_eur)||a.discount_eur>=0)&&['refund','due'].includes(a.settlement_direction);
 const signed=a.settlement_direction==='refund'?-Math.abs(a.refund_or_amount_due_eur):Math.abs(a.refund_or_amount_due_eur);
 const difference=settlement?cents(a.total_energy_costs_eur)-cents(a.advances_paid_eur)-(n(a.discount_eur)?cents(a.discount_eur):0)-cents(signed):null;
 // Validate the component breakdown only when every applicable component is present.
 // Fixed charges, feed-in charges/credits and tax reduction are signed explicitly.
 const electricityParts=[a.electricity_total_eur,a.electricity_supply_costs_eur,a.fixed_electricity_costs_eur,a.network_costs_eur,a.electricity_tax_eur,a.tax_reduction_eur];
 const noFeed=usage&&a.electricity_feed_in_kwh===0;
 const feedKnown=n(a.feed_in_costs_eur)&&n(a.feed_in_credit_eur);
 const electricityBreakdown=electricityParts.every(n)&&(feedKnown||noFeed);
 const electricitySum=electricityBreakdown?cents(a.electricity_supply_costs_eur)+cents(a.fixed_electricity_costs_eur)+cents(a.feed_in_costs_eur??0)-Math.abs(cents(a.feed_in_credit_eur??0))+cents(a.network_costs_eur)+cents(a.electricity_tax_eur)+cents(a.tax_reduction_eur):null;
 const gasParts=[a.gas_total_eur,a.gas_supply_costs_eur,a.fixed_gas_costs_eur,a.gas_network_costs_eur,a.gas_tax_eur];
 const gasBreakdown=!only&&gasParts.every(n);
 const gasSum=gasBreakdown?cents(a.gas_supply_costs_eur)+cents(a.fixed_gas_costs_eur)+cents(a.gas_network_costs_eur)+cents(a.gas_tax_eur):null;
 const breakdownReady=electricityBreakdown&&(only||gasBreakdown)&& (feedKnown||Math.abs(electricitySum-cents(a.electricity_total_eur))<=2);
 const breakdownOk=electricityBreakdown&&Math.abs(electricitySum-cents(a.electricity_total_eur))<=2&&
   (only||(gasBreakdown&&Math.abs(gasSum-cents(a.gas_total_eur))<=2));
 const rows=[
 check('meter',usage,Math.abs(a.electricity_import_kwh-a.electricity_feed_in_kwh-a.electricity_net_kwh)<=1),
 check('total',costs,Math.abs(cents(a.electricity_total_eur)+(only?0:cents(a.gas_total_eur))-cents(a.total_energy_costs_eur))<=2),
 check('breakdown',breakdownReady,breakdownOk),
 check('settlement',settlement&&(n(a.discount_eur)||Math.abs(difference)<=2),Math.abs(difference)<=2)
 ];
 return rows;
}
