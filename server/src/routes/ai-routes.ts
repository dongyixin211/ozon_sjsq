import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { requireAuth, requireMembership } from "../auth.js";
import { pool } from "../db.js";
import { fetchAiUpstream } from "../ai-http.js";
import { readAiSettings, toPublicAiSettings } from "../ai-settings.js";
import { AppError } from "../errors.js";


const titleCallRecordSchema = z.object({
  clientId: z.string().trim().max(120).optional(),
  taskId: z.string().trim().min(1).max(120),
  imageId: z.string().trim().min(1).max(300),
  provider: z.string().trim().max(120),
  model: z.string().trim().min(1).max(120),
  status: z.enum(["success", "failed"]),
  durationMs: z.number().int().min(0).max(86_400_000),
  retryCount: z.number().int().min(0).max(10).default(0),
  errorCategory: z.string().trim().max(200).optional(),
});

const proxySchema = z.object({
  kind: z.enum(["image", "text", "title"]),
  path: z.string().min(1).max(120),
  method: z.enum(["GET", "POST"]).default("POST"),
  body: z.unknown().optional(),
});

export async function aiRoutes(app: FastifyInstance) {
  app.get("/ai/title-client-config", { preHandler: [requireAuth] }, async () => {
    const settings = await readAiSettings();
    const apiKey = (settings.titleApiKey || settings.textApiKey).trim();
    if (!apiKey && !isLocalProvider(settings.titleProvider)) {
      throw new AppError(503, "AI_TITLE_CONFIG_MISSING", "标题模型 Key 尚未配置");
    }
    return {
      ok: true,
      config: {
        provider: settings.titleProvider,
        baseUrl: settings.titleBaseUrl,
        model: settings.titleModel,
        apiKey,
        promptTemplate: settings.titlePromptTemplate,
        version: settings.updatedAt,
        expiresAt: new Date(Date.now() + 6 * 60 * 60 * 1000).toISOString(),
      },
    };
  });

  app.post("/ai/title-call-records", { preHandler: [requireAuth] }, async (request) => {
    const body = titleCallRecordSchema.parse(request.body);
    await pool.query(
      `INSERT INTO admin_audit_logs (admin_id, action, target_user_id, feature_key, new_value)
       VALUES (NULL, 'ai_call', $1, $2, $3)`,
      [
        request.currentUser?.id ?? null,
        body.model,
        JSON.stringify({
          kind: "title",
          clientId: body.clientId,
          taskId: body.taskId,
          imageId: body.imageId,
          provider: body.provider,
          model: body.model,
          status: body.status,
          durationMs: body.durationMs,
          retryCount: body.retryCount,
          errorCategory: body.errorCategory,
        }),
      ],
    );
    return { ok: true };
  });

  app.get("/ai/settings", { preHandler: [requireAuth, requireMembership] }, async () => {
    const settings = await readAiSettings();
    return {
      ok: true,
      settings: toPublicAiSettings(settings),
    };
  });

  app.post("/ai/proxy", { preHandler: [requireAuth, requireMembership] }, async (request, reply) => {
    const body = proxySchema.parse(request.body);
    const settings = await readAiSettings();
    const target = body.kind === "image"
      ? {
          provider: settings.imageProvider,
          baseUrl: settings.imageBaseUrl,
          apiKey: settings.imageApiKey,
          label: "鍥剧墖",
        }
      : body.kind === "title"
        ? {
            provider: settings.titleProvider,
            baseUrl: settings.titleBaseUrl,
            apiKey: settings.titleApiKey || settings.textApiKey,
            label: "鏍囬",
          }
      : {
          provider: settings.textProvider,
          baseUrl: settings.textBaseUrl,
          apiKey: settings.textApiKey,
          label: "鏂囨",
        };

    if (!target.apiKey.trim() && !isLocalProvider(target.provider)) {
      throw new AppError(400, "AI_KEY_MISSING", `${target.label} AI Key 鏈厤缃紝璇峰厛鍦ㄧ鐞嗙璁剧疆`);
    }

    const url = joinUrl(target.baseUrl, body.path);
    const headers: Record<string, string> = {};
    if (target.apiKey.trim()) {
      headers.Authorization = `Bearer ${target.apiKey.trim()}`;
    }
    const requestInit = buildUpstreamRequest(body.method, headers, body.path, body.body);

    const upstream = await fetchAiUpstream(url, {
      method: requestInit.method,
      headers: requestInit.headers,
      body: requestInit.body,
    }, { label: target.label, timeoutMs: 45_000 });
    const text = await upstream.text();
    const contentType = upstream.headers.get("content-type") || "application/json; charset=utf-8";
    return reply
      .status(upstream.status)
      .type(contentType)
      .send(text);
  });
}

function buildUpstreamRequest(
  method: "GET" | "POST",
  headers: Record<string, string>,
  path: string,
  body: unknown,
): { method: "GET" | "POST"; headers: Record<string, string>; body?: BodyInit } {
  if (method === "GET") {
    return { method, headers };
  }
  if (path.replace(/^\/+/, "") === "images/edits" && isRecord(body)) {
    const form = new FormData();
    for (const key of ["model", "prompt", "size"]) {
      const value = body[key];
      if (typeof value === "string") {
        form.append(key, value);
      }
    }
    const image = body.image;
    if (typeof image !== "string") {
      throw new AppError(400, "AI_IMAGE_REQUIRED", "Image input is required");
    }
    const { bytes, mimeType } = parseDataUrl(image);
    form.append("image", new Blob([new Uint8Array(bytes)], { type: mimeType }), "reference.jpg");
    return { method, headers, body: form };
  }
  return {
    method,
    headers: {
      ...headers,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(body ?? {}),
  };
}

function parseDataUrl(value: string) {
  const match = value.match(/^data:([^;,]+);base64,(.+)$/);
  if (!match) {
    throw new AppError(400, "AI_IMAGE_DATA_INVALID", "Image data URL is invalid");
  }
  return {
    mimeType: match[1],
    bytes: Buffer.from(match[2], "base64"),
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isLocalProvider(provider: string) {
  return provider.trim().toLowerCase() === "ollama";
}

function joinUrl(baseUrl: string, path: string) {
  const base = baseUrl.trim().replace(/\/+$/, "");
  const cleanPath = path.trim().replace(/^\/+/, "");
  if (cleanPath.includes("..")) {
    throw new AppError(400, "AI_PROXY_PATH_INVALID", "AI proxy path is invalid");
  }
  return `${base}/${cleanPath}`;
}

