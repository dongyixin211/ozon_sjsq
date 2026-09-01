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


test("admin overview binds period values and exposes user resource metrics", () => {
  const routes = fs.readFileSync(new URL("./routes/admin-routes.ts", import.meta.url), "utf8");
  const index = fs.readFileSync(new URL("./index.ts", import.meta.url), "utf8");
  const html = fs.readFileSync(new URL("./public/admin.html", import.meta.url), "utf8");
  assert.match(routes, /period: z\.enum\(\["today", "7d", "30d", "1y", "all"\]\)/);
  assert.match(routes, /period: z\.enum\(\["today", "7d", "30d", "1y", "all"\]\)\.default\("today"\)/);
  assert.match(routes, /userResourceStats/);
  assert.match(routes, /orderWhere.values/);
  assert.match(routes, /gallery_assets/);
  assert.match(routes, /shop_listing_events/);
  assert.match(html, /value="today"/);
  assert.match(html, /id="statOssBytes"/);
  assert.match(html, /id="statOssPeriodBytes"/);
  assert.match(html, /id="userResourceStatsBody"/);
  assert.match(html, /<th>用户<\/th><th>订单量<\/th><th>销售额<\/th><th>预计利润<\/th><th>实际利润<\/th><th>店铺数<\/th><th>上架商品<\/th><th>当前 OSS<\/th><th>周期 OSS<\/th><th>最近出单<\/th>/);
  assert.match(html, /<h2>用户资源统计<\/h2>/);
  assert.match(html, /<th>用户<\/th><th>店铺数<\/th><th>上架商品<\/th><th>当前 OSS<\/th><th>周期 OSS<\/th>/);
  assert.doesNotMatch(html, /<th>User<\/th>|<th>Orders<\/th>|<th>Sales<\/th>|<th>Listed Products<\/th>/);
  assert.match(index, /app\.get\("\/admin"[\s\S]*?Cache-Control/);
  assert.match(index, /app\.get\("\/admin\/ui\/\*"[\s\S]*?Cache-Control/);
});


test("admin membership payments page keeps the login script parseable", () => {
  const html = fs.readFileSync(new URL("./public/admin.html", import.meta.url), "utf8");
  assert.match(html, /id="page-membershipPayments"/);
  assert.match(html, /id="loadMembershipPayments"/);
  assert.match(html, /membershipPayments:\s*\[/);
  assert.match(html, /membershipPayments:\s*loadMembershipPayments/);
  const script = html.match(/<script>([\s\S]*)<\/script>/)?.[1] ?? "";
  assert.doesNotThrow(() => new Function(script));
  assert.match(html, /paymentPlanLabel/);
  assert.match(html, /paymentStatusLabel/);
});
