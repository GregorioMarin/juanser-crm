import assert from "node:assert/strict";
import test from "node:test";
import { anticipoNecesario, importePendienteParaConvertir, totalPagadoParaConversion } from "./conversion.ts";

test("conversion requires exactly half the accepted amount", () => {
  assert.equal(anticipoNecesario(3000), 1500);
  assert.equal(importePendienteParaConvertir(3000, 1499.99), 0.01);
  assert.equal(importePendienteParaConvertir(3000, 1500), 0);
  assert.equal(importePendienteParaConvertir(3000, 1600), 0);
});

test("conversion rounds the required advance up to the next cent", () => {
  assert.equal(anticipoNecesario(10.01), 5.01);
  assert.equal(importePendienteParaConvertir(10.01, 5), 0.01);
});

test("invalid or zero accepted amounts cannot establish an advance", () => {
  assert.equal(anticipoNecesario(0), 0);
  assert.equal(anticipoNecesario(-10), 0);
  assert.equal(anticipoNecesario(Number.NaN), 0);
});

test("unassigned payments count only when a person has one budget", () => {
  assert.equal(totalPagadoParaConversion(1, 200, 300), 500);
  assert.equal(totalPagadoParaConversion(2, 200, 300), 200);
});
