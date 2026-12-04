const DEFAULT_ORDERS = [
  { id: "DEMO-001", title: "Support magnétique pour téléphone", seller: "Tech Store", status: "En transit", statusKey: "transit", date: "12 nov. 2026", eta: "8 déc. 2026", tracking: "LP004238991CN", updatedAt: "Aujourd’hui, 09:42", color: "blue" },
  { id: "DEMO-002", title: "Câble USB-C tressé 2 m", seller: "Digital World", status: "Expédiée", statusKey: "shipped", date: "26 nov. 2026", eta: "14 déc. 2026", tracking: "YT2384019288", updatedAt: "Hier, 18:10", color: "violet" },
  { id: "DEMO-003", title: "Lampe LED de bureau", seller: "Home & Light", status: "En préparation", statusKey: "preparing", date: "2 déc. 2026", eta: "18 déc. 2026", tracking: "—", updatedAt: "2 déc. 2026", color: "orange" }
];

const SYNC_ALARM = "refresh-orders";
const TEST_BADGE_ALARM = "clear-test-badge";
const TEST_BADGE_DURATION = 30_000;
const ALI_ORDERS_URL = "https://www.aliexpress.com/p/order/index.html";
const ALI_LOGIN_URL = "https://login.aliexpress.com/?return_url=" + encodeURIComponent(ALI_ORDERS_URL);
let runningSync;
let runningMode;
let writes = Promise.resolve();
let toolbarUpdates = Promise.resolve();
let appliedToolbar;
let testNotificationBatch;

async function scheduleSync() {
  const { autoSync, syncInterval = 0.5 } = await chrome.storage.local.get(["autoSync", "syncInterval"]);
  if (autoSync === false) {
    await chrome.alarms.clear(SYNC_ALARM);
    return;
  }
  const period = [0.5, 5, 15, 30].includes(syncInterval) ? syncInterval : 0.5;
  const alarm = await chrome.alarms.get(SYNC_ALARM);
  if (alarm?.periodInMinutes !== period) {
    await chrome.alarms.create(SYNC_ALARM, { periodInMinutes: period });
  }
}

function queueWrite(operation) {
  const result = writes.then(operation);
  writes = result.catch(console.error);
  return result;
}

