const ordersUrl = new URL("https://www.aliexpress.com/p/order/index.html");

function readFrame(url, message, timeoutMs, signal) {
  return new Promise(resolve => {
    const frame = document.createElement("iframe");
    frame.title = "Lecture AliExpress";
    frame.style.cssText = "width:1280px;height:900px;border:0";
    const requestId = crypto.randomUUID();
    let ready = false;
    let finished = false;
    let timeout;
    let loginProbe;

    function finish(result) {
      if (finished) return;
      finished = true;
      clearTimeout(timeout);
      clearTimeout(loginProbe);
      window.removeEventListener("message", receive);
      signal?.removeEventListener("abort", cancel);
      frame.remove();
      resolve(result);
    }
    const cancel = () => finish({ error: "Lecture annulée." });

    function receive(event) {
      if (event.source !== frame.contentWindow) return;
      if (event.data?.type === "alicolis-login-required" &&
          [ordersUrl.origin, "https://login.aliexpress.com"].includes(event.origin)) {
        finish({ requiresLogin: true });
        return;
      }
      if (event.origin !== url.origin) return;
      if (event.data?.type === "alicolis-sync-ready" && !ready) {
        ready = true;
        event.source.postMessage({
          type: "alicolis-sync-request",
          requestId,
          mode: message.type,
          orderId: url.searchParams.get("orderId"),
          needs: message.needs
        }, url.origin);
      } else if (ready && event.data?.requestId === requestId) {
        if (event.data.type === "alicolis-sync-result") finish(event.data.result);
        if (event.data.type === "alicolis-sync-progress" && message.type === "sync-processed") {
          chrome.runtime.sendMessage({ type: "order-list-progress", count: event.data.result?.count }).catch(() => {});
        }
      }
    }

    window.addEventListener("message", receive);
    signal?.addEventListener("abort", cancel, { once: true });
    timeout = setTimeout(() => finish({
      error: ready
        ? "AliExpress met trop de temps à afficher les commandes."
        : "Impossible d’accéder à AliExpress en arrière-plan. Vérifie que ta session AliExpress est active."
    }), timeoutMs);
    if (url.pathname === ordersUrl.pathname) {
      loginProbe = setTimeout(async () => {
        if (!ready && !finished && await loginRedirected(url)) finish({ requiresLogin: true });
      }, 5000);
    }
    url.hash = "alicolis-sync";
    frame.src = url.href;
    document.body.append(frame);
  });
}

async function loginRedirected(url) {
  try {
    const response = await fetch(url, { credentials: "include", signal: AbortSignal.timeout(6000) });
    const target = new URL(response.url);
    if (response.status === 401 && target.origin === ordersUrl.origin) return true;
    return target.protocol === "https:" &&
      (target.hostname === "login.aliexpress.com" ||
       (target.origin === ordersUrl.origin && target.pathname === "/p/ug-login-page/login.html"));
  } catch {
    return false;
  }
}

async function readDirectDetail(url) {
  try {
    const response = await fetch(url, { credentials: "include", signal: AbortSignal.timeout(4500) });
    const resolved = new URL(response.url);
    if (!response.ok || resolved.origin !== url.origin || resolved.pathname !== url.pathname ||
        resolved.searchParams.get("orderId") !== url.searchParams.get("orderId")) return null;
    const doc = new DOMParser().parseFromString(await response.text(), "text/html");
    return extractDetailData(doc.body, url.origin);
  } catch {
    return null;
  }
}

async function readDetail(id, needs) {
  if (typeof id !== "string" || !/^\d{6,}$/.test(id)) return null;
  const url = new URL("/p/order/detail.html", ordersUrl);
  url.searchParams.set("orderId", id);
  const controller = new AbortController();
  const direct = readDirectDetail(url);
  const rendered = readFrame(new URL(url), { type: "read-detail", needs }, 18_000, controller.signal);
  const complete = detail => detail && (needs.date ? detail.etaDate :
    (!needs.image || detail.imageVerified) && (!needs.title || detail.titleVerified) && (!needs.tracking || detail.deliveryStep));
  const result = await Promise.race([
    direct.then(detail => complete(detail) ? { detail } : rendered.then(value => ({
      ...value, detail: { ...detail, ...value?.detail }
    }))),
    rendered.then(async value => complete(value?.detail) ? value : ({
      ...value, detail: { ...await direct, ...value?.detail }
    }))
  ]);
  controller.abort();
  const detail = result?.detail || {};
  const state = detail.etaDate ? "found" : result?.error ? "failed" : "missing";
  return { id, detail, state };
}

async function readOrderPages(message) {
  let url = trustedOrderPage(message.cursor) || new URL(ordersUrl);
  const visited = new Set();
  const orders = new Map();
  const deadline = Date.now() + (message.type === "sync-processed" ? 55_000 : 26_000);
  let expectedActive = null;
  let loadMorePending = false;
  let cursor = "";
  let result;
  while (Date.now() < deadline && visited.size < 5) {
    url.hash = "";
    if (visited.has(url.href)) break;
    visited.add(url.href);
    result = await readFrame(new URL(url), message, Math.max(1, deadline - Date.now()));
    if (result?.requiresLogin) return result;
    if (!Array.isArray(result?.orders)) {
      if (orders.size) cursor = url.href;
      break;
    }
    for (const order of result.orders) orders.set(order.id, order);
    if (Number.isInteger(result.expectedActive)) expectedActive = result.expectedActive;
    loadMorePending = result.loadMorePending === true;
    cursor = "";
    if (!result.nextUrl || message.type !== "sync-processed") break;
    const next = trustedOrderPage(result.nextUrl);
    if (!next || visited.has(next.href)) break;
    cursor = next.href;
    url = next;
  }
  return orders.size ? { orders: [...orders.values()], cursor, expectedActive, loadMorePending } : result;
}

function trustedOrderPage(value) {
  if (!value) return null;
  try {
    const url = new URL(value);
    if (url.origin !== ordersUrl.origin || url.pathname !== ordersUrl.pathname || url.username || url.password) return null;
    url.hash = "";
    return url;
  } catch {
    return null;
  }
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (sender.id !== chrome.runtime.id || message.target !== "offscreen") return;
  if (message.type === "read-detail") {
    readDetail(message.id, message.needs || {}).then(sendResponse, () => sendResponse({ id: message.id, state: "failed" }));
    return true;
  }
  if (message.type === "sync-processing") {
    readFrame(new URL(ordersUrl), message, 22_000).then(sendResponse, () => sendResponse({ orders: [] }));
    return true;
  }
  if (!["sync-processed", "load-delivered"].includes(message.type)) return;
  readOrderPages(message).then(sendResponse, () => sendResponse({ error: "La lecture en arrière-plan a échoué." }));
  return true;
});
