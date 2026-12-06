import test from 'node:test';
import assert from 'node:assert/strict';
import {compareContracts,suggestAnnualUsage} from '../public/contract-calculator.js';
const current={electricityRate:.3,gasRate:1.2,fixed:180,feedCosts:0,feedCredit:0,discount:0,exitFee:0,vatBasis:"incl"};
test('annual comparison separates recurring and one-time savings',()=>{
 const r=compareContracts({electricity:2000,gas:500},current,{...current,electricityRate:.25,discount:100,exitFee:50});
 assert.equal(r.annualSavings,100);assert.equal(r.firstYearSavings,150);assert.equal(r.current.electricity,600);assert.equal(r.current.gas,600);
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

test('comparison refuses different VAT and energy-tax bases',()=>{
 assert.throws(()=>compareContracts({electricity:2000,gas:500},current,{...current,vatBasis:'excl'}),/prijsbasis verschilt/i);
 assert.throws(()=>compareContracts({electricity:2000,gas:500},{...current,vatBasis:null},current),/prijsbasis/i);
});
test('comparison exposes recurring and one-time components',()=>{
 const r=compareContracts({electricity:1000,gas:100},current,{...current,fixed:100,feedCosts:40,feedCredit:10,discount:30,exitFee:20});
 assert.equal(r.offer.fixed,100);assert.equal(r.offer.feedCosts,40);assert.equal(r.offer.feedCredit,10);assert.equal(r.offer.discount,30);assert.equal(r.offer.exitFee,20);
});

test('Vandebron solar invoice: do not infer billed electricity from gross import',()=>{
 const invoice={billing_period:'07-08-2024 tot 07-08-2025',electricity_import_kwh:3855,electricity_feed_in_kwh:3107,gas_m3:394};
 assert.deepEqual(suggestAnnualUsage(invoice),{electricity:null,gas:394});
});

test('annual usage suggestion requires explicit zero feed-in and numeric readings',()=>{
 const base={billing_period:'01-01-2025 tot 01-01-2026',electricity_import_kwh:2000,gas_m3:500};
 assert.deepEqual(suggestAnnualUsage({...base}),{electricity:null,gas:500});
 assert.deepEqual(suggestAnnualUsage({...base,electricity_feed_in_kwh:0}),{electricity:2000,gas:500});
 assert.deepEqual(suggestAnnualUsage({...base,electricity_feed_in_kwh:0,electricity_import_kwh:'2000'}),{electricity:null,gas:500});
 assert.deepEqual(suggestAnnualUsage({...base,electricity_feed_in_kwh:0,gas_m3:-1}),{electricity:2000,gas:null});
});
test('annual usage suggestion accepts leap-year full periods',()=>{
 const invoice={billing_period:'01-01-2024 tot 01-01-2025',electricity_import_kwh:2100,electricity_feed_in_kwh:0,gas_m3:400};
 assert.deepEqual(suggestAnnualUsage(invoice),{electricity:2100,gas:400});
});

test('electricity-only comparison does not require or fabricate gas usage and prices',()=>{
 const electricityOnly={electricityRate:.22,fixed:100,feedCosts:0,feedCredit:0,discount:0,exitFee:0,vatBasis:'incl'};
 const r=compareContracts({electricity:1107},electricityOnly,{...electricityOnly,electricityRate:.20},{gasApplicable:false});
 assert.equal(r.current.electricity,243.54);
 assert.equal(r.current.gas,null);
 assert.equal(r.current.recurring,343.54);
 assert.equal(r.annualSavings,22.14);
 assert.throws(()=>compareContracts({electricity:1107},electricityOnly,{...electricityOnly,electricityRate:.20}),/jaarverbruik/i);
});

test('annual usage suggestion blocks unresolved meter conflicts and preserves independent gas usage',()=>{
 const base={billing_period:'01-01-2025 tot 01-01-2026',electricity_import_kwh:2000,electricity_feed_in_kwh:0,electricity_net_kwh:2000,gas_m3:500};
 assert.deepEqual(suggestAnnualUsage({...base,electricity_net_kwh:1800}),{electricity:null,gas:500});
 assert.deepEqual(suggestAnnualUsage({...base,invoice_checks:[{id:'meter',status:'conflict'}]}),{electricity:null,gas:500});
 assert.deepEqual(suggestAnnualUsage({...base,observations:['Tegenstrijdige bronwaarden voor gas_m3.']}),{electricity:2000,gas:null});
 assert.deepEqual(suggestAnnualUsage({...base,observations:['Tegenstrijdige bronwaarden voor billing_period.']}),{electricity:null,gas:null});
});