function statusForNotification(order) {
  const status = (order.status || "").trim();
  if (!status || status === "Mise à jour disponible") return "";
  if (/^(?:awaiting shipment|en attente d[’']expédition|preparing|en préparation)$/i.test(status)) return "preparing";
  return ["preparing", "shipped", "transit", "delivered"].includes(order.statusKey) ? order.statusKey : "";
}

function hasConfirmedChange(previous, next) {
  const before = statusForNotification(previous);
  const after = statusForNotification(next);
  const statusChanged = before && after && before !== after;
  const datePattern = /^\d{4}-\d{2}-\d{2}$/;
  const etaChanged = datePattern.test(previous.etaDate) && datePattern.test(next.etaDate) &&
    previous.etaDate !== next.etaDate;
  return Boolean(statusChanged || etaChanged || hasTrackingChange(previous, next));
}

function hasTrackingChange(previous, next) {
  const normalize = value => String(value || "").normalize("NFKC").toLowerCase()
    .replace(/[’‘]/g, "'").replace(/\s+/g, " ").trim().replace(/[.!。]+$/, "");
  const before = normalize(previous.deliveryStep);
  const after = normalize(next.deliveryStep);
  const language = value => String(value || "").split(/[-_]/)[0].toLowerCase();
  const previousLanguage = language(previous.deliveryLocale);
  const nextLanguage = language(next.deliveryLocale);
  if (previousLanguage && nextLanguage && previousLanguage !== nextLanguage) return false;
  return Boolean(before && after && before !== after);
}

async function saveOrders(incoming, fromList = true, extraState = {}) {
  const { orders: previous = [], notificationsEnabled, unreadCount = 0 } =
    await chrome.storage.local.get(["orders", "notificationsEnabled", "unreadCount"]);
  const merged = new Map(previous.filter((order) => !String(order.id || "").startsWith("DEMO-")).map((order) => [order.id, order]));
  let changed = 0;
  let latestStep = "";
  incoming.forEach((order) => {
    const old = merged.get(order.id);
    const next = { ...old, ...order };
    if (old && !order.etaDate) {
      next.etaDate = old.etaDate;
      next.etaLabel = old.etaLabel || order.etaLabel;
    }
    if (old && (!order.tracking || order.tracking === "—")) next.tracking = old.tracking;
    if (old && !order.imageVerified) next.imageUrl = old.imageUrl;
    if (old?.title && (!order.title || order.title === "Commande AliExpress")) next.title = old.title;
    if (old?.seller && (!order.seller || order.seller === "AliExpress")) next.seller = old.seller;
    if (old && order.status === "Mise à jour disponible") {
      next.status = old.status;
      next.statusKey = old.statusKey;
    }
    if (old && hasConfirmedChange(old, next)) {
      changed++;
      if (hasTrackingChange(old, next)) latestStep = next.deliveryStep;
    }
    merged.set(order.id, next);
  });
  const data = { ...extraState, orders: [...merged.values()], demoMode: false };
  if (fromList) data.lastSync = new Date().toISOString();
  if (changed) data.unreadCount = unreadCount + changed;
  await chrome.storage.local.set(data);
  if (changed && notificationsEnabled !== false) {
    await notify(changed === 1 ? latestStep || "Une commande AliExpress a évolué." : `${changed} commandes AliExpress ont évolué.`).catch(console.error);
  }
}

function drawToolbarIcon(size, state) {
  const canvas = new OffscreenCanvas(size, size);
  const context = canvas.getContext("2d");
  context.scale(size / 32, size / 32);
  const gradient = context.createLinearGradient(0, 0, 32, 32);
  gradient.addColorStop(0, "#ff7938");
  gradient.addColorStop(1, "#d73512");
  context.fillStyle = gradient;
  context.beginPath();
  context.roundRect(1, 1, 30, 30, 8);
  context.fill();
  context.strokeStyle = "#ffffff";
  context.lineWidth = 2.8;
  context.lineCap = "round";
  context.lineJoin = "round";
  context.beginPath();
  if (state === "login") {
    context.moveTo(16, 7);
    context.lineTo(24, 7);
    context.lineTo(24, 25);
    context.lineTo(16, 25);
    context.moveTo(7, 16);
    context.lineTo(18, 16);
    context.moveTo(14, 12);
    context.lineTo(18, 16);
    context.lineTo(14, 20);
  } else if (state === "unread") {
    context.moveTo(8, 22);
    context.lineTo(10, 19);
    context.lineTo(10, 13);
    context.arc(16, 13, 6, Math.PI, 0);
    context.lineTo(22, 19);
    context.lineTo(24, 22);
    context.closePath();
    context.moveTo(14, 26);
    context.lineTo(18, 26);
  } else if (state === "loading") {
    context.moveTo(9, 7);
    context.lineTo(23, 7);
    context.moveTo(9, 25);
    context.lineTo(23, 25);
    context.moveTo(11, 7);
    context.bezierCurveTo(11, 12, 12, 13, 16, 16);
    context.bezierCurveTo(12, 19, 11, 20, 11, 25);
    context.moveTo(21, 7);
    context.bezierCurveTo(21, 12, 20, 13, 16, 16);
    context.bezierCurveTo(20, 19, 21, 20, 21, 25);
  } else if (state === "error") {
    context.moveTo(10, 10);
    context.lineTo(22, 22);
    context.moveTo(22, 10);
    context.lineTo(10, 22);
  } else if (state === "clear") {
    context.moveTo(8, 16);
    context.lineTo(13, 21);
    context.lineTo(24, 10);
  } else {
    context.roundRect(7, 9, 18, 15, 3);
    context.moveTo(8, 14);
    context.lineTo(24, 14);
    context.moveTo(16, 9);
    context.lineTo(16, 18);
  }
  context.stroke();
  return canvas;
}

function toolbarState({ loginRequired, toolbarOutcome, lastSync, syncState }) {
  if (loginRequired) return "login";
  const outcome = toolbarOutcome ?? (syncState === "error" ? "error" : lastSync ? "ok" : "pending");
  if (outcome === "error") return "error";
  if (outcome === "ok") return "clear";
  return ["running", "dates"].includes(syncState) ? "loading" : "idle";
}

function refreshToolbar() {
  toolbarUpdates = toolbarUpdates.then(async () => {
    const [data, { testBadge }] = await Promise.all([
      chrome.storage.local.get(["unreadCount", "loginRequired", "toolbarOutcome", "lastSync", "syncState"]),
      chrome.storage.session.get("testBadge")
    ]);
    const { unreadCount = 0 } = data;
    const state = toolbarState(data);
    const preview = testBadge?.expiresAt > Date.now() ? testBadge.count : 0;
    const count = preview || unreadCount;
    const badge = count ? (count > 99 ? "99+" : String(count)) : "";
    const status = {
      login: "Connexion AliExpress requise",
      loading: "Première synchronisation en cours",
      error: "Échec de la dernière synchronisation",
      clear: unreadCount ? "Suivi opérationnel" : "Rien à signaler",
      idle: "En attente de la première synchronisation"
    }[state];
    const title = preview ? "Test du badge · " + preview :
      unreadCount ? status + " · " + unreadCount + (unreadCount === 1 ? " nouveauté" : " nouveautés") : status;
    const signature = JSON.stringify([state, badge, title]);
    if (signature === appliedToolbar) return;
    const imageData = Object.fromEntries([16, 32].map(size =>
      [size, drawToolbarIcon(size, state).getContext("2d").getImageData(0, 0, size, size)]
    ));
    await Promise.all([
      chrome.action.setIcon({ imageData }),
      chrome.action.setBadgeBackgroundColor({ color: preview ? "#245481" : "#811b0d" }),
      chrome.action.setBadgeTextColor({ color: "#ffffff" }),
      chrome.action.setBadgeText({ text: badge }),
      chrome.action.setTitle({ title: "AliColis · " + title })
    ]);
    appliedToolbar = signature;
  }).catch(console.error);
  return toolbarUpdates;
}

async function notificationIcon() {
  const permission = await chrome.notifications.getPermissionLevel();
  if (permission !== "granted") throw new Error("Chrome bloque les notifications AliColis.");
  const canvas = drawToolbarIcon(48, "unread");
  const bytes = new Uint8Array(await (await canvas.convertToBlob()).arrayBuffer());
  return `data:image/png;base64,${btoa(String.fromCharCode(...bytes))}`;
}

async function notify(message) {
  await chrome.notifications.create({
    type: "basic",
    iconUrl: await notificationIcon(),
    title: "AliColis",
    message
  });
}

async function sendTestNotifications(count) {
  if (![1, 15, 20].includes(count)) throw new Error("Choisis un lot de 1, 15 ou 20 notifications.");
  const iconUrl = await notificationIcon();
  const batch = crypto.randomUUID();
  let sent = 0;
  for (let index = 1; index <= count; index++) {
    try {
      await chrome.notifications.create(`alicolis-test-${batch}-${index}`, {
        type: "basic",
        iconUrl,
        title: `AliColis · Test ${index}/${count}`,
        message: "Notification de test."
      });
      sent++;
    } catch (error) {
      return { ok: false, sent, error: error.message };
    }
    if (index < count) await new Promise(resolve => setTimeout(resolve, 120));
  }
  return { ok: true, sent };
}

async function showTestBadge(count) {
  const expiresAt = Date.now() + TEST_BADGE_DURATION;
  await chrome.alarms.create(TEST_BADGE_ALARM, { when: expiresAt });
  await chrome.storage.session.set({ testBadge: { count, expiresAt } });
  await refreshToolbar();
}

function syncInBackground(mode = "auto") {
  if (runningSync) {
    if (mode === "delivered" && runningMode !== "delivered") {
      return runningSync.then(() => syncInBackground(mode));
    }
    return runningSync;
  }
  runningMode = mode;
  runningSync = runSync(mode).finally(() => { runningSync = null; });
  return runningSync;
}

async function runSync(mode) {
  const { autoSync, toolbarOutcome, lastSync, syncState } =
    await chrome.storage.local.get(["autoSync", "toolbarOutcome", "lastSync", "syncState"]);
  if ((mode === "auto" || mode === "page") && autoSync === false) return { ok: false };
  try {
    const outcome = toolbarOutcome ?? (syncState === "error" ? "error" : lastSync ? "ok" : "pending");
    await chrome.storage.local.set({ syncState: "running", toolbarOutcome: outcome, orderListProgress: 0 });
    await ensureOffscreenDocument();
    const { processedPageCursor } = await chrome.storage.local.get("processedPageCursor");
    const result = await sendOffscreen({
      type: mode === "delivered" ? "load-delivered" : "sync-processed",
      cursor: mode === "auto" ? processedPageCursor : ""
    });
    if (result?.requiresLogin) {
      const { lastConfirmedLogin = 0 } = await chrome.storage.local.get("lastConfirmedLogin");
      if (Date.now() - lastConfirmedLogin < 2 * 60_000) {
        await chrome.storage.local.set({
          syncState: "error", toolbarOutcome: "error", loginRequired: false,
          syncError: "Session confirmée. AliExpress ne répond pas encore à la synchronisation en arrière-plan."
        });
        return { ok: false };
      }
      await chrome.storage.local.set({ syncState: "login", loginRequired: true, syncError: "" });
      return { ok: false, requiresLogin: true };
    }
    if (result?.error) throw new Error(result.error);
    if (!Array.isArray(result?.orders)) throw new Error("AliExpress n’a pas renvoyé la liste des commandes.");
    await queueWrite(() => saveOrders(result.orders));
    await chrome.storage.local.set({ loginRequired: false });
    if (mode !== "delivered") {
      const coverage = {
        processedPageCursor: result.cursor || "",
        orderPageCursor: result.cursor || "",
        loadMorePending: result.loadMorePending === true
      };
      if (Number.isInteger(result.expectedActive)) coverage.expectedActive = result.expectedActive;
      await chrome.storage.local.set(coverage);
    }
    const attempted = new Set();
    if (mode !== "delivered") {
      await Promise.all([enrichDeliveryDates(mode, attempted), readAdditionalOrderViews(mode)]);
    }
    await enrichDeliveryDates(mode, attempted);
    await chrome.storage.local.set({ syncState: "ok", toolbarOutcome: "ok", syncError: "", detailProgress: null });
    return { ok: true };
  } catch (error) {
    await chrome.storage.local.set({ syncState: "error", toolbarOutcome: "error", syncError: error.message });
    return { ok: false };
  } finally {
    await chrome.offscreen.closeDocument().catch(() => {});
  }
}

async function openAliExpressLogin() {
  const { aliLoginTab } = await chrome.storage.session.get("aliLoginTab");
  if (Number.isInteger(aliLoginTab)) {
    const existing = await chrome.tabs.get(aliLoginTab).catch(() => null);
    if (existing && isAliExpressLogin(existing.url || existing.pendingUrl)) {
      await chrome.tabs.update(aliLoginTab, { active: true });
      return;
    }
  }
  const tab = await chrome.tabs.create({ url: ALI_LOGIN_URL, active: true });
  if (Number.isInteger(tab.id)) await chrome.storage.session.set({ aliLoginTab: tab.id });
}

function isAliExpressLogin(url) {
  return /^https:\/\/(?:login\.aliexpress\.com\/|www\.aliexpress\.com\/p\/ug-login-page\/)/i.test(url || "");
}

async function verifyLoginFromPopup() {
  const { loginRequired } = await chrome.storage.local.get("loginRequired");
  if (!loginRequired) return { ok: true };
  const { lastLoginProbe = 0 } = await chrome.storage.session.get("lastLoginProbe");
  if (runningSync) return runningSync;
  if (Date.now() - lastLoginProbe < 3000) return { ok: false };
  await chrome.storage.session.set({ lastLoginProbe: Date.now() });
  return syncInBackground("login-check");
}

async function readAdditionalOrderViews(mode) {
  const { lastExtraOrderScan = 0 } = await chrome.storage.local.get("lastExtraOrderScan");
  if (mode !== "manual" && Date.now() - lastExtraOrderScan < 5 * 60_000) return;

  const result = await sendOffscreen({ type: "sync-processing" }).catch(() => null);
  if (!Array.isArray(result?.orders)) return;
  const additional = result.orders.filter(order => order.statusKey !== "delivered");
  if (additional.length) await queueWrite(() => saveOrders(additional, false));
  await chrome.storage.local.set({ lastExtraOrderScan: Date.now() });
}

async function enrichDeliveryDates(mode, attempted = new Set()) {
  const { orders = [] } = await chrome.storage.local.get("orders");
  const checkedAt = Date.now();
  const eligible = orders.filter(order => /^\d{6,}$/.test(order.id) && !attempted.has(order.id) &&
    (mode === "delivered" || order.statusKey !== "delivered"))
    .map(order => ({
      id: order.id,
      needs: {
        date: !order.etaDate && checkedAt - (order.renderedDateCheckedAt || 0) >= 5 * 60_000,
        image: !order.imageVerified && checkedAt - (order.renderedProductCheckedAt || 0) >= 5 * 60_000,
        title: !order.titleVerified && checkedAt - (order.renderedProductCheckedAt || 0) >= 5 * 60_000,
        tracking: ["shipped", "transit"].includes(order.statusKey) &&
          checkedAt - (order.deliveryStepCheckedAt || 0) >= 5 * 60_000
      }
    }))
    .filter(({ needs }) => needs.date || needs.image || needs.title || needs.tracking)
    .sort((a, b) => Number(b.needs.date) - Number(a.needs.date));

  if (!eligible.length) return;
  let completed = 0;
  const total = eligible.length;
  await chrome.storage.local.set({ syncState: "dates", syncError: "", detailProgress: { completed, total } });
  let nextIndex = 0;
  async function readNext() {
    while (nextIndex < eligible.length) {
      const { id, needs } = eligible[nextIndex++];
      attempted.add(id);
      const result = await sendOffscreen({ type: "read-detail", id, needs }).catch(() => null);
      const outcome = result?.id === id ? result : { id, state: "failed" };
      await queueWrite(() => saveDeliveryResult(outcome, needs, { completed: ++completed, total }));
    }
  }
  await Promise.all(Array.from({ length: Math.min(eligible.length, 4) }, readNext));
}

async function saveDeliveryResult({ id, detail, state }, needs, detailProgress) {
  const { orders = [] } = await chrome.storage.local.get("orders");
  const order = orders.find(item => item.id === id);
  if (order) {
    const next = { ...order };
    if (needs.date) {
      next.renderedDateCheckedAt = Date.now();
      if (state && !order.etaDate) next.etaReadState = state;
    }
    if (needs.image || needs.title) next.renderedProductCheckedAt = Date.now();
    if (!order.etaDate && /^\d{4}-\d{2}-\d{2}$/.test(detail?.etaDate)) {
      next.etaDate = detail.etaDate;
      next.etaLabel = detail.etaLabel;
    }
    if (detail?.titleVerified && typeof detail.title === "string" && detail.title.trim()) {
      next.title = detail.title;
      next.titleVerified = true;
    }
    if (detail?.imageVerified && typeof detail.imageUrl === "string" && detail.imageUrl.startsWith("https://")) {
      next.imageUrl = detail.imageUrl;
      next.imageVerified = true;
    }
    if (typeof detail?.deliveryStep === "string" && detail.deliveryStep.trim()) {
      next.deliveryStep = detail.deliveryStep.slice(0, 360);
      next.deliveryLocale = typeof detail.deliveryLocale === "string" ? detail.deliveryLocale.slice(0, 25) : "";
      next.deliveryStepCheckedAt = Date.now();
    } else if (needs.tracking && !needs.date) {
      next.deliveryStepCheckedAt = Date.now();
    }
    await saveOrders([next], false, { detailProgress });
  } else {
    await chrome.storage.local.set({ detailProgress });
  }
}

function isOrdersPage(value) {
  return /^https:\/\/(?:[\w-]+\.)*aliexpress\.(?:com|fr|us)\/p\/order\/index\.html(?:[?#]|$)/i.test(value || "");
}

async function ensureOffscreenDocument() {
  const path = "offscreen.html";
  const contexts = await chrome.runtime.getContexts({
    contextTypes: ["OFFSCREEN_DOCUMENT"],
    documentUrls: [chrome.runtime.getURL(path)]
  });
  if (!contexts.length) {
    await chrome.offscreen.createDocument({
      url: path,
      reasons: ["DOM_SCRAPING"],
      justification: "Lire la page des commandes AliExpress en arrière-plan avec la session existante."
    });
  }
}

function sendOffscreen(message) {
  return chrome.runtime.sendMessage({ target: "offscreen", ...message });
}

chrome.runtime.onInstalled.addListener(async () => {
  const { orders } = await chrome.storage.local.get("orders");
  if (!orders) await chrome.storage.local.set({ orders: DEFAULT_ORDERS, notificationsEnabled: true, autoSync: true, syncInterval: 0.5, demoMode: true });
  await scheduleSync();
  syncInBackground().catch(console.error);
});

chrome.runtime.onStartup.addListener(() => syncInBackground().catch(console.error));
chrome.tabs.onUpdated.addListener((tabId, change, tab) => {
  if (change.status !== "complete" || !/^https:\/\/www\.aliexpress\.com\//i.test(tab.url || "") ||
      isAliExpressLogin(tab.url)) return;
  (async () => {
    const { aliLoginTab } = await chrome.storage.session.get("aliLoginTab");
    if (aliLoginTab !== tabId) return;
    await chrome.storage.session.remove("aliLoginTab");
    if (runningSync) await runningSync;
    const { loginRequired } = await chrome.storage.local.get("loginRequired");
    if (loginRequired) await syncInBackground("login-check");
  })().catch(console.error);
});
chrome.alarms.onAlarm.addListener(({ name }) => {
  if (name === SYNC_ALARM) syncInBackground().catch(console.error);
  if (name === TEST_BADGE_ALARM) refreshToolbar();
});
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === "session" && changes.testBadge) refreshToolbar();
  if (area !== "local") return;
  if (changes.loginRequired || changes.unreadCount || changes.toolbarOutcome || changes.syncState) refreshToolbar();
  if (!(changes.syncInterval || changes.autoSync)) return;
  scheduleSync().catch(console.error);
  if (changes.autoSync?.newValue === true) syncInBackground().catch(console.error);
});

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message.type === "order-list-progress" && sender.url === chrome.runtime.getURL("offscreen.html") &&
      Number.isSafeInteger(message.count) && message.count >= 0) {
    chrome.storage.local.set({ orderListProgress: message.count }).then(sendResponse, () => sendResponse());
    return true;
  }
  const popup = sender.url === chrome.runtime.getURL("popup.html");
  if (popup && message.type === "open-aliexpress-login") {
    openAliExpressLogin().then(() => sendResponse({ ok: true }), () => sendResponse({ ok: false }));
    return true;
  }
  if (popup && message.type === "verify-aliexpress-login") {
    verifyLoginFromPopup().then(sendResponse, () => sendResponse({ ok: false }));
    return true;
  }
  if (sender.tab && sender.frameId === 0 && isOrdersPage(sender.url) && message.type === "aliexpress-session-confirmed") {
    (async () => {
      const { loginRequired } = await chrome.storage.local.get("loginRequired");
      if (!loginRequired) return;
      await chrome.storage.local.set({ loginRequired: false, lastConfirmedLogin: Date.now(), syncError: "" });
      if (!runningSync) await syncInBackground("login-check");
    })().then(() => sendResponse({ ok: true }), () => sendResponse({ ok: false }));
    return true;
  }
  if (popup && message.type === "mark-updates-read" && Number.isSafeInteger(message.count) && message.count > 0) {
    queueWrite(async () => {
      const { unreadCount = 0 } = await chrome.storage.local.get("unreadCount");
      await chrome.storage.local.set({ unreadCount: Math.max(0, unreadCount - message.count) });
      return { ok: true };
    }).then(sendResponse, () => sendResponse({ ok: false }));
    return true;
  }
  if (popup || isOrdersPage(sender.url)) {
    if (message.type === "sync-now" || message.type === "sync-delivered" || message.type === "orders-page-ready") {
      const mode = message.type === "sync-delivered" ? "delivered" : message.type === "orders-page-ready" ? "page" : "manual";
      syncInBackground(mode).then(sendResponse, () => sendResponse({ ok: false }));
      return true;
    }
    if (popup && message.type === "test-notification") {
      if (testNotificationBatch) {
        sendResponse({ ok: false, error: "Un lot de notifications est déjà en cours." });
        return;
      }
      testNotificationBatch = sendTestNotifications(message.count ?? 1)
        .then(async result => {
          if (result.sent) {
            try {
              await showTestBadge(result.sent);
              return { ...result, badgePreview: true };
            } catch (error) {
              console.error(error);
            }
          }
          return result;
        })
        .finally(() => { testNotificationBatch = null; });
      testNotificationBatch.then(sendResponse, error => sendResponse({ ok: false, error: error.message }));
      return true;
    }
  }
  if (message.type === "order-detail-detected" && message.detail && sender.tab &&
      /^https:\/\/(?:[\w-]+\.)*aliexpress\.(?:com|fr|us)\/p\/order\/detail\.html(?:[?#]|$)/i.test(sender.url || "") &&
      new URL(sender.url).searchParams.get("orderId") === message.orderId) {
    queueWrite(async () => {
      const { orders = [] } = await chrome.storage.local.get("orders");
      const order = orders.find(item => item.id === message.orderId);
      if (order) {
        const detail = message.detail;
        const patch = {
          ...order, ...detail, id: order.id, renderedProductCheckedAt: Date.now(),
          ...(detail.deliveryStep && { deliveryStepCheckedAt: Date.now() })
        };
        await saveOrders([patch], false);
      }
    }).then(() => sendResponse({ ok: true }), () => sendResponse({ ok: false }));
    return true;
  }
});

scheduleSync().catch(console.error);
refreshToolbar();
