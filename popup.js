const $ = (s) => document.querySelector(s);
let orders = [];
let currentData = {};
let orderMarkup = "";
const openDates = new Set();
async function load() {
  currentData = await chrome.storage.local.get(["orders", "demoMode", "lastSync", "notificationsEnabled", "autoSync", "syncInterval", "syncState", "syncError", "expectedActive", "orderPageCursor", "orderListProgress", "loadMorePending", "loginRequired", "unreadCount", "detailProgress"]);
  orders = (currentData.orders || []).filter(order => /^\d+$/.test(order.id));
  render();
}
function loadSettings() {
  const data = currentData;
  $("#notifications").checked = data.notificationsEnabled !== false;
  $("#demoMode").checked = data.demoMode !== false;
  $("#autoSync").checked = data.autoSync !== false;
  $("#syncInterval").value = String(data.syncInterval || 0.5);
}
function render(data = currentData) {
  if (!renderSession(data.loginRequired)) return;
  const busy = ["running", "dates"].includes(data.syncState);
  const loadingOrders = busy && !orders.length && !data.loginRequired;
  renderActivity(data, busy);
  $("#ordersLoading").hidden = !loadingOrders;
  $("#orders").setAttribute("aria-busy", String(loadingOrders));
  for (const group of $("#orders").querySelectorAll(".date-group")) {
    if (group.open) openDates.add(group.dataset.date);
    else openDates.delete(group.dataset.date);
  }
  $("#syncIssue").textContent = data.syncState === "error" ? data.syncError : "";
  $("#refresh").disabled = busy;
  $("#refresh").classList.toggle("is-refreshing", busy);
  const query = $("#search").value.toLowerCase(); const filter = $("#filter").value; const etaFilter = $("#etaFilter").value; const today = new Date(); today.setHours(0, 0, 0, 0);
  const activeView = document.querySelector(".view-tab.active")?.dataset.view || "all";
  const isDelivered = (order) => order.statusKey === "delivered" || (/\b(livré|livrée|livrés|livrées|delivered|complétée|completed)\b/i.test(order.status || "") && !/livraison/i.test(order.status || ""));
  const activeCount = orders.filter(order => !isDelivered(order)).length;
  if (activeView === "all" && !data.loginRequired && !$("#syncIssue").textContent && data.expectedActive > activeCount) {
    $("#syncIssue").textContent = activeCount + " commandes chargées sur " + data.expectedActive + " indiquées par AliExpress.";
  } else if (activeView === "all" && !data.loginRequired && !$("#syncIssue").textContent && data.orderPageCursor) {
    $("#syncIssue").textContent = "La collecte reprendra à la page suivante au prochain cycle.";
  } else if (activeView === "all" && !data.loginRequired && !$("#syncIssue").textContent && data.loadMorePending && data.syncState !== "running") {
    $("#syncIssue").textContent = "AliExpress n’a pas chargé le dernier lot. Nouvelle tentative au prochain cycle.";
  }
  const visible = orders.filter(o => {
    const eta = o.etaDate ? new Date(`${o.etaDate}T00:00:00`) : null; const days = eta ? Math.ceil((eta - today) / 86400000) : null;
    const etaOk = etaFilter === "all" || (etaFilter === "overdue" && days !== null && days < 0) || (etaFilter === "7" && days !== null && days >= 0 && days <= 7) || (etaFilter === "30" && days !== null && days >= 0 && days <= 30);
    const viewOk = activeView === "all" ? !isDelivered(o) : activeView === "delivered" ? isDelivered(o) : activeView === "transit" ? ["transit", "shipped"].includes(o.statusKey) && !isDelivered(o) : o.statusKey === activeView && !isDelivered(o);
    return (!query || `${o.title} ${o.seller} ${o.tracking}`.toLowerCase().includes(query)) && (filter === "all" || o.statusKey === filter) && etaOk && viewOk;
  });
  const markup = groupByDeliveryDate(visible).map(([date, group]) => {
    const label = date ? formatDeliveryDate(date) : "Sans date estimée";
    const count = group.length + (group.length === 1 ? " commande" : " commandes");
    return '<details class="date-group" data-date="' + date +
      '"><summary class="date-group-heading">' + escapeHtml(label) + '<span>' + count + '</span></summary>' +
      '<div class="date-group-body">' + group.map(renderOrder).join("") + '</div></details>';
  }).join("");
  if (orderMarkup !== markup) {
    const focusedDate = document.activeElement?.closest(".date-group")?.dataset.date;
    $("#orders").innerHTML = orderMarkup = markup;
    for (const group of $("#orders").querySelectorAll(".date-group")) {
      group.open = openDates.has(group.dataset.date);
      if (group.dataset.date === focusedDate) group.querySelector("summary").focus();
    }
  }
  $("#empty").hidden = visible.length > 0; $("#allCount").textContent = orders.filter(o => !isDelivered(o)).length; $("#rowCount").textContent = `${visible.length} ligne${visible.length > 1 ? "s" : ""}`; $("#inTransit").textContent = orders.filter(o => ["transit", "shipped"].includes(o.statusKey) && !isDelivered(o)).length; $("#toAct").textContent = orders.filter(o => o.statusKey === "preparing" && !isDelivered(o)).length; $("#delivered").textContent = orders.filter(o => isDelivered(o)).length; $("#mode").textContent = data.demoMode === false ? "Synchronisé avec AliExpress" : "Mode démo"; $("#sync").textContent = data.lastSync ? `Dernière synchro : ${new Date(data.lastSync).toLocaleTimeString("fr-FR", {hour:"2-digit", minute:"2-digit"})}` : "Commandes actives à surveiller"; $("#toggleNotif").textContent = data.notificationsEnabled === false ? "Notifications désactivées" : "Notifications activées";
  $("#empty").hidden = loadingOrders || visible.length > 0;
  const date = data.lastSync ? new Date(data.lastSync).toLocaleString("fr-FR", { dateStyle: "short", timeStyle: "short" }) : "";
  const summary = date ? "Liste mise à jour · " + date : "Première synchronisation en attente";
  $("#sync").textContent = data.syncState === "running"
    ? (data.orderListProgress ? data.orderListProgress + " commandes traitées lues…" : "Synchronisation de la liste…")
    : summary;
  const found = visible.filter(order => order.etaDate).length;
  const failed = visible.filter(order => !order.etaDate && order.etaReadState === "failed").length;
  const missing = visible.filter(order => !order.etaDate && order.etaReadState === "missing").length;
  const pending = visible.length - found - failed - missing;
  const progress = visible.length ? [found + "/" + visible.length + " dates trouvées"] : [];
  if (pending) progress.push(pending + " à vérifier");
  if (missing) progress.push(missing + " sans date affichée");
  if (failed) progress.push(failed + " fiches non lues");
  if (data.syncState === "dates" && data.detailProgress) {
    const { completed, total } = data.detailProgress;
    progress.push(completed + "/" + total + " fiches vérifiées");
  }
  $("#etaProgress").textContent = progress.join(" · ");
  $("#mode").textContent = data.autoSync === false ? "Synchronisation automatique désactivée" : "Synchronisation automatique activée";
}
function renderSession(loginRequired) {
  const signedOut = Boolean(loginRequired);
  $("#loginScreen").hidden = !signedOut;
  $("#dashboard").hidden = signedOut;
  document.body.classList.toggle("session-locked", signedOut);
  if (signedOut) {
    $("#settingsPanel").hidden = true;
    $("#orders").replaceChildren();
    orderMarkup = "";
  }
  return !signedOut;
}

