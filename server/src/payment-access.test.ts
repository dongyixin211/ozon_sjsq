import assert from "node:assert/strict";
import test from "node:test";
import { canAccessMembershipSubscription } from "./payment-access.js";

test("membership subscription is available to administrators", () => {
  assert.equal(canAccessMembershipSubscription(["admin"]), true);
});

test("membership subscription is available to beta users", () => {
  assert.equal(canAccessMembershipSubscription(["member", "beta"]), true);
});

test("membership subscription is available to ordinary members", () => {
  assert.equal(canAccessMembershipSubscription(["member"]), true);
});


