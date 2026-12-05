import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';

test('PDF evidence filter retains Dutch energy supplier names and common invoice headings',()=>{
 const html=readFileSync(new URL('../public/index.html',import.meta.url),'utf8');
 const start=html.indexOf('function filterPdfEvidence('),end=html.indexOf('async function pdfToDataUrls(',start);
 assert.ok(start>=0&&end>start);
 const filter=Function(html.slice(start,end)+';return filterPdfEvidence;')();
 const lines=['Vattenfall','Eneco','Essent','Greenchoice','Oxxio','ENGIE','Pure Energie','UnitedConsumers','Mega','Innova Energie','NextEnergy','Vandebron','Frank Energie','Jaarafrekening 2025','Netbeheerkosten € 125,00','Energiebelasting gas € 250,00','Niet relevante persoonlijke notitie'];
 const result=filter(lines);
 for(const line of lines.slice(0,-1))assert.ok(result.includes(line),line);
 assert.ok(!result.includes('Niet relevante persoonlijke notitie'));
});

test('PDF evidence filter retains known supplier website identifiers',()=>{
 const html=readFileSync(new URL('../public/index.html',import.meta.url),'utf8');
 const start=html.indexOf('function filterPdfEvidence('),end=html.indexOf('async function pdfToDataUrls(',start);
 const filter=Function(html.slice(start,end)+';return filterPdfEvidence;')();
 assert.ok(filter(['www.vattenfall.nl/klantenservice']).includes('www.vattenfall.nl/klantenservice'));
 assert.ok(filter(['www.eneco.nl']).includes('www.eneco.nl'));
});
