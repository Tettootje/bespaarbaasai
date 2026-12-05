import test from 'node:test';
import assert from 'node:assert/strict';
import { mergeTariffEvidence, mergeSourceFields, validateAnalysis } from '../src/index.js';

const period='01-01-2025 tot 01-01-2026';
const row={commodity:'electricity',period,label:'Leveringstarief',supply:-0.025,tax:null,unit:'kWh',basis:'per_unit',vat_included:true};
test('negative electricity supply rate survives evidence merging and invoice analysis',()=>{
 assert.equal(mergeTariffEvidence([row])[0].supply,-0.025);
 const result=mergeSourceFields([{page_type:'electricity_costs',tariff_rows:[row],cost_rows:[{commodity:'electricity',kind:'supply',label:'Leveringstarief',period,amount:-2.50}]}]);
 assert.equal(result.electricity_rate_eur_kwh,-0.025);
});
test('negative electricity tax and negative gas supply are not accepted',()=>{
 assert.deepEqual(mergeTariffEvidence([{...row,label:'Energiebelasting',supply:null,tax:-0.025}]),[]);
 assert.deepEqual(mergeTariffEvidence([{...row,commodity:'gas',unit:'m³'}]),[]);
});
test('conflicting signed rates remain unresolved',()=>{
 assert.deepEqual(mergeTariffEvidence([row,{...row,supply:0.025}]),[]);
});

test('final validation retains negative electricity tariff but rejects negative tax and gas',()=>{
 const result=validateAnalysis({tariff_rows:[row,{...row,commodity:'gas',unit:'m³'},{...row,supply:null,tax:-0.025}]});
 assert.deepEqual(result.tariff_rows,[row]);
});
test('net annual electricity export remains negative',()=>{
 const result=validateAnalysis({electricity_import_kwh:1000,electricity_feed_in_kwh:1500,electricity_total_eur:-50});
 assert.equal(result.electricity_net_kwh,-500);
 assert.equal(result.electricity_total_eur,-50);
});

test('tariff evidence rejects impossible dates and tax credit labels',()=>{
 for(const invalid of [{...row,period:'31-02-2025 tot 01-03-2025'},{...row,period:'01-03-2025 tot 01-02-2025'},{...row,label:'Heffingskorting energiebelasting',supply:null,tax:0.1},{...row,label:'Teruggave energiebelasting',supply:null,tax:0.1}])assert.deepEqual(mergeTariffEvidence([invalid]),[]);
});

test('identical tariff duplicates coalesce and prefer explicit VAT evidence',()=>{
 const merged=mergeTariffEvidence([{...row,vat_included:null},{...row,vat_included:true},{...row,vat_included:null}]);
 assert.equal(merged.length,1);
 assert.equal(merged[0].supply,-0.025);
 assert.equal(merged[0].vat_included,true);
});
test('conflicting VAT inclusion evidence is withheld',()=>{
 assert.deepEqual(mergeTariffEvidence([{...row,vat_included:true},{...row,vat_included:false}]),[]);
});
test('different valid tariff periods remain separate',()=>{
 const merged=mergeTariffEvidence([row,{...row,period:'01-07-2025 tot 01-01-2026',supply:0.18}]);
 assert.equal(merged.length,2);
 assert.deepEqual(merged.map(x=>x.supply),[-0.025,0.18]);
});

test('final validation rejects malformed tariff metadata and empty price rows',()=>{
 const result=validateAnalysis({tariff_rows:[
  row,
  {...row,period:'31-02-2025 tot 01-03-2025'},
  {...row,unit:'m³'},
  {...row,basis:'per_month'},
  {...row,supply:null},
  {...row,supply:0.1,tax:0.2,period:'01-01-2025 tot 01-01-2026'}
 ]});
 assert.deepEqual(result.tariff_rows,[row]);
});
test('final validation permits an explicitly unknown tariff period but not malformed dates',()=>{
 const result=validateAnalysis({tariff_rows:[{...row,period:null},{...row,period:'32-01-2025 tot 01-01-2026'}]});
 assert.deepEqual(result.tariff_rows,[{...row,period:null}]);
});

test('equivalent calendar periods deduplicate identical tariffs and reject conflicting prices',()=>{
 const alternate={...row,period:'2025-01-01 tot 2026-01-01'};
 assert.deepEqual(mergeTariffEvidence([row,alternate]),[row]);
 assert.deepEqual(mergeTariffEvidence([row,{...alternate,supply:0.1}]),[]);
 assert.deepEqual(mergeTariffEvidence([row,{...alternate,vat_included:false}]),[]);
});
