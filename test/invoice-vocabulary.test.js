import test from 'node:test';
import assert from 'node:assert/strict';
import {classifyInvoiceCost} from '../src/invoice-vocabulary.js';
test('common labels map to shared categories without supplier names',()=>{
 for(const [label,kind] of [['Netwerktarief','network'],['Capaciteitstarief','network'],['Vastrecht','fixed'],['Abonnementskosten levering','fixed'],['Beursprijs','supply'],['Inkoopvergoeding','supply'],['Teruggave energiebelasting','reduction'],['Energiebelasting','tax'],['Terugleverkosten','feed_in']]){
 assert.equal(classifyInvoiceCost({label,amount:10},'electricity'),kind,label);
 }
});
test('non-cost totals and credits cannot silently become supply costs',()=>{
 for(const label of ['Totaal elektriciteit','Subtotaal gas','Prijsplafond','Welkomstbonus','Termijnbedrag','Voorschot','Meterstand']){
 assert.equal(classifyInvoiceCost({label,kind:'supply',amount:10},'electricity'),null,label);
 }
 assert.equal(classifyInvoiceCost({label:'Terugleververgoeding',amount:-10},'electricity'),'feed_in_credit');
 assert.equal(classifyInvoiceCost({label:'Terugleververgoeding',amount:10},'electricity'),null);
});
