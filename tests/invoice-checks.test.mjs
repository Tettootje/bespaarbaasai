import test from "node:test";
import assert from "node:assert/strict";
import {invoiceChecks} from "../public/invoice-checks.js";

const vandebron={
 electricity_import_kwh:3855,electricity_feed_in_kwh:3107,electricity_net_kwh:748,
 electricity_total_eur:417.59,gas_total_eur:714.77,total_energy_costs_eur:1132.36,
 electricity_supply_costs_eur:86.39,fixed_electricity_costs_eur:86.90,
 feed_in_costs_eur:347.61,feed_in_credit_eur:0,network_costs_eur:433.22,
 electricity_tax_eur:96.43,tax_reduction_eur:-632.96,
 gas_supply_costs_eur:175.43,fixed_gas_costs_eur:86.90,
 gas_network_costs_eur:176.07,gas_tax_eur:276.37,
 advances_paid_eur:2040,refund_or_amount_due_eur:907.64,settlement_direction:"refund"
};

const status=(rows,id)=>rows.find(row=>row.id===id)?.status;

test("Vandebron invoice: meter, totals, cost breakdown and refund reconcile",()=>{
 const rows=invoiceChecks(vandebron);
 for(const id of ["meter","total","breakdown","settlement"])assert.equal(status(rows,id),"consistent",id);
});

test("cost breakdown flags a changed tax amount",()=>{
 const rows=invoiceChecks({...vandebron,electricity_tax_eur:100});
 assert.equal(status(rows,"breakdown"),"conflict");
});

test("missing cost components remain unknown, not zero",()=>{
 const partial={...vandebron,feed_in_credit_eur:null};
 const rows=invoiceChecks(partial);
 assert.equal(status(rows,"breakdown"),"unknown");
});

test("electricity-only invoices can validate without gas fields",()=>{
 const electric={...vandebron,electricity_only_invoice:true,gas_total_eur:null,gas_m3:null,gas_supply_costs_eur:null,fixed_gas_costs_eur:null,gas_network_costs_eur:null,gas_tax_eur:null,total_energy_costs_eur:417.59,advances_paid_eur:500,refund_or_amount_due_eur:82.41};
 const rows=invoiceChecks(electric);
 assert.equal(status(rows,"breakdown"),"consistent");
});

test("negative PDF feed-in credit is deducted as a credit, not added as a cost",()=>{
 const credit={...vandebron,feed_in_credit_eur:-10,electricity_total_eur:407.59,total_energy_costs_eur:1122.36,refund_or_amount_due_eur:917.64};
 const rows=invoiceChecks(credit);
 for(const id of ["meter","total","breakdown","settlement"])assert.equal(status(rows,id),"consistent",id);
});

test("Pure Energie no-export invoice reconciles without filling absent feed-in fields",()=>{
 const a={electricity_only_invoice:true,electricity_import_kwh:1107,electricity_feed_in_kwh:0,electricity_net_kwh:1107,electricity_total_eur:178.22,total_energy_costs_eur:178.22,electricity_supply_costs_eur:162.87,fixed_electricity_costs_eur:72.63,network_costs_eur:430.18,electricity_tax_eur:144.60,tax_reduction_eur:-632.06,feed_in_costs_eur:null,feed_in_credit_eur:null};
 assert.equal(status(invoiceChecks(a),"breakdown"),"consistent");
 assert.equal(a.feed_in_costs_eur,null);
 assert.equal(a.feed_in_credit_eur,null);
 assert.equal(status(invoiceChecks({...a,electricity_total_eur:179.22}),"breakdown"),"unknown");
 assert.equal(status(invoiceChecks({...a,electricity_feed_in_kwh:10,electricity_net_kwh:1097}),"breakdown"),"unknown");
 assert.equal(status(invoiceChecks({...a,network_costs_eur:null}),"breakdown"),"unknown");
});
