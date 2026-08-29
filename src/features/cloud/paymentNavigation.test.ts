import { describe, expect, it, vi } from "vitest";
import { closeBrowserPaymentWindow, navigateBrowserPayment, prepareBrowserPaymentWindow } from "./paymentNavigation";

describe("browser payment navigation", () => {
  it("preopens a browser window before the asynchronous order request", () => {
    const popup = { closed: false, opener: {} } as unknown as Window;
    const host = { open: vi.fn(() => popup) };

    expect(prepareBrowserPaymentWindow(false, host)).toBe(popup);
    expect(host.open).toHaveBeenCalledWith("about:blank", "_blank");
    expect(popup.opener).toBeNull();
  });

  it("navigates the preopened window to the complete Alipay URL", () => {
    const popup = { closed: false, location: { href: "about:blank" } } as unknown as Window;
    const assign = vi.fn();
    const payUrl = "https://openapi.alipay.com/gateway.do?app_id=2021003154679159&method=alipay.trade.page.pay";

    navigateBrowserPayment(payUrl, popup, { location: { assign } });

    expect(popup.location.href).toBe(payUrl);
    expect(assign).not.toHaveBeenCalled();
  });

  it("falls back to the current tab when popups are blocked", () => {
    const assign = vi.fn();
    const payUrl = "https://openapi.alipay.com/gateway.do?app_id=2021003154679159&method=alipay.trade.page.pay";

    navigateBrowserPayment(payUrl, null, { location: { assign } });

    expect(assign).toHaveBeenCalledWith(payUrl);
  });

  it("does not preopen a window in the desktop runtime", () => {
    const host = { open: vi.fn() };

    expect(prepareBrowserPaymentWindow(true, host)).toBeNull();
    expect(host.open).not.toHaveBeenCalled();
  });

  it("closes the blank window when order creation fails", () => {
    const close = vi.fn();
    const popup = { closed: false, close } as unknown as Window;

    closeBrowserPaymentWindow(popup);

    expect(close).toHaveBeenCalledOnce();
  });
});
