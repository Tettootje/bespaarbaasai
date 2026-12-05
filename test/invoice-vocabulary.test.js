import test from 'node:test';
import assert from 'node:assert/strict';
import {classifyInvoiceCost} from '../src/invoice-vocabulary.js';
test('common labels map to shared categories without supplier names',()=>{
 for(const [label,kind] of [['Netwerktarief','network'],['Capaciteitstarief','network'],['Vastrecht','fixed'],['Abonnementskosten levering','fixed'],['Beursprijs','supply'],['Inkoopvergoeding','supply'],['Teruggave energiebelasting',null],['Energiebelasting','tax'],['Terugleverkosten','feed_in']]){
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

test('cost classification keeps credits and reductions signed and commodity-specific',()=>{
 assert.equal(classifyInvoiceCost({label:'Terugleververgoeding',amount:-25},'electricity'),'feed_in_credit');
 assert.equal(classifyInvoiceCost({label:'Terugleververgoeding',amount:25},'electricity'),null);
 assert.equal(classifyInvoiceCost({label:'Terugleververgoeding',amount:-25},'gas'),null);
 assert.equal(classifyInvoiceCost({label:'Heffingskorting energiebelasting',amount:-500},'electricity'),'reduction');
 assert.equal(classifyInvoiceCost({label:'Heffingskorting energiebelasting',amount:500},'electricity'),null);
 assert.equal(classifyInvoiceCost({label:'Heffingskorting energiebelasting',amount:-500},'gas'),null);
});
test('unicode and whitespace variants are normalized before label matching',()=>{
 assert.equal(classifyInvoiceCost({label:'  NETWERK   TARIEF  ',amount:12},'electricity'),'network');
 assert.equal(classifyInvoiceCost({label:'Vaste leveringskosten',amount:12},'gas'),'fixed');
});
