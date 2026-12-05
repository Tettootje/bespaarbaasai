import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {readNewMonthlyAdvance,mergeSourceFields} from '../src/index.js';
test('explicit new monthly advance survives PDF filtering without mixing historical amounts',()=>{
 const html=readFileSync(new URL('../public/index.html',import.meta.url),'utf8');
 const start=html.indexOf('function filterPdfEvidence('),end=html.indexOf('async function pdfToDataUrls(',start);
 const filter=Function(html.slice(start,end)+';return filterPdfEvidence;')();
 const lines=['Je nieuwe termijnbedrag: € 18,00','Totaal betaalde termijnbedragen: € 363,00','Termijnbedrag € 30,00','Gemiddelde maandkosten € 14,85'];
 assert.deepEqual(readNewMonthlyAdvance(filter(lines)),[18]);
 assert.deepEqual(readNewMonthlyAdvance('Nieuw termijnbedrag per maand € 1.234,56'),[1234.56]);
 assert.deepEqual(readNewMonthlyAdvance('Nieuw termijnbedrag € 0,00'),[0]);
 assert.deepEqual(readNewMonthlyAdvance('Termijnbedrag € 30,00'),[]);
 assert.ok(html.includes('Nieuw termijnbedrag (per maand)'));
});
test('new monthly advance is independent of page classification and conflicts remain unknown',()=>{
 const pages=[{page_type:'other',pdf_new_monthly_advances:[18]},{page_type:'summary',advances_paid_eur:363}];
 const a=mergeSourceFields(pages);
 assert.equal(a.new_monthly_advance_eur,18);
 assert.equal(a.advances_paid_eur,363);
 assert.equal(mergeSourceFields([...pages,{pdf_new_monthly_advances:[19]}]).new_monthly_advance_eur,null);
 assert.equal(mergeSourceFields([{page_type:'summary',advances_paid_eur:363}]).new_monthly_advance_eur,null);
});
