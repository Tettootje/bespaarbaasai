import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const html=readFileSync(new URL('../public/index.html',import.meta.url),'utf8');
test('analysis button remains disabled during active analysis',()=>{
 const source=html.slice(html.indexOf('function refreshButton()'),html.indexOf('const MAX_UPLOAD_PAGES='));
 const run=Function('analysisRunning','selectedFiles','consent','analyzeButton',source+';refreshButton();return analyzeButton.disabled;');
 assert.equal(run(true,[{}],{checked:true},{}),true);
 assert.equal(run(false,[{}],{checked:true},{}),false);
 assert.equal(run(false,[{}],{checked:false},{}),true);
});
test('settlement check can reconcile without inventing a discount',async()=>{
 const {invoiceChecks}=await import('../public/invoice-checks.js');
 const run=data=>invoiceChecks(data).find(x=>x.id==='settlement').status;
 const a={total_energy_costs_eur:1200,advances_paid_eur:1500,refund_or_amount_due_eur:300,settlement_direction:'refund',discount_eur:null};
 assert.equal(run(a),'consistent');
 assert.equal(a.discount_eur,null);
 assert.equal(run({...a,settlement_direction:'due'}),'unknown');
 assert.equal(run({...a,refund_or_amount_due_eur:299}),'unknown');
 assert.equal(run({...a,advances_paid_eur:900,settlement_direction:'due'}),'consistent');
 assert.equal(run({...a,discount_eur:0,refund_or_amount_due_eur:299}),'conflict');
 assert.ok(html.includes('data.invoice_checks'));
 assert.ok(html.includes('invoiceChecks(corrected)'));
});
