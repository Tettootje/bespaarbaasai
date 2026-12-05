import test from 'node:test';
import assert from 'node:assert/strict';
import {invoiceChecks} from '../public/invoice-checks.js';
import {validateAnalysis} from '../src/index.js';
const a={electricity_only_invoice:true,electricity_import_kwh:1107,electricity_feed_in_kwh:0,electricity_net_kwh:1107,electricity_total_eur:178.22,total_energy_costs_eur:178.22,advances_paid_eur:363,refund_or_amount_due_eur:184.78,settlement_direction:'refund'};
const statuses=x=>invoiceChecks(x).map(r=>r.status);
test('electricity-only balanced bill with unknown discount',()=>assert.deepEqual(statuses(a),['consistent','consistent','unknown','consistent']));
test('missing data remains unknown, not zero',()=>assert.deepEqual(statuses({}),['unknown','unknown','unknown','unknown']));
test('arithmetic conflicts detected with explicit discount',()=>assert.deepEqual(statuses({...a,electricity_net_kwh:1000,total_energy_costs_eur:200,discount_eur:0}),['conflict','conflict','unknown','conflict']));
test('unknown discount prevents definitive settlement conflict',()=>assert.equal(statuses({...a,refund_or_amount_due_eur:180})[3],'unknown'));
test('server attaches same checks as browser',()=>{const result=validateAnalysis({...a});assert.deepEqual(result.invoice_checks,invoiceChecks(result));});

test('amount due uses the opposite sign convention to a refund',()=>{
 const due={electricity_only_invoice:true,electricity_import_kwh:100,electricity_feed_in_kwh:0,electricity_net_kwh:100,electricity_total_eur:250,total_energy_costs_eur:250,advances_paid_eur:200,discount_eur:0,refund_or_amount_due_eur:50,settlement_direction:'due'};
 assert.deepEqual(statuses(due),['consistent','consistent','unknown','consistent']);
});
test('settlement check allows at most two cents of rounding difference',()=>{
 assert.equal(statuses({...a,discount_eur:0,refund_or_amount_due_eur:184.80})[3],'consistent');
 assert.equal(statuses({...a,discount_eur:0,refund_or_amount_due_eur:184.81})[3],'conflict');
});
test('missing discount remains unknown when settlement arithmetic cannot be proven',()=>{
 const x={...a,refund_or_amount_due_eur:180};
 delete x.discount_eur;
 assert.equal(statuses(x)[3],'unknown');
});

test('negative import or feed-in readings are not treated as valid meter data',()=>{
 assert.equal(statuses({...a,electricity_import_kwh:-1})[0],'unknown');
 assert.equal(statuses({...a,electricity_feed_in_kwh:-1,electricity_net_kwh:1108})[0],'unknown');
});
test('negative advances, refund amounts and discounts invalidate settlement arithmetic',()=>{
 const due={...a,discount_eur:0,settlement_direction:'due',refund_or_amount_due_eur:50};
 assert.equal(statuses({...due,advances_paid_eur:-200})[3],'unknown');
 assert.equal(statuses({...due,refund_or_amount_due_eur:-50})[3],'unknown');
 assert.equal(statuses({...due,discount_eur:-10})[3],'unknown');
});

test('signed invoice totals can reconcile for a genuine credit invoice',()=>{
 const credit={...a,electricity_import_kwh:1000,electricity_feed_in_kwh:1500,electricity_net_kwh:-500,electricity_total_eur:-50,total_energy_costs_eur:-50,advances_paid_eur:100,discount_eur:0,refund_or_amount_due_eur:150};
 assert.deepEqual(statuses(credit),['consistent','consistent','unknown','consistent']);
 assert.equal(statuses({...credit,total_energy_costs_eur:50})[1],'conflict');
 assert.equal(statuses({...credit,refund_or_amount_due_eur:149})[3],'conflict');
 assert.equal(statuses({...credit,electricity_only_invoice:false,gas_total_eur:100,total_energy_costs_eur:50})[1],'consistent');
});

test('server warnings agree with browser checks at exact two-cent total tolerance',()=>{
 const base={electricity_total_eur:100,gas_total_eur:100,total_energy_costs_eur:200.02};
 for(const [total,expected] of [[200.02,false],[200.03,true],[199.98,false],[199.97,true]]){
  const result=validateAnalysis({...base,total_energy_costs_eur:total});
  assert.equal(result.observations.some(x=>x.includes('tellen niet op')),expected);
  assert.equal(result.invoice_checks.find(x=>x.id==='total').status,expected?'conflict':'consistent');
 }
});
test('server settlement warnings agree with browser checks at exact two-cent tolerance',()=>{
 for(const [refund,expected] of [[184.80,false],[184.81,true],[184.76,false],[184.75,true]]){
  const result=validateAnalysis({...a,discount_eur:0,refund_or_amount_due_eur:refund});
  assert.equal(result.observations.some(x=>x.includes('eindafrekening wijkt af')),expected);
  assert.equal(result.invoice_checks.find(x=>x.id==='settlement').status,expected?'conflict':'consistent');
 }
});
