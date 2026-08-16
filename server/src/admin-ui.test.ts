import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";

test("admin AI settings expose visible Qwen title presets", () => {
  const html = fs.readFileSync(new URL("./public/admin.html", import.meta.url), "utf8");
  assert.match(html, /id="titleProviderPreset"/);
  assert.match(html, /value="qwen"/);
  assert.match(html, /id="titleModelPreset"/);
  assert.match(html, /value="qwen3-vl-flash"/);
  const titleSection = html.slice(html.indexOf("标题生成 Provider"), html.indexOf("provider-hint"));
  assert.doesNotMatch(titleSection, /<option value="xiaoqian">/);
});
test("title generation uses its dedicated Qwen settings", () => {
  const source = fs.readFileSync(new URL("./routes/gallery-routes.ts", import.meta.url), "utf8");
  const requestSource = source.slice(source.indexOf("async function requestGeneratedTitle"));
  assert.match(requestSource, /model:\s*settings\.titleModel/);
  assert.match(requestSource, /settings\.titleApiKey/);
  const generationSource = source.slice(source.indexOf("async function generateTitleFromImage"), source.indexOf("async function requestGeneratedTitle"));
  assert.match(generationSource, /settings\.titleBaseUrl/);
});

test("admin audit logs expose AI call records", () => {
  const source = fs.readFileSync(new URL("./routes/admin-routes.ts", import.meta.url), "utf8");
  assert.match(source, /ai_call/);
  const html = fs.readFileSync(new URL("./public/admin.html", import.meta.url), "utf8");
  assert.match(html, /auditLogsBody/);
});
test("title generation has no application rate or queue limit", () => {
  const source = fs.readFileSync(new URL("./routes/gallery-routes.ts", import.meta.url), "utf8");
  const titleRoute = source.slice(source.indexOf('"/gallery/titles/generate"'), source.indexOf('"/gallery/titles/generate"') + 5000);
  assert.doesNotMatch(titleRoute, /assertRateLimit\(/);
  assert.doesNotMatch(titleRoute, /runWithTitleGenerationLimit\(/);
});
test("direct title client configuration is exposed without using the proxy", () => {
  const source = fs.readFileSync(new URL("./routes/ai-routes.ts", import.meta.url), "utf8");
  assert.match(source, /\/ai\/title-client-config/);
  assert.match(source, /titleApiKey/);
  assert.match(source, /requireAuth/);
  assert.match(source, /expiresAt/);
});

test("direct title client configuration has a safe call summary endpoint", () => {
  const source = fs.readFileSync(new URL("./routes/ai-routes.ts", import.meta.url), "utf8");
  assert.match(source, /\/ai\/title-call-records/);
  assert.match(source, /ai_call/);
  assert.doesNotMatch(source, /imageBase64/);
});
