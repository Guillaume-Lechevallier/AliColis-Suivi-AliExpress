// AliExpress change souvent son HTML : les sélecteurs sont volontairement souples.
function orderText(element) {
  return element?.innerText || element?.textContent || "";
}

function detectOrders(root = document, origin = location.origin) {
  // AliExpress imbrique énormément de divs. On reconstruit donc chaque commande
  // à partir de son numéro de référence, puis on choisit le plus petit conteneur
  // qui contient à la fois ce numéro et un vrai lien produit.
  const cards = findOrderCards(root, origin);
  return [...cards].map(([reference, card]) => {
    const text = orderText(card).replace(/\s+/g, " ").trim();
    const product = readOrderProduct(card, origin);
    const seller = [...card.querySelectorAll('a[href*="/store"]')].map(link => orderText(link).trim()).find(Boolean) || "AliExpress";
    const tracking = text.match(/[A-Z]{2}\d{8,}[A-Z]{0,2}/)?.[0] || "—";
    const trackingUrl = origin + "/p/order/detail.html?orderId=" + reference;
    const etaLabel = extractEtaLabel(text, root.documentElement?.lang);
    const etaDate = parseDateToIso(etaLabel);
    const localizedStatus = orderText(card).split(/\r?\n/).map(normalizeOrderText).find(line =>
      Object.values(localizedStatuses).some(pattern => pattern.test(line))
    );
    const status = orderText(card).match(/^[ \t]*(En attente de livraison|Awaiting delivery|Livré(?:e?s?)|Delivered|Complétée?s?|Completed|Expédié(?:e?s?)|Shipped|En transit|In transit|En préparation|Preparing|Awaiting shipment|En attente d[’']expédition)[ \t]*$/im)?.[1] ||
      localizedStatus ||
      text.match(/En attente de livraison|Awaiting delivery|En transit|In transit|En préparation|Awaiting shipment/i)?.[0] ||
      "Mise à jour disponible";
    const viewStatus = { "load-delivered": "delivered", "sync-processed": "transit", "sync-processing": "preparing" };
    const statusKey = status === "Mise à jour disponible" ? (viewStatus[selectedOrderView] || "preparing") : classifyStatus(status);
    return { id: reference, title: "Commande AliExpress", seller, status, statusKey, tracking, trackingUrl, etaLabel, etaDate, ...product, updatedAt: "À l’instant", color: "blue" };
  });
}

function findOrderCards(root, origin) {
  const details = 'a[href*="/p/order/detail"]';
  const product = 'a[href*="/item/"]';
  const cards = new Map();
  const orderId = link => {
    try { return new URL(link.getAttribute("href"), origin).searchParams.get("orderId"); }
    catch { return null; }
  };
  for (const link of root.querySelectorAll(details)) {
    const reference = orderId(link);
    if (!/^\d{6,}$/.test(reference || "") || cards.has(reference)) continue;
    const listedCard = link.closest(".order-item");
    if (listedCard) {
      cards.set(reference, listedCard);
      continue;
    }
    cards.set(reference, link);
    for (let card = link.parentElement; card && card !== root.body; card = card.parentElement) {
      const links = [...card.querySelectorAll(details)];
      if (links.some(other => orderId(other) !== reference)) break;
      if (card.querySelector(product)) {
        cards.set(reference, card);
        break;
      }
    }
  }
  for (const element of root.querySelectorAll("div, li, article")) {
    if (!element.querySelector(product)) continue;
    const text = orderText(element);
    const ids = new Set([...text.matchAll(/(?:N[°º]\s*(?:de\s+)?référence|N[°º]\s*(?:de\s+)?commande|Order\s*(?:ID|No\.?|Number))\s*[:：#]?\s*(\d{6,})/gi)].map(match => match[1]));
    if (ids.size !== 1) continue;
    const [id] = ids;
    const previous = cards.get(id);
    if (previous?.matches(".order-item")) continue;
    if (!previous?.querySelector(product) || text.length < orderText(previous).length) cards.set(id, element);
  }
  return cards;
}

function parseDateToIso(value) {
  const normalized = value.trim().toLowerCase().replace(/\s+/g, " ");
  const english = normalized.match(/^(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\.?\s+(\d{1,2})(?:\s*[-–]\s*(\d{1,2}))?(?:,?\s+(\d{4}))?$/);
  if (english) {
    const month = ["jan","feb","mar","apr","may","jun","jul","aug","sep","oct","nov","dec"].indexOf(english[1].slice(0, 3));
    const day = Number(english[3] || english[2]);
    const year = Number(english[4] || new Date().getFullYear());
    const date = new Date(Date.UTC(year, month, day));
    return date.getUTCMonth() === month && date.getUTCDate() === day ? date.toISOString().slice(0, 10) : "";
  }
  const iso = normalized.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  const numeric = normalized.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (iso || numeric) {
    const [year, month, day] = iso ? iso.slice(1).map(Number) : numeric.slice(1).map(Number).reverse();
    const date = new Date(Date.UTC(year, month - 1, day));
    return date.getUTCMonth() === month - 1 && date.getUTCDate() === day ? date.toISOString().slice(0, 10) : "";
  }
  const months = { janvier: 0, février: 1, fevrier: 1, mars: 2, avril: 3, mai: 4, juin: 5, juillet: 6, août: 7, aout: 7, septembre: 8, octobre: 9, novembre: 10, décembre: 11, decembre: 11 };
  const match = String(value).toLowerCase().match(/^(\d{1,2})(?:\s*[-–]\s*(\d{1,2}))?\s+([\p{L}]+)\.?(?:\s+(\d{4}))?$/u);
  if (!match) return "";
  const month = Object.keys(months).find(name => match[3].length >= 3 && name.startsWith(match[3]));
  if (months[month] === undefined) return "";
  const year = Number(match[4] || new Date().getFullYear());
  const day = Number(match[2] || match[1]);
  const date = new Date(Date.UTC(year, months[month], day));
  return date.getUTCDate() === day ? date.toISOString().slice(0, 10) : "";
}

function extractEtaLabel(text, language) {
  const localized = localizedEstimate(text, language);
  if (localized) return localized;
  const normalized = text.replace(/\s+/g, " ");
  const afterLabel = normalized.match(/(?:date\s+de\s+livraison\s+estimée|livraison\s+estimée|livraison\s+prévue|arrivée\s+estimée|estimated\s+delivery(?:\s+date)?|expected\s+delivery(?:\s+date)?|estimated\s+arrival)\s*[:：]?\s*(?:du\s+|entre\s+le\s+|by\s+)?(.{1,100})/iu)?.[1];
  if (!afterLabel) return "Non indiquée";
  const english = afterLabel.match(/^(?:[a-z]{3,9}\.?\s+\d{1,2})(?:\s*[-–]\s*(?:[a-z]{3,9}\.?\s+)?\d{1,2})?(?:,?\s+\d{4})?/i)?.[0];
  if (english) {
    const end = english.match(/[-–]\s*([a-z].*)$/i)?.[1] || english;
    if (parseDateToIso(end)) return end;
  }
  const dates = [...afterLabel.matchAll(/\d{4}-\d{2}-\d{2}|\d{1,2}\/\d{1,2}\/\d{4}|\d{1,2}(?:\s*(?:[-–]|au|à)\s*\d{1,2})?\s*[\p{L}]+\.?(?:\s*\d{4})?/giu)];
  const first = dates[0]?.[0].replace(/^(\d{1,2})(?=\p{L})/u, "$1 ").replace(/\s+(?:au|à)\s+/i, "–");
  if (!first || !parseDateToIso(first)) return "Non indiquée";
  const second = dates[1];
  if (second && /^\s*(?:[-–]|au|à|et(?:\s+le)?)\s*$/i.test(afterLabel.slice(dates[0].index + dates[0][0].length, second.index))) {
    const endpoint = second[0].replace(/^(\d{1,2})(?=\p{L})/u, "$1 ");
    if (parseDateToIso(endpoint)) return endpoint;
  }
  return first;
}

function classifyStatus(status) {
  const localized = Object.entries(localizedStatuses).find(([, pattern]) => pattern.test(normalizeOrderText(status)));
  if (localized) return localized[0];
  if (/^(livré(?:e?s?)|delivered|complétée?s?|completed)$/i.test(status)) return "delivered";
  if (/transit|attente de livraison|awaiting delivery/i.test(status)) return "transit";
  if (/^(?:awaiting shipment|en attente d[’']expédition|preparing|en préparation)$/i.test(status)) return "preparing";
  if (/shipp|expédi|traitée|processed/i.test(status)) return "shipped";
  return "preparing";
}

function extractDetailEta(body) {
  const field = body.querySelector(".order-detail-item-track-eta-text");
  if (field) {
    const localized = localizedEstimate(orderText(field), body.ownerDocument.documentElement?.lang, true);
    if (localized) return localized;
  }
  const visible = extractEtaLabel(body.innerText || body.textContent || "", body.ownerDocument.documentElement?.lang);
  if (visible !== "Non indiquée") return visible;
  for (const script of body.ownerDocument.querySelectorAll("script:not([src])")) {
    const date = script.textContent.match(/"(?:estimatedDeliveryDate|estimatedDeliveryEndDate)"\s*:\s*"(\d{4}-\d{2}-\d{2})(?:T[^"]*)?"/i)?.[1];
    if (date && parseDateToIso(date)) return date;
  }
  return "Non indiquée";
}

function readOrderProduct(card, origin, detail = false) {
  const titleSelector = detail ? ".order-detail-item-content .item-title" : ".order-item-content-info-name";
  const photoSelector = detail ? ".order-detail-item-content-img" : ".order-item-content-img";
  const titleBlock = card.querySelector(titleSelector);
  const titleNode = titleBlock?.querySelector("[title]");
  const title = (titleNode?.getAttribute("title") || orderText(titleBlock?.querySelector("a") || titleBlock)).trim();
  const photo = card.querySelector(photoSelector);
  const image = photo?.matches("img") ? photo : photo?.querySelector("img");
  const imageUrl = [photo, image].filter(Boolean).flatMap(node => {
    const background = node.style?.backgroundImage || node.ownerDocument?.defaultView?.getComputedStyle(node).backgroundImage || "";
    return [background.match(/url\(["']?([^"')]+)["']?\)/i)?.[1], node.currentSrc,
      ...["data-src", "data-original", "data-lazy-src", "src"].map(name => node.getAttribute(name))];
  }).map(source => productPhotoUrl(source, origin)).find(Boolean);
  return {
    ...(title && { title, titleVerified: true }),
    ...(imageUrl && { imageUrl, imageVerified: true })
  };
}

function productPhotoUrl(value, origin) {
  if (!value) return "";
  try {
    const url = new URL(value, origin);
    if (url.protocol !== "https:" ||
        !/(?:^|\.)(?:aliexpress-media\.com|alicdn\.com|aliexpress\.com)$/.test(url.hostname) ||
        !/\.(?:avif|webp|jpe?g|png)(?:$|[_.])/i.test(url.pathname) ||
        /272x80|logo|banner|placeholder|avatar|sprite|choice[-_.]/i.test(url.pathname)) return "";
    return url.href;
  } catch {
    return "";
  }
}

async function collectAllVisibleOrders(initial, deadline = Date.now() + 50_000, onProgress = () => {}) {
  const seen = new Map(initial.map(order => [order.id, order]));
  const knownButton = () => document.querySelector(".order-more button");
  const offsets = new Map();
  const current = new URL(location.href);
  const nextLink = () => nextOrderPageUrl(document, current);
  const remember = () => {
    const batch = detectOrders();
    for (const order of batch) seen.set(order.id, order);
    return batch;
  };
  let loadMorePending = false;
  try {
    let unchanged = 0;
    let failedClicks = 0;
    while (Date.now() < deadline && unchanged < 4) {
      const loadMore = knownButton();
      if (loadMore) {
        loadMorePending = true;
        const before = seen.size;
        const waitUntil = Math.min(deadline, Date.now() + 8500);
        onProgress(before);
        if (!loadMore.disabled && loadMore.getAttribute("aria-disabled") !== "true") {
          loadMore.scrollIntoView({ block: "center", behavior: "instant" });
          loadMore.click();
        }
        do {
          await new Promise(resolve => setTimeout(resolve, 350));
          remember();
        } while (Date.now() < waitUntil && seen.size === before && knownButton());
        if (seen.size > before) {
          failedClicks = 0;
          onProgress(seen.size);
          continue;
        }
        if (!knownButton()) break;
        if (++failedClicks >= 2) break;
        continue;
      }
      if (loadMorePending) break;
      const list = document.querySelector(".page-content") || document.body;
      if (nextLink()) break;
      const size = seen.size;
      const visibleIds = new Set(remember().map(order => order.id));
      const next = findNextOrderPage(list);
      if (next) {
        next.click();
        const pageDeadline = Math.min(deadline, Date.now() + 4500);
        do {
          await new Promise(resolve => setTimeout(resolve, 300));
        } while (Date.now() < pageDeadline && !remember().some(order => !visibleIds.has(order.id)));
      } else {
        const scrollTargets = [document.scrollingElement, ...[list, ...list.querySelectorAll("div")].filter(element =>
          element.clientHeight > 120 && element.scrollHeight - element.clientHeight > 100 &&
          /^(auto|scroll|overlay)$/.test(getComputedStyle(element).overflowY)
        )].filter(Boolean);
        let moved = false;
        for (const target of new Set(scrollTargets)) {
          if (!offsets.has(target)) offsets.set(target, target.scrollTop);
          const before = target.scrollTop;
          target.scrollTop += Math.max(200, target.clientHeight * 0.9);
          moved ||= target.scrollTop > before;
        }
        await new Promise(resolve => setTimeout(resolve, 350));
        remember();
        if (moved) continue;
      }
      unchanged = seen.size === size ? unchanged + 1 : 0;
    }
  } finally {
    for (const [target, offset] of offsets) target.scrollTop = offset;
  }
  remember();
  return { orders: [...seen.values()], loadMorePending: Boolean(knownButton()) };
}

function findNextOrderPage(list) {
  const loadMore = list.querySelector(".order-more button");
  if (loadMore?.getClientRects().length && !loadMore.disabled &&
      loadMore.getAttribute("aria-disabled") !== "true" &&
      /^(?:voir les commandes|view orders|see orders|view more orders|load more orders)$/i.test(orderText(loadMore).trim())) {
    return loadMore;
  }
  const selector = 'button, .next-pagination-item, .ant-pagination-next, [role="button"], a[href="#"], [class*="load-more" i], [class*="loadmore" i]';
  return [...list.querySelectorAll(selector)].find(button => {
    const label = button.getAttribute("aria-label") || button.title || button.innerText?.trim() || "";
    return button.getClientRects().length && !button.disabled &&
      !button.closest('[aria-disabled="true"], [class*="disabled"]') &&
      (/^(?:page suivante|suivant(?:e)?|next(?: page)?|(?:afficher|voir|charger)(?: davantage| plus)(?: de commandes)?|(?:load|show|see|view) more(?: orders)?)$/i.test(label) ||
        button.classList.contains("next-pagination-item-next") || button.classList.contains("ant-pagination-next"));
  });
}
function expectedActiveOrders(text) {
  const tabs = [...document.querySelectorAll(".order-nav .comet-tabs-nav .comet-tabs-nav-item")];
  const processingCount = countOrderTab(structuralOrderTab(tabs, "sync-processing"));
  const processedCount = countOrderTab(structuralOrderTab(tabs, "sync-processed"));
  if (processingCount !== null && processedCount !== null) return processingCount + processedCount;
  const preparing = text.match(/(?:^|[\s>])(?:Traitement|En cours de traitement|Processing)\s*\((\d+)\)/i);
  const processed = text.match(/(?:^|[\s>])(?:Traitées?|Processed|Shipped|Awaiting delivery)\s*\((\d+)\)/i);
  return preparing && processed ? Number(preparing[1]) + Number(processed[1]) : null;
}

function nextOrderPageUrl(root, current) {
  let link = root.querySelector('a[rel~="next"], a[aria-label="Next page" i], a[aria-label="Page suivante" i], .next-pagination-item-next a[href], .ant-pagination-next a[href]');
  if (!link) {
    const active = root.querySelector('[aria-current="page"], .next-pagination-item-current, .ant-pagination-item-active');
    const pagination = active?.closest('[class*="pagination" i], nav');
    const page = Number(orderText(active).trim());
    if (pagination && page > 0) {
      link = [...pagination.querySelectorAll("a[href]")].find(anchor => Number(orderText(anchor).trim()) === page + 1);
    }
  }
  if (!link || link.closest('[aria-disabled="true"], [class*="disabled"]')) return "";
  try {
    const url = new URL(link.getAttribute("href"), current);
    if (url.origin !== current.origin || url.pathname !== current.pathname || url.search === current.search) return "";
    return url.href;
  } catch {
    return "";
  }
}
function extractDetailData(body, origin = location.origin) {
  const label = extractDetailEta(body);
  const product = readOrderProduct(body, origin, true);
  const tracking = [...body.querySelectorAll(".order-detail-item-track .order-detail-item-track-info")]
    .map(node => normalizeOrderText(orderText(node)))
    .filter(text => text.length > 3 && text.length <= 180);
  const unique = [...new Set(tracking)];
  const delivery = unique.length ? {
    deliveryStep: unique.join(" · ").slice(0, 360),
    deliveryLocale: body.ownerDocument.documentElement?.lang || ""
  } : {};
  return label === "Non indiquée" ? { ...product, ...delivery } :
    { ...product, ...delivery, etaLabel: label, etaDate: parseDateToIso(label) };
}

async function readRenderedDetail(needs = {}) {
  const deadline = Date.now() + 13_000;
  const data = {};
  while (Date.now() < deadline) {
    if (document.body) Object.assign(data, extractDetailData(document.body));
    const dateReady = !needs.date || Boolean(data.etaDate);
    const productReady = (!needs.image || data.imageVerified) && (!needs.title || data.titleVerified) &&
      (!needs.tracking || data.deliveryStep);
    if (dateReady && ((needs.date && needs.preferDate !== false) || productReady)) break;
    await new Promise(resolve => setTimeout(resolve, 350));
  }
  return data;
}
let selectedOrderView;
let attemptedOrderView;
const orderViewLabels = {
  "load-delivered": /^(?:Complétées?|Completed)(?:\s*\(\d+\))?$/i,
  "sync-processing": /^(?:Traitement|En cours de traitement|Processing)(?:\s*\(\d+\))?$/i,
  "sync-processed": /^(?:Traitées?|Expédiées?|Processed|Shipped|Awaiting delivery)(?:\s*\(\d+\))?$/i
};

function isSelectedOrderTab(tab) {
  for (let node = tab, depth = 0; node && depth < 3; node = node.parentElement, depth++) {
    if (node.getAttribute("aria-selected") === "true" || node.getAttribute("aria-current") === "page" ||
        [...node.classList].some(name => /(?:^|[-_])(?:is-)?(?:active|current|selected)$/i.test(name))) return true;
  }
  return false;
}

async function selectOrderView(mode) {
  if (selectedOrderView === mode) return true;
  const nav = document.querySelector(".order-nav .comet-tabs-nav");
  if (nav) {
    const tabs = [...nav.querySelectorAll(".comet-tabs-nav-item")];
    const item = tabs.find(tab => orderViewLabels[mode]?.test(orderText(tab).trim())) || structuralOrderTab(tabs, mode);
    if (!item) return false;
    if (item.classList.contains("comet-tabs-nav-item-active")) {
      selectedOrderView = mode;
      return true;
    }
    if (attemptedOrderView?.mode !== mode) {
      attemptedOrderView = { mode };
      item.click();
      await new Promise(resolve => setTimeout(resolve, 900));
    }
    const selected = nav.querySelector(".comet-tabs-nav-item-active");
    const selectedIndex = tabs.indexOf(item);
    const latestTabs = [...nav.querySelectorAll(".comet-tabs-nav-item")];
    if (selected && (orderViewLabels[mode]?.test(orderText(selected).trim()) ||
        (latestTabs.length === tabs.length && latestTabs[selectedIndex] === selected))) {
      selectedOrderView = mode;
      return true;
    }
    return false;
  }
  const controls = [...document.querySelectorAll('[role="tab"], button, a, li, div, span')];
  const matches = controls.filter(element => {
    if (!element.getClientRects().length || !orderViewLabels[mode]?.test(orderText(element).trim())) return false;
    for (let parent = element.parentElement, depth = 0; parent && depth < 4; parent = parent.parentElement, depth++) {
      if (parent.querySelector('a[href*="/p/order/detail"]')) break;
      if (/\b(?:Tout voir|En attente de paiement|All orders|Awaiting payment)\b/i.test(orderText(parent))) return true;
    }
    return element.matches('[role="tab"]');
  });
  const tab = matches.find(element => element.matches('[role="tab"], button, a, li')) || matches.at(-1);
  if (!tab) return false;
  const signature = () => [...document.querySelectorAll('a[href*="/p/order/detail"]')]
    .map(link => link.getAttribute("href")).join("|");
  if (attemptedOrderView?.mode !== mode) {
    const alreadySelected = isSelectedOrderTab(tab);
    if (alreadySelected) {
      selectedOrderView = mode;
      return true;
    }
    attemptedOrderView = { mode, signature: signature() };
    tab.click();
    await new Promise(resolve => setTimeout(resolve, 900));
  }
  const current = signature();
  const empty = /^(?:Aucune commande(?: trouvée)?|No orders(?: found)?)[.!]?$/im.test(orderText(document.body));
  if ((current && current !== attemptedOrderView.signature) || isSelectedOrderTab(tab) || empty) {
    selectedOrderView = mode;
    return true;
  }
  return false;
}

async function detectOrderDetail() {
  const orderId = new URLSearchParams(location.search).get("orderId");
  if (!/^\d+$/.test(orderId || "")) return;
  const detail = await readRenderedDetail({ date: true, image: true, title: true, tracking: true, preferDate: false });
  if (!Object.keys(detail).length) return;
  chrome.runtime.sendMessage({ type: "order-detail-detected", orderId, detail }).catch(() => {});
}
if (location.pathname === "/p/order/detail.html" && window === window.top) detectOrderDetail().catch(console.error);

async function collectOrdersForSync(mode, onProgress) {
  const delivered = mode === "load-delivered";
  const startedAt = Date.now();
  const deadline = startedAt + 12_000;
  while (Date.now() < deadline) {
    if (await selectOrderView(mode)) {
      const initial = detectOrders();
      if (initial.length) {
        const { orders, loadMorePending } = await collectAllVisibleOrders(initial, startedAt + 50_000, onProgress);
        if (delivered) return { orders: orders.filter(order => order.statusKey === "delivered") };
        return {
          orders,
          loadMorePending,
          expectedActive: expectedActiveOrders(orderText(document.body)),
          nextUrl: nextOrderPageUrl(document, new URL(location.href))
        };
      }
      const tab = document.querySelector(".order-nav .comet-tabs-nav-item-active");
      if (countOrderTab(tab) === 0 || /^(?:Aucune commande(?: trouvée)?|No orders(?: found)?|No hay pedidos|Keine Bestellungen|Nessun ordine|Nenhum pedido|Нет заказов|注文がありません|暂无订单|沒有訂單|주문이 없습니다)[.!]?$/im.test(document.body.innerText)) {
        return { orders: [] };
      }
    }
    await new Promise(resolve => setTimeout(resolve, 350));
  }
  const login = document.querySelector('input[type="password"]');
  const detailLinks = document.querySelectorAll('a[href*="/p/order/detail"]').length;
  const prompt = document.querySelector(".page-content");
  const signIn = !detailLinks && prompt && [...prompt.querySelectorAll("button, a")].some(control =>
    control.getClientRects().length && /^(?:se connecter|sign in|log in|connexion|register\/sign in)$/i.test(orderText(control).trim())
  );
  if (login?.getClientRects().length || signIn) {
    return { requiresLogin: true };
  }
  if (selectedOrderView !== mode) {
    const label = mode === "sync-processed" ? "Traitées" : mode === "sync-processing" ? "Traitement" : "Complétées";
    return { error: "AliExpress n’a pas confirmé le chargement de la vue « " + label + " »." };
  }
  if (detailLinks) {
    return { error: "AliExpress affiche des liens de commande, mais AliColis n’a pas pu lire les fiches produit." };
  }
  return { error: "Le cadre AliExpress a répondu, mais la liste des commandes ne s’est pas affichée en arrière-plan." };
}

if (window !== window.top &&
    (location.hostname === "login.aliexpress.com" || location.pathname === "/p/ug-login-page/login.html")) {
  const extensionOrigin = chrome.runtime.getURL("").replace(/\/$/, "");
  if (location.ancestorOrigins?.[0] === extensionOrigin || location.hash === "#alicolis-sync") {
    window.parent.postMessage({ type: "alicolis-login-required" }, extensionOrigin);
  }
}

if (["/p/order/index.html", "/p/order/detail.html"].includes(location.pathname) && window !== window.top) {
  const extensionOrigin = chrome.runtime.getURL("").replace(/\/$/, "");
  const detailPage = location.pathname === "/p/order/detail.html";
  let reading = false;
  window.addEventListener("message", async event => {
    const request = event.data;
    if (reading || event.source !== window.parent || event.origin !== extensionOrigin ||
        request?.type !== "alicolis-sync-request") return;
    if (detailPage) {
      if (request.mode !== "read-detail" ||
          request.orderId !== new URLSearchParams(location.search).get("orderId")) return;
    } else if (!["load-delivered", "sync-processing", "sync-processed"].includes(request.mode)) return;

    reading = true;
    const reply = (type, result) => event.source.postMessage({
      type, requestId: request.requestId, result
    }, extensionOrigin);
    try {
      const result = detailPage
        ? { detail: await readRenderedDetail(request.needs) }
        : await collectOrdersForSync(request.mode, count => reply("alicolis-sync-progress", { count }));
      reply("alicolis-sync-result", result);
    } catch {
      reply("alicolis-sync-result", { error: "La lecture des commandes AliExpress a échoué." });
    } finally {
      reading = false;
    }
  });
  if (location.hash === "#alicolis-sync" || location.ancestorOrigins?.[0] === extensionOrigin) {
    window.parent.postMessage({ type: "alicolis-sync-ready" }, extensionOrigin);
  }
}

if (location.pathname === "/p/order/index.html" && window === window.top) {
  const mount = document.createElement("div");
  mount.style.cssText = "position:fixed;right:20px;bottom:20px;z-index:2147483640";
  const root = mount.attachShadow({ mode: "closed" });
  root.innerHTML = `
    <style>
      :host{font:14px system-ui,sans-serif;color:#252525}
      button{cursor:pointer;font:inherit;border:1px solid #e8dfd9;border-radius:8px;padding:8px 12px;background:white;color:#252525}
      #launcher{background:#972e1e;color:white;font-weight:650;border:0;box-shadow:0 3px 12px #0003}
      section{box-sizing:border-box;width:min(360px,calc(100vw - 40px));max-height:60vh;overflow:auto;margin-bottom:8px;border:1px solid #e8dfd9;border-radius:12px;padding:14px;background:#fff9f5;box-shadow:0 8px 30px #0002}
      #launcher{display:block;margin-left:auto}
      h2,p,ul{margin:0 0 10px} h2{font-size:16px}
      ul{list-style:none;padding:0}
      li{border-top:1px solid #e8dfd9;padding:9px 0}
      a,small{display:block} a{color:#81291b;text-decoration:underline} small{margin-top:3px;color:#56504b}
      #connect{padding:12px 16px;border-radius:8px;background:#a82a12;color:#fff;text-align:center;text-decoration:none;font-weight:650}
      #connect[hidden],#panelContent[hidden]{display:none}
    </style>
    <section id="panel" aria-label="Suivi AliColis" hidden>
      <a id="connect" href="https://login.aliexpress.com/?return_url=https%3A%2F%2Fwww.aliexpress.com%2Fp%2Forder%2Findex.html" target="_blank" rel="noopener noreferrer" hidden>Se connecter à AliExpress</a>
      <div id="panelContent" hidden>
        <h2>Suivi AliColis</h2>
        <p role="status"></p>
        <ul></ul>
        <button id="refresh" type="button">Actualiser</button>
      </div>
    </section>
    <button id="launcher" type="button" aria-controls="panel" aria-expanded="false">Suivi AliColis</button>`;
  document.body.append(mount);
  const panel = root.querySelector("section");
  const launcher = root.querySelector("#launcher");
  const refresh = root.querySelector("#refresh");
  const status = root.querySelector("p");
  const list = root.querySelector("ul");
  const connect = root.querySelector("#connect");
  const panelContent = root.querySelector("#panelContent");

  async function renderPanel() {
    const data = await chrome.storage.local.get(["orders", "syncState", "syncError", "loginRequired"]);
    connect.hidden = !data.loginRequired;
    panelContent.hidden = Boolean(data.loginRequired);
    if (data.loginRequired) {
      list.replaceChildren();
      return;
    }
    const orders = (data.orders || []).filter(order => /^\d+$/.test(order.id) && order.statusKey !== "delivered");
    const rows = orders.map(order => {
      const item = document.createElement("li");
      const link = document.createElement("a");
      link.href = location.origin + "/p/order/detail.html?orderId=" + order.id;
      link.textContent = order.title;
      const details = document.createElement("small");
      details.textContent = [order.status, order.etaDate && order.etaLabel].filter(Boolean).join(" · ");
      item.append(link, details);
      return item;
    });
    list.replaceChildren(...rows);
    status.textContent = data.syncState === "running" ? "Synchronisation en cours…" :
      data.syncState === "error" ? data.syncError :
      orders.length ? orders.length + " commande(s) en cours" : "Aucune commande en cours synchronisée.";
    refresh.disabled = data.syncState === "running";
  }

  launcher.addEventListener("click", () => {
    panel.hidden = !panel.hidden;
    launcher.setAttribute("aria-expanded", String(!panel.hidden));
    if (!panel.hidden) renderPanel().catch(console.error);
  });
  refresh.addEventListener("click", () => chrome.runtime.sendMessage({ type: "sync-now" }).catch(console.error));
  chrome.storage.onChanged.addListener((_, area) => {
    if (area === "local" && !panel.hidden) renderPanel().catch(console.error);
  });
  chrome.storage.local.get("loginRequired").then(({ loginRequired }) => {
    if (!loginRequired) {
      return chrome.runtime.sendMessage({ type: "orders-page-ready" });
    }

    // La page principale fournit une preuve que la session ouvre les commandes.
    const observer = new MutationObserver(confirmSession);
    const timeout = setTimeout(() => observer.disconnect(), 15_000);
    function confirmSession() {
      if (!document.querySelector('.order-item a[href*="/p/order/detail"]')) return;
      observer.disconnect();
      clearTimeout(timeout);
      chrome.runtime.sendMessage({ type: "aliexpress-session-confirmed" }).catch(() => {});
    }
    observer.observe(document.body, { childList: true, subtree: true });
    confirmSession();
  }).catch(() => {});
}
