import test from 'node:test';
import assert from 'node:assert/strict';
import {classifyInvoiceCost} from '../src/invoice-vocabulary.js';

test('explicit negative electricity tax reduction labels are classified',()=>{
 for(const label of ['Vermindering energiebelasting','Heffingskorting energiebelasting','Belastingvermindering energiebelasting']){
  assert.equal(classifyInvoiceCost({label,amount:-500},'electricity'),'reduction');
 }
});
test('positive or ambiguous tax reductions and gas reductions are withheld',()=>{
 assert.equal(classifyInvoiceCost({label:'Heffingskorting energiebelasting',amount:500},'electricity'),null);
 assert.equal(classifyInvoiceCost({label:'Vermindering energiebelasting',amount:-500},'gas'),null);
});