function renderActivity(data, busy) {
  const unread = data.unreadCount || 0;
  const state = data.syncState === "error" ? "error" : unread ? "unread" : busy ? "loading" : "clear";
  $("#activityCard").hidden = false;
  $("#activityCard").dataset.state = state;
  $("#activityIcon").textContent = { clear: "✓", unread: "✦", loading: "", error: "!" }[state];
  $("#activityTitle").textContent = state === "unread" ? "Nouveautés à consulter" :
    state === "loading" ? "Actualisation en cours" : state === "error" ? "Synchronisation interrompue" : "Rien à signaler";
  const explanation = busy ? (data.syncState === "dates" ? "Vérification des dates de livraison" : "Lecture des commandes AliExpress") : "";
  $("#activityHint").textContent = explanation;
  $("#activityHint").hidden = !explanation;
  $("#activityCount").textContent = String(unread);
  $("#activityCount").setAttribute("aria-label", unread + (unread === 1 ? " nouveauté non lue" : " nouveautés non lues"));
  $("#activityCount").hidden = !unread;
  $("#markUpdatesRead").hidden = !unread;
}

$("#markUpdatesRead").addEventListener("click", async () => {
  const button = $("#markUpdatesRead");
  button.disabled = true;
  try {
    const result = await chrome.runtime.sendMessage({ type: "mark-updates-read", count: currentData.unreadCount || 0 });
    if (!result?.ok) throw new Error("Impossible de marquer les nouveautés comme lues.");
    await load();
  } catch {
    $("#notificationResult").textContent = "Impossible de marquer les nouveautés comme lues.";
  } finally {
    button.disabled = false;
  }
});
function groupByDeliveryDate(orders) {
  const groups = new Map();
  for (const order of orders) {
    const date = /^\d{4}-\d{2}-\d{2}$/.test(order.etaDate) ? order.etaDate : "";
    if (!groups.has(date)) groups.set(date, []);
    groups.get(date).push(order);
  }
  return [...groups].sort(([first], [second]) => first && second ? first.localeCompare(second) : Number(!first) - Number(!second));
}

function formatDeliveryDate(date) {
  return new Intl.DateTimeFormat("fr-FR", {
    day: "numeric", month: "long", year: "numeric", timeZone: "UTC"
  }).format(new Date(date + "T00:00:00Z"));
}

