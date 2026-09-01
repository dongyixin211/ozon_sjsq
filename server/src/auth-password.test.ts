import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const authRoutes = readFileSync(fileURLToPath(new URL("./routes/auth-routes.ts", import.meta.url)), "utf8");
const adminRoutes = readFileSync(fileURLToPath(new URL("./routes/admin-routes.ts", import.meta.url)), "utf8");

test("user password routes support authenticated password changes", () => {
  assert.match(authRoutes, /app\.post\("\/auth\/change-password"/);
  assert.match(authRoutes, /bcrypt\.compare/);
  assert.match(authRoutes, /UPDATE users SET password_hash/);
});

test("admin password reset never selects or returns a password", () => {
  assert.match(adminRoutes, /app\.post\("\/admin\/users\/:userId\/reset-password"/);
  assert.match(adminRoutes, /bcrypt\.hash/);
  const resetRoute = adminRoutes.slice(adminRoutes.indexOf('app.post("/admin/users/:userId/reset-password"'));
  assert.doesNotMatch(resetRoute, /RETURNING[^;\n]*password_hash/);
});
