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
test('settlement check can reconcile without inventing a discount',()=>{
 const start=html.indexOf("  if(known('total_energy_costs_eur','advances_paid_eur','discount_eur','refund_or_amount_due_eur'))");
 const end=html.indexOf("  const edit=",start);
 assert.ok(start>=0&&end>start);
 const check=Function('data','known','addCheck','euro',html.slice(start,end));
 const run=data=>{const notes=[];check(data,(...keys)=>keys.every(k=>Number.isFinite(data[k])),m=>notes.push(m),String);return notes.join(' ');};
 const a={total_energy_costs_eur:1200,advances_paid_eur:1500,refund_or_amount_due_eur:300,settlement_direction:'refund',discount_eur:null};
 assert.match(run(a),/sluiten aan/);
 assert.equal(a.discount_eur,null);
 assert.match(run({...a,settlement_direction:'due'}),/verschil/);
 assert.match(run({...a,refund_or_amount_due_eur:299}),/verschil/);
 assert.match(run({...a,advances_paid_eur:900,settlement_direction:'due'}),/sluiten aan/);
});
