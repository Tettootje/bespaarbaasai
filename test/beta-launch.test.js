import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const html=readFileSync(new URL('../public/index.html',import.meta.url),'utf8');
test('energy beta does not imply other categories are available',()=>{
 assert.ok(html.includes('Gratis energie-bèta'));
 for(const label of ['Verzekeringen','Internet & telefoon','Wonen','Overige facturen','Contractmomenten'])assert.ok(html.includes('<h3>'+label+'</h3><small class="muted">Nog niet beschikbaar</small>'));
});
test('beta upload requires acknowledgment of anonymized test invoices',()=>{
 assert.ok(html.includes('Ik bevestig dat ik een geanonimiseerde testrekening gebruik'));
 assert.ok(html.includes('uitsluitend geanonimiseerde testrekeningen'));
 assert.ok(html.includes('Overige technische logs en accountinstellingen zijn nog niet volledig gecontroleerd'));
 assert.ok(html.includes('id="analyze" type="button" disabled'));
});
test('responsive analysis tables have contained horizontal scrolling',()=>{
 assert.ok(html.includes('.analysis-table{display:block;max-width:100%;overflow-x:auto'));
 assert.ok(html.includes('minmax(min(100%,170px),1fr)'));
 assert.ok(html.includes('name="viewport"'));
});
