import test from "node:test";
import assert from "node:assert/strict";
import { validateAnalysis } from "../src/index.js";

test("calculates net electricity use from import minus feed-in", () => {
  const result = validateAnalysis({
    electricity_import_kwh: 2000,
    electricity_feed_in_kwh: 1500,
    electricity_net_kwh: null,
    observations: []
  });
  assert.equal(result.electricity_net_kwh, 500);
  assert.ok(result.observations.some(x => x.includes("berekend")));
});

test("preserves invoice totals and flags a mismatch", () => {
  const result = validateAnalysis({
    electricity_total_eur: 400,
    gas_total_eur: 600,
    total_energy_costs_eur: 1200,
    observations: []
  });
  assert.equal(result.total_energy_costs_eur, 1200);
  assert.ok(result.observations.some(x => x.includes("Bronbedragen zijn behouden")));
});

test("checks refund arithmetic without changing extracted amounts", () => {
  const result = validateAnalysis({
    total_energy_costs_eur: 1000,
    advances_paid_eur: 1300,
    discount_eur: 200,
    refund_or_amount_due_eur: 500,
    settlement_direction: "refund",
    observations: []
  });
  assert.equal(result.refund_or_amount_due_eur, 500);
  assert.equal(result.observations.length, 0);
});

test("flags inconsistent settlement and preserves source amount", () => {
  const result = validateAnalysis({
    total_energy_costs_eur: 1000,
    advances_paid_eur: 800,
    discount_eur: 200,
    refund_or_amount_due_eur: 500,
    settlement_direction: "refund",
    observations: []
  });
  assert.equal(result.refund_or_amount_due_eur, 500);
  assert.ok(result.observations.some(x => x.includes("eindafrekening wijkt af")));
});

test("rejects malformed or implausible tariff rows", () => {
  const result = validateAnalysis({
    tariff_rows: [
      { commodity: "electricity", label: "Normaaltarief", supply: 0.2, tax: null, vat_included: true },
      { commodity: "electricity", label: "Transport per dag", supply: 1.0, tax: null, vat_included: true },
      { commodity: "gas", label: "Gastarief", supply: 100.0, tax: null, vat_included: true }
    ],
    observations: []
  });
  assert.equal(result.tariff_rows.length, 1);
  assert.equal(result.tariff_rows[0].supply, 0.2);
});


test("normalizes negative accounting credits before settlement checks", () => {
  const result = validateAnalysis({total_energy_costs_eur:1000,advances_paid_eur:-1300,discount_eur:-200,refund_or_amount_due_eur:500,settlement_direction:"refund",observations:[]});
  assert.equal(result.advances_paid_eur,1300);
  assert.equal(result.discount_eur,200);
  assert.ok(!result.observations.some(x=>x.includes("eindafrekening wijkt af")));
});
test("accepts settlement arithmetic within two cents", () => {
  const result=validateAnalysis({total_energy_costs_eur:1000,advances_paid_eur:1300,discount_eur:200,refund_or_amount_due_eur:499.99,settlement_direction:"refund",observations:[]});
  assert.ok(!result.observations.some(x=>x.includes("eindafrekening wijkt af")));
});
test("flags settlement differences greater than two cents", () => {
  const result=validateAnalysis({total_energy_costs_eur:1000,advances_paid_eur:1300,discount_eur:200,refund_or_amount_due_eur:499.97,settlement_direction:"refund",observations:[]});
  assert.ok(result.observations.some(x=>x.includes("eindafrekening wijkt af")));
});
test("handles a debit settlement separately from a refund", () => {
  const result=validateAnalysis({total_energy_costs_eur:1500,advances_paid_eur:1000,discount_eur:0,refund_or_amount_due_eur:500,settlement_direction:"due",observations:[]});
  assert.ok(!result.observations.some(x=>x.includes("eindafrekening wijkt af")));
});

test("does not treat daily or monthly fixed charges as kWh or m3 tariffs", () => {
  const result = validateAnalysis({tariff_rows:[
    {commodity:"electricity",label:"Transport per dag",supply:1,tax:null,vat_included:true,unit:"kWh",basis:"per_unit"},
    {commodity:"gas",label:"Vaste kosten per maand",supply:2,tax:null,vat_included:true,unit:"m³",basis:"per_unit"}
  ]});
  assert.deepEqual(result.tariff_rows,[]);
});
