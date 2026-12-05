import test from 'node:test';
import assert from 'node:assert/strict';
import {sumCoveredElectricityMeters} from '../src/period-cost-table.js';
const page=(period,imp,feed)=>({period,period_meter_verified:true,period_meter:{period,import_kwh:imp,feed_kwh:feed}});
const full='01-01-2025 tot 01-01-2026';
const first=page('01-01-2025 tot 01-07-2025',500,800);
const second=page('01-07-2025 tot 01-01-2026',400,300);
test('adjacent meter periods and identical duplicates preserve net export',()=>{
 assert.deepEqual(sumCoveredElectricityMeters([second,first,first],full),{electricity_import_kwh:900,electricity_feed_in_kwh:1100,electricity_net_kwh:-200});
});
test('overlapping, missing, conflicting or zero-length periods are rejected',()=>{
 for(const pages of [[first],[first,page('01-06-2025 tot 01-01-2026',400,300)],[first,second,{...first,period_meter:{...first.period_meter,import_kwh:501}}],[first,second,page('01-07-2025 tot 01-07-2025',100,0)]])assert.equal(sumCoveredElectricityMeters(pages,full),null);
});
