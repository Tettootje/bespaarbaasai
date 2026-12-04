import test from 'node:test';
import assert from 'node:assert/strict';
import {compareContracts} from '../public/contract-calculator.js';
const current={electricityRate:.3,gasRate:1.2,fixed:180,feedCosts:0,feedCredit:0,discount:0,exitFee:0};
test('annual comparison separates recurring and one-time savings',()=>{
 const r=compareContracts({electricity:2000,gas:500},current,{...current,electricityRate:.25,discount:100,exitFee:50});
 assert.equal(r.annualSavings,100);assert.equal(r.firstYearSavings,150);
});
test('missing tariff is not zero',()=>assert.throws(()=>compareContracts({electricity:2000,gas:500},current,{...current,gasRate:null})));
test('feed-in credits and costs remain separate',()=>{
 const r=compareContracts({electricity:0,gas:0},current,{...current,feedCosts:200,feedCredit:50});
 assert.equal(r.annualSavings,-150);
});
