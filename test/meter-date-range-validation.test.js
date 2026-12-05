import test from 'node:test';
import assert from 'node:assert/strict';
import {extractMeterPeriodRanges} from '../src/index.js';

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
