const statusElement = document.getElementById("status");
const resultElement = document.getElementById("result");
const syncButton = document.getElementById("sync");

function cookiePriority(cookie) {
  const sellerDomain = cookie.domain === ".seller.ozon.ru" || cookie.domain === "seller.ozon.ru";
  return (sellerDomain ? 1000 : 0) + cookie.path.length;
}

function buildCookieHeader(cookies) {
  const selected = new Map();
  for (const cookie of cookies) {
    const current = selected.get(cookie.name);
    if (!current || cookiePriority(cookie) > cookiePriority(current)) {
      selected.set(cookie.name, cookie);
    }
  }
  return [...selected.values()]
    .map((cookie) => cookie.name + "=" + cookie.value)
    .join("; ");
}

function cookieValue(cookie, name) {
  for (const part of cookie.split(";")) {
    const separator = part.indexOf("=");
    if (separator < 0 || part.slice(0, separator).trim() !== name) {
      continue;
    }
    return part.slice(separator + 1).trim();
  }
  return "";
}

function cookieSubjectId(cookie) {
  return ["__Secure-user-id", "__Secure-product-user-id"]
    .map((name) => cookieValue(cookie, name))
    .find((value) => value && value !== "0") || "";
}

async function currentTab() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  return tab;
}

async function currentPageCookies(tabId) {
  const [result] = await chrome.scripting.executeScript({
    target: { tabId },
    func: () => document.cookie,
  });
  return String(result?.result || "");
}

async function syncCookie() {
  const tab = await currentTab();
  if (!tab?.url?.startsWith("https://seller.ozon.ru/")) {
    throw new Error("请先打开 seller.ozon.ru，并切换到需要绑定的店铺。");
  }
  const cookieGroups = await Promise.all([
    chrome.cookies.getAll({ url: "https://seller.ozon.ru/" }),
    chrome.cookies.getAll({ url: "https://ozon.ru/" }),
    chrome.cookies.getAll({ domain: "ozon.ru" }),
  ]);
  const cookies = [...new Map(cookieGroups.flat().map((item) => [
    [item.storeId, item.domain, item.path, item.name].join("|"),
    item,
  ])).values()];
  const apiCookie = buildCookieHeader(cookies);
  const pageCookie = await currentPageCookies(tab.id);
  const cookie = [apiCookie, pageCookie].filter(Boolean).join("; ");
  if (!cookieSubjectId(cookie)) {
    throw new Error("\u6ca1\u6709\u8bfb\u53d6\u5230\u6709\u6548\u7684 Ozon \u4e3b\u4f53 ID\uff0c\u8bf7\u786e\u8ba4\u5df2\u767b\u5f55\u540e\u91cd\u65b0\u540c\u6b65\u3002");
  }
  if (!cookieValue(cookie, "sc_company_id")) {
    throw new Error("\u6ca1\u6709\u8bfb\u53d6\u5230 sc_company_id\uff0c\u8bf7\u5148\u5728 Ozon \u540e\u53f0\u5207\u6362\u5230\u76ee\u6807\u5e97\u94fa\u3002");
  }
  const response = await fetch("http://127.0.0.1:17641/command", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      command: "sync_ozon_browser_cookie",
      args: { cookie },
    }),
  });
  const payload = await response.json();
  if (!response.ok || payload.ok === false) {
    throw new Error(payload.message || "本地助手同步失败");
  }
  return payload;
}

syncButton.addEventListener("click", async () => {
  syncButton.disabled = true;
  resultElement.hidden = true;
  resultElement.classList.remove("error");
  statusElement.textContent = "正在读取并同步当前 Ozon 登录信息…";
  try {
    const result = await syncCookie();
    const shops = result.updatedShops
      .map((shop) => shop.name + "（" + shop.companyId + "）")
      .join("\n");
    statusElement.textContent = "主体 " + result.subjectId + " 已同步";
    resultElement.textContent = "当前店铺：" + result.currentShop.name + "\n已更新店铺：\n" + shops;
    resultElement.hidden = false;
  } catch (error) {
    statusElement.textContent = "同步失败";
    resultElement.textContent = error instanceof Error ? error.message : String(error);
    resultElement.classList.add("error");
    resultElement.hidden = false;
  } finally {
    syncButton.disabled = false;
  }
});
