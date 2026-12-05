// Arithmetic checks, not a statistical accuracy score.
export function invoiceChecks(a){
 const n=v=>typeof v==='number'&&Number.isFinite(v);
 const cents=v=>Math.round(v*100);
 const check=(id,ready,ok)=>({id,status:!ready?'unknown':ok?'consistent':'conflict'});
 const only=a.electricity_only_invoice===true&&a.gas_total_eur==null&&a.gas_m3==null;
 const usage=[a.electricity_import_kwh,a.electricity_feed_in_kwh,a.electricity_net_kwh].every(n)&&a.electricity_import_kwh>=0&&a.electricity_feed_in_kwh>=0;
 const costs=n(a.electricity_total_eur)&&a.electricity_total_eur>=0&&n(a.total_energy_costs_eur)&&a.total_energy_costs_eur>=0&&(only||(n(a.gas_total_eur)&&a.gas_total_eur>=0));
 const settlement=[a.total_energy_costs_eur,a.advances_paid_eur,a.refund_or_amount_due_eur].every(n)&&a.total_energy_costs_eur>=0&&a.advances_paid_eur>=0&&a.refund_or_amount_due_eur>=0&&(!n(a.discount_eur)||a.discount_eur>=0)&&['refund','due'].includes(a.settlement_direction);
 const signed=a.settlement_direction==='refund'?-Math.abs(a.refund_or_amount_due_eur):Math.abs(a.refund_or_amount_due_eur);
 const difference=settlement?cents(a.total_energy_costs_eur)-cents(a.advances_paid_eur)-(n(a.discount_eur)?cents(a.discount_eur):0)-cents(signed):null;
 const rows=[
 check('meter',usage,Math.abs(a.electricity_import_kwh-a.electricity_feed_in_kwh-a.electricity_net_kwh)<=1),
 check('total',costs,Math.abs(cents(a.electricity_total_eur)+(only?0:cents(a.gas_total_eur))-cents(a.total_energy_costs_eur))<=2),
 check('settlement',settlement&&(n(a.discount_eur)||Math.abs(difference)<=2),Math.abs(difference)<=2)
 ];
 return rows;
}
