import test from 'node:test';
import assert from 'node:assert/strict';
import {compareContracts,suggestAnnualUsage} from '../public/contract-calculator.js';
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

test('only full-year usage without feed-in is suggested for electricity',()=>{
 const data={billing_period:'01-01-2025 tot 01-01-2026',electricity_import_kwh:2000,electricity_feed_in_kwh:0,gas_m3:500};
 assert.deepEqual(suggestAnnualUsage(data),{electricity:2000,gas:500});
 assert.deepEqual(suggestAnnualUsage({...data,electricity_feed_in_kwh:100}),{electricity:null,gas:500});
 assert.deepEqual(suggestAnnualUsage({...data,billing_period:'01-01-2025 tot 01-06-2025'}),{electricity:null,gas:null});
 assert.deepEqual(suggestAnnualUsage({...data,billing_period:'31-02-2025 tot 01-03-2026'}),{electricity:null,gas:null});
});
