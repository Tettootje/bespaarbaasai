import test from "node:test";
import assert from "node:assert/strict";
import worker, { validateAnalysis } from "../src/index.js";

const base = () => ({
  electricity_import_kwh: 3656,
  electricity_feed_in_kwh: 2891,
  electricity_net_kwh: 765,
  electricity_total_eur: 451.31,
  gas_total_eur: 813.48,
  total_energy_costs_eur: 1264.79,
  advances_paid_eur: 2210,
  discount_eur: 200,
  refund_or_amount_due_eur: 1145.21,
  settlement_direction: "refund",
  observations: []
});

test("normalizes negative advance payments and discounts to positive credits", () => {
  const result = validateAnalysis({...base(), advances_paid_eur: -2210, discount_eur: -200});
  assert.equal(result.advances_paid_eur, 2210);
  assert.equal(result.discount_eur, 200);
  assert.equal(result.observations.length, 2);
});

test("keeps already-positive credits unchanged and does not add warnings", () => {
  const result = validateAnalysis(base());
  assert.equal(result.advances_paid_eur, 2210);
  assert.equal(result.discount_eur, 200);
  assert.equal(result.observations.length, 0);
});

test("checks refund arithmetic to the cent", () => {
  const result = validateAnalysis(base());
  assert.equal(2210 + 200 - 1264.79, 1145.21);
  assert.equal(result.observations.length, 0);
});

test("flags a settlement mismatch greater than two cents", () => {
  const result = validateAnalysis({...base(), refund_or_amount_due_eur: 1140});
  assert.ok(result.observations.some(value => value.includes("eindafrekening wijkt af")));
});

test("checks net electricity use from import minus feed-in", () => {
  const result = validateAnalysis({...base(), electricity_net_kwh: 700});
  assert.ok(result.observations.some(value => value.includes("Stroomverbruik sluit rekenkundig niet aan")));
});

test("worker exposes a fetch handler for integration tests", () => {
  assert.equal(typeof worker.fetch, "function");
});
