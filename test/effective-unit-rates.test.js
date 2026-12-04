import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const html=readFileSync(new URL('../public/index.html',import.meta.url),'utf8');
const rate=Function(html.slice(html.indexOf('function effectiveUnitRate('),html.indexOf('function renderAnalysis('))+';return effectiveUnitRate;')();
test('effective rates include all invoice costs without counting advances',()=>{
 assert.equal(rate(95.43,1273).toFixed(5),'0.07496');
 assert.equal(rate(581.48,407.47).toFixed(5),'1.42705');
});
test('unknown or nonpositive usage does not produce a misleading rate',()=>{
 for(const usage of [0,-5,null,undefined,NaN])assert.equal(rate(100,usage),null);
 assert.equal(rate(null,100),null);
 assert.equal(rate(0,100),0);
 assert.equal(rate(-20,100),-0.2);
});
