import test from 'node:test';
import assert from 'node:assert/strict';
import {extractMeterPeriodRanges,combineRetryFields,validateAnalysis} from '../src/index.js';

test('meter date ranges must be real and strictly increasing',()=>{
 const text=[
 'Startdatum 01-01-2025 Einddatum 01-07-2025',
 'Startdatum 01-07-2025 Einddatum 01-01-2025',
 'Startdatum 01-01-2025 Einddatum 01-01-2025',
 'Startdatum 31-02-2025 Einddatum 01-03-2025',
 'Startdatum 01-07-2025 Einddatum 01-01-2026'
 ].join('\n');
 assert.deepEqual(extractMeterPeriodRanges(text),[
 {start:'01-01-2025',end:'01-07-2025'},
 {start:'01-07-2025',end:'01-01-2026'}
 ]);
});

test('retry cannot certify annual meter volumes with invalid or overlapping periods',()=>{
 const original={page_type:'meter_readings',billing_period:'01-01-2025 tot 01-01-2026'};
 const valid=[{start:'01-01-2025',end:'01-07-2025'},{start:'01-07-2025',end:'01-01-2026'}];
 const retry=ranges=>combineRetryFields(original,{meter_period_ranges:ranges,electricity_import_kwh:1000},'meter');
 assert.ok(retry(valid).annual_total_fields.includes('electricity_import_kwh'));
 for(const extra of [{start:'01-07-2025',end:'01-07-2025'},{start:'31-02-2025',end:'01-03-2025'},{start:'01-06-2025',end:'01-08-2025'},{start:'01-08-2025',end:'01-06-2025'}]){
  assert.ok(!retry([...valid,extra]).annual_total_fields?.includes('electricity_import_kwh'));
 }
});
test('invalid negative meter volumes do not produce a derived net usage',()=>{
 for(const a of [{electricity_import_kwh:-10,electricity_feed_in_kwh:5},{electricity_import_kwh:10,electricity_feed_in_kwh:-5}]){
  assert.equal(validateAnalysis(a).electricity_net_kwh,undefined);
 }
});
