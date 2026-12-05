import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';

const html=readFileSync(new URL('../public/index.html',import.meta.url),'utf8');
const start=html.indexOf('function filterPdfEvidence(lines){');
const end=html.indexOf('\nasync function pdfToDataUrls',start);
assert.ok(start>=0&&end>start,'browser PDF evidence filter exists');
const filter=Function(html.slice(start,end)+';return filterPdfEvidence;')();

test('Vandebron financial summary rows survive PDF evidence filtering',()=>{
 const lines=[
  'In rekening gebracht € -2.040,00',
  'Elektriciteit € 520,90',
  'Gas € 262,33',
  'Energiebelasting € 372,80',
  'Netbeheerkosten € 609,29',
  'Totaal incl BTW € 1.132,36',
  'Je ontvangt: € 907,64',
  'Werkelijk verbruik Enkel 748 kWh Enkel 394 m³'
 ];
 const result=filter(lines);
 for(const line of lines)assert.ok(result.includes(line),'summary line must survive filtering');
});

test('Vandebron monthly advance heading and multi-column rows survive filtering',()=>{
 const lines=[
  'In rekening gebrachte termijnbedragen',
  'Aug 2024 € 170,00 Dec 2024 € 170,00 Apr 2025 € 170,00',
  'Sep 2024 € 170,00 Jan 2025 € 170,00 Mei 2025 € 170,00',
  'Okt 2024 € 170,00 Feb 2025 € 170,00 Jun 2025 € 170,00',
  'Nov 2024 € 170,00 Mrt 2025 € 170,00 Jul 2025 € 170,00'
 ];
 const result=filter(lines);
 for(const line of lines)assert.ok(result.includes(line),'monthly advance line must survive filtering');
});

test('gas meter reading with correction factor survives filtering',()=>{
 const line='Gas 68.304 68.429 125 m³ 1,021099895';
 assert.ok(filter([line]).includes(line));
});

test('Pure Energie summary rows remain supported',()=>{
 const lines=[
  'Verbruikskosten elektriciteit - 100% groen € 178,22',
  'Af: In rekening gebrachte termijnbedragen € -363,00',
  'Subtotaal (incl. btw) € -184,78',
  'Door je te ontvangen € 184,78',
  'Totaal betaalde termijnbedragen: € 363,00'
 ];
 const result=filter(lines);
 for(const line of lines)assert.ok(result.includes(line),'Pure Energie summary line must survive filtering');
});

test('two-column summary text retains advance amount and consumption when merged onto one PDF line',()=>{
 const line='In rekening gebracht € -2.040,00 Werkelijk verbruik Enkel 748 kWh Enkel 394 m³';
 const result=filter([line]);
 assert.ok(result.includes(line));
});
