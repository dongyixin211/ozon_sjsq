import { afterEach, describe, expect, it, vi } from "vitest";
import { checkLocalAssistant, preserveAssistantDuringTransientFailure } from "./localAssistant";

function healthResponse(protocolVersion = 5) {
  return new Response(JSON.stringify({ protocolVersion }), { status: 200 });
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("checkLocalAssistant", () => {
  it("keeps protocol 4 assistants connected for the browser workspace", async () => {
    vi.stubGlobal("fetch", vi.fn(() => Promise.resolve(healthResponse(4))));

    await expect(checkLocalAssistant()).resolves.toEqual(expect.objectContaining({
      connected: true,
      state: "connected",
      compatible: true,
      protocolVersion: 4,
    }));
  });

  it("shares an in-flight health request", async () => {
    let resolve!: (response: Response) => void;
    const pending = new Promise<Response>((next) => {
      resolve = next;
    });
    vi.stubGlobal("fetch", vi.fn(() => pending));

    const first = checkLocalAssistant();
    const second = checkLocalAssistant();

    expect(window.fetch).toHaveBeenCalledTimes(1);
    resolve(healthResponse());

    await expect(Promise.all([first, second])).resolves.toEqual([
      expect.objectContaining({ connected: true, state: "connected" }),
      expect.objectContaining({ connected: true, state: "connected" }),
    ]);
  });

  it("starts a new request after the shared probe settles", async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(healthResponse())
      .mockResolvedValueOnce(healthResponse());
    vi.stubGlobal("fetch", fetchMock);

    await checkLocalAssistant();
    await checkLocalAssistant();

    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});

describe("assistant connection resilience", () => {
  it("keeps the last connected state during a short busy timeout", () => {
    const previous = { connected: true, compatible: true, state: "connected" as const, version: "0.3.29" };
    const transient = { connected: false, state: "disconnected" as const, error: "本地助手连接超时" };

    expect(preserveAssistantDuringTransientFailure(previous, transient, 1)).toEqual({
      ...previous,
      state: "checking",
    });
  });

  it("reports a disconnect after the grace threshold", () => {
    const previous = { connected: true, compatible: true, state: "connected" as const };
    const transient = { connected: false, state: "disconnected" as const, error: "本地助手连接超时" };

    expect(preserveAssistantDuringTransientFailure(previous, transient, 5)).toEqual(transient);
  });
});