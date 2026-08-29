interface BrowserPaymentPopup {
  closed: boolean;
  opener: unknown;
  location: { href: string };
  close: () => void;
}

interface BrowserPaymentHost {
  open: (url?: string | URL, target?: string) => Window | null;
}

interface BrowserLocationHost {
  location: { assign: (url: string | URL) => void };
}

export function prepareBrowserPaymentWindow(
  isDesktopRuntime: boolean,
  host: BrowserPaymentHost = window,
): Window | null {
  if (isDesktopRuntime) return null;
  const popup = host.open("about:blank", "_blank");
  if (popup) popup.opener = null;
  return popup;
}

export function navigateBrowserPayment(
  payUrl: string,
  popup: Window | null,
  host: BrowserLocationHost = window,
) {
  const paymentPopup = popup as BrowserPaymentPopup | null;
  if (paymentPopup && !paymentPopup.closed) {
    paymentPopup.location.href = payUrl;
    return;
  }
  host.location.assign(payUrl);
}

export function closeBrowserPaymentWindow(popup: Window | null) {
  const paymentPopup = popup as BrowserPaymentPopup | null;
  if (paymentPopup && !paymentPopup.closed) paymentPopup.close();
}
