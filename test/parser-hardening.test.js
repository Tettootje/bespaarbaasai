import test from 'node:test';
import assert from 'node:assert/strict';
import {readUniversalCostTable} from '../src/universal-cost-table.js';
import {readDynamicElectricityTable} from '../src/dynamic-electricity-table.js';
import {readBudgetPage,mergeSourceFields} from '../src/index.js';
test('universal parser rejects invalid and oversized inputs without throwing',()=>{
 for(const x of [null,undefined,123,{},'x'.repeat(30001)])assert.equal(readUniversalCostTable(x),null);
});
test('conflicting Budget summary amounts cannot become verified source totals',()=>{
 const s=['Budget Energie','Overzicht','Leveringskosten elektriciteit € 95,43','Leveringskosten elektriciteit € 96,43','Leveringskosten gas € 581,48','In mindering gebrachte termijnbedragen € -2.040,00','Totaal door u te ontvangen € 1.363,09'].join('\n');
 assert.equal(readBudgetPage(s),null);
});
test('equivalent date formats retain a single supply tariff',()=>{
 const p='01-01-2025 tot 01-01-2026';
 const a=mergeSourceFields([{page_type:'electricity_costs',cost_rows:[{commodity:'electricity',kind:'supply',label:'Leveringstarief',period:'2025-01-01 tot 2026-01-01',amount:20}],tariff_rows:[{commodity:'electricity',label:'Leveringstarief',period:p,unit:'kWh',basis:'per_unit',supply:.2,tax:null,vat_included:true}]}]);
 assert.equal(a.electricity_rate_eur_kwh,.2);
});
test('dynamic negative exchange price remains visible after cost reconciliation',()=>{
 const s=['Verbruiksoverzicht elektriciteit - 100% groen','Beursprijs (verbruik)','1-1-2025 tot 1-1-2026 100 -€ 0,10000 -€ 10,00','Inkoopvergoeding (verbruik)','1-1-2025 tot 1-1-2026 100 € 0,04000 € 4,00','Energiebelasting*','1-1-2025 tot 1-1-2026 100 € 0,10000 € 10,00','Opslag Duurzame Energie- en Klimaattransitie*','1-1-2025 tot 1-1-2026 100 € 0,00000 € 0,00','Vaste leveringskosten','1-1-2025 tot 1-1-2026 365 € 0,20000 € 73,00','Netbeheerkosten*','1-1-2025 tot 1-1-2026 365 € 1,00000 € 365,00','Vermindering energiebelasting*','1-1-2025 tot 1-1-2026 365 -€ 1,50000 -€ 547,50','Totale verbruikskosten elektriciteit € -105,50'].join('\n');
 const p=readDynamicElectricityTable(s);
 assert.equal(p?.pdf_cost_subtotal_eur,-105.50);
 assert.equal(p.tariff_rows.find(r=>r.label==='Beursprijs (verbruik)').supply,-.1);
});