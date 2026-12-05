import test from 'node:test';
import assert from 'node:assert/strict';
import {normalizeInvoicePeriod} from '../src/period-overview.js';

test('normalizes Dutch month names and common date separators',()=>{
 assert.equal(normalizeInvoicePeriod('1 januari 2025 tot 1 januari 2026'),'01-01-2025 tot 01-01-2026');
 assert.equal(normalizeInvoicePeriod('01/01/2025 to 01/07/2025'),'01-01-2025 tot 01-07-2025');
});
test('rejects impossible, reversed, zero-length and implausibly long invoice periods',()=>{
 for(const period of ['31-02-2025 tot 01-03-2025','01-01-2025 tot 01-01-2025','02-01-2025 tot 01-01-2025','01-01-2020 tot 01-02-2023','garbage'])assert.equal(normalizeInvoicePeriod(period),null,period);
});
