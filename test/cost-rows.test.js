import test from "node:test";
import assert from "node:assert/strict";
import { reconcileCostRows } from "../src/index.js";
const row=(kind,amount,period="2025-01",label=kind)=>({commodity:"electricity",kind,amount,period,label});
const first=[row("supply",40),row("network",20),row("tax",10),row("reduction",-5),row("fixed",5)];
const second=[row("supply",10,"2025-02"),row("network",5,"2025-02")];
test("sums two periods and ignores identical repeated rows",()=>{
 const a=reconcileCostRows({electricity_total_eur:85},[{cost_rows:first},{cost_rows:second},{cost_rows:first}]);
 assert.equal(a.network_costs_eur,25);
 assert.equal(a.tax_reduction_eur,-5);
});
test("does not display partial details",()=>{
 const a=reconcileCostRows({electricity_total_eur:85,network_costs_eur:20},[{cost_rows:first}]);
 assert.equal(a.network_costs_eur,null);
});
test("rejects conflicting duplicates",()=>{
 const a=reconcileCostRows({electricity_total_eur:85},[{cost_rows:[...first,...second,row("network",21)]}]);
 assert.equal(a.network_costs_eur,null);
});