function renderOrder(o) {
  const cachedTitle = o.title || "Commande AliExpress";
  const title = !o.titleVerified && /early bird|only \d+\s+left|prix de lancement|offre de bienvenue/i.test(cachedTitle)
    ? "Commande AliExpress" : cachedTitle;
  const picture = o.imageVerified && o.imageUrl ? `<img class="product-image" src="${escapeHtml(o.imageUrl)}" alt="" referrerpolicy="no-referrer" loading="lazy">` : "";
  return `<article class="order" data-url="${escapeHtml(o.trackingUrl || "")}" title="Ouvrir le suivi de cette commande"><div class="cell-product">${picture}<div class="thumb ${escapeHtml(o.color || "blue")}" ${picture ? "hidden" : ""}>${escapeHtml(title.charAt(0).toUpperCase())}</div><h3>${escapeHtml(title)}</h3></div><div>${renderStatus(o)}</div><div class="cell-text">${escapeHtml(deliveryLabel(o))}</div></article>`;
}

function renderStatus(order) {
  const label = /^awaiting delivery$/i.test(order.status || "") ? "En attente de livraison" : order.status || "Statut inconnu";
  const step = order.deliveryStep;
  const hint = step ? ' tabindex="0" title="' + escapeHtml(step) + '" aria-label="' + escapeHtml(label + " · " + step) + '"' : "";
  const className = escapeHtml(order.statusKey || "transit");
  return '<span class="status-pill ' + className + (step ? ' has-delivery-step' : '') + '"' + hint + '>' + escapeHtml(label) + '</span>';
}

function deliveryLabel(order) {
  if (order.etaDate) return order.etaLabel || order.etaDate;
  if (order.etaReadState === "failed") return "Lecture impossible";
  if (order.etaReadState === "missing") return "Non affichée";
  return "À vérifier";
}
$("#orders").addEventListener("error", event => {
  const image = event.target;
  if (!image.matches?.(".product-image")) return;
  image.nextElementSibling.hidden = false;
  image.remove();
}, true);
function escapeHtml(value) { return String(value ?? "").replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#039;"}[c])); }
$("#search").addEventListener("input", () => render()); $("#filter").addEventListener("change", () => render());
$("#etaFilter").addEventListener("change", () => render());
$("#refresh").addEventListener("click", async () => {
  $("#refresh").disabled = true;
  await requestSync("sync-now");
});
$("#openAli").addEventListener("click", () => chrome.tabs.create({url:"https://www.aliexpress.com/"}));
$("#openLogin").addEventListener("click", async event => {
  event.preventDefault();
  const url = event.currentTarget.href;
  const result = await chrome.runtime.sendMessage({ type: "open-aliexpress-login" }).catch(() => null);
  if (!result?.ok) await chrome.tabs.create({ url });
});
$("#toggleNotif").addEventListener("click", async () => { const {notificationsEnabled} = await chrome.storage.local.get("notificationsEnabled"); await chrome.storage.local.set({notificationsEnabled: notificationsEnabled === false}); load(); });
document.querySelectorAll(".view-tab").forEach(tab => tab.addEventListener("click", () => {
  document.querySelectorAll(".view-tab").forEach(item => item.classList.remove("active"));
  tab.classList.add("active");
  render();
  if (tab.dataset.view === "delivered") requestSync("sync-delivered");
}));
$("#orders").addEventListener("click", (event) => { const row = event.target.closest(".order"); const url = row?.dataset.url; if (url) chrome.tabs.create({url}); });
$("#settings").addEventListener("click", () => {
  loadSettings();
  $("#settingsPanel").hidden = false;
});
$("#closeSettings").addEventListener("click", () => { $("#settingsPanel").hidden = true; });
$("#saveSettings").addEventListener("click", async () => { await chrome.storage.local.set({autoSync: $("#autoSync").checked, syncInterval: Number($("#syncInterval").value), notificationsEnabled: $("#notifications").checked, demoMode: $("#demoMode").checked}); $("#settingsPanel").hidden = true; await load(); });
async function requestSync(type) {
  try {
    await chrome.runtime.sendMessage({ type });
    await load();
  } catch {
    $("#refresh").disabled = false;
    $("#syncIssue").textContent = "Le service AliColis ne répond pas.";
  }
}

$("#testNotification").addEventListener("click", async () => {
  const button = $("#testNotification");
  const select = $("#testNotificationCount");
  const count = Number(select.value);
  button.disabled = true;
  select.disabled = true;
  $("#notificationResult").textContent = "Envoi du test…";
  try {
    const result = await chrome.runtime.sendMessage({ type: "test-notification", count });
    const sent = result?.sent || 0;
    if (result?.ok) {
      const sentLabel = sent === 1 ? "1 notification envoyée." : sent + " notifications envoyées.";
      $("#notificationResult").textContent = sentLabel + (result.badgePreview ? " Chiffre de test visible 30 s sur l’icône." : "");
    } else {
      $("#notificationResult").textContent = (sent ? sent + "/" + count + " envoyées. " : "") +
        (result?.error || "Impossible d’envoyer le test.");
    }
  } catch {
    $("#notificationResult").textContent = "Impossible d’envoyer le test.";
  } finally {
    button.disabled = false;
    select.disabled = false;
  }
});
chrome.storage.onChanged.addListener((_, area) => { if (area === "local") load(); });
load().then(() => {
  if (currentData.loginRequired) chrome.runtime.sendMessage({ type: "verify-aliexpress-login" }).catch(() => {});
});
