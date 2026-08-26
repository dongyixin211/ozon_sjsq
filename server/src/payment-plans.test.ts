import assert from "node:assert/strict";
import test from "node:test";
import { planRules } from "./config.js";

test("membership subscription prices are fixed to the approved tiers", () => {
  assert.deepEqual(
    {
      monthly: planRules.monthly.priceCents,
      quarterly: planRules.quarterly.priceCents,
      yearly: planRules.yearly.priceCents,
    },
    { monthly: 6900, quarterly: 17900, yearly: 66900 },
  );
});
