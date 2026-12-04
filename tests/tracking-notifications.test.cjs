const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { join } = require("node:path");
const test = require("node:test");
const vm = require("node:vm");
const { randomUUID } = require("node:crypto");

const load = name => readFileSync(join(__dirname, "..", name), "utf8");
const warehouse = "Colis arrivé au regroupement d'entrepôts";

test("l’étape de la fiche apparaît au survol du statut", () => {
  const document = { documentElement: { lang: "fr-FR" }, querySelectorAll: () => [] };
  const body = {
    innerText: "Date de livraison estimée : 14 déc. 2026",
    ownerDocument: document,
    querySelector: () => null,
    querySelectorAll: selector => selector === ".order-detail-item-track .order-detail-item-track-info"
      ? [{ innerText: warehouse }, { innerText: warehouse }] : []
  };
  const context = vm.createContext({ window: {}, location: { pathname: "/", origin: "https://www.aliexpress.com" } });
  context.window.top = context.window;
  vm.runInContext(load("locale.js") + "\n" + load("content.js"), context);
  const extract = vm.runInContext("extractDetailData", context);
  const detail = extract(body);
  assert.equal(detail.deliveryStep, warehouse);
  assert.equal(detail.etaDate, "2026-12-14");
  const popup = load("popup.js");
  const statusSource = popup.slice(popup.indexOf("function renderStatus"), popup.indexOf("function deliveryLabel"));
  const ui = vm.createContext({ escapeHtml: value => String(value).replaceAll('"', "&quot;") });
  vm.runInContext(statusSource, ui);
  const span = vm.runInContext("renderStatus", ui)({ status: "Awaiting delivery", ...detail });
  assert.ok(span.includes('title="' + warehouse + '"'));
  assert.match(span, /En attente de livraison/);
});

test("alerte au changement confirmé et lots de test hors compteur", async () => {
  const state = { orders: [{ id: "100001", status: "Awaiting delivery", statusKey: "transit" }] };
  const notifications = [];
  const event = { addListener() {} };
  class Canvas {
    getContext() {
      return new Proxy({}, { get: (_, property) =>
        property === "createLinearGradient" ? () => ({ addColorStop() {} }) : () => {} });
    }
    async convertToBlob() { return new Blob(["icon"]); }
  }
  const chrome = {
    runtime: { onInstalled: event, onStartup: event, onMessage: event },
    tabs: { onUpdated: event },
    storage: { local: { get: async () => ({ ...state }), set: async patch => Object.assign(state, patch) }, onChanged: event },
    alarms: { onAlarm: event, get: async () => ({ periodInMinutes: 0.5 }) },
    notifications: {
      getPermissionLevel: async () => "granted",
      async create(id, item) { notifications.push(item ? { ...item, id } : id); }
    }
  };
  const context = vm.createContext({
    chrome, OffscreenCanvas: Canvas, Blob, btoa, crypto: { randomUUID }, console,
    setTimeout: resolve => resolve()
  });
  vm.runInContext(load("background.js").replace(/refreshToolbar\(\);\s*$/, ""), context);
  const save = vm.runInContext("saveDeliveryResult", context);
  const update = async (deliveryStep, deliveryLocale = "fr") => save({
    id: "100001", detail: { deliveryStep, deliveryLocale }
  }, { tracking: true }, { completed: 1, total: 1 });
  await update(warehouse);
  await update("Colis arrivé au regroupement d’entrepôts.");
  assert.equal(notifications.length, 0);
  await update("Colis remis au transporteur");
  assert.equal(notifications.length, 1);
  assert.equal(notifications[0].message, "Colis remis au transporteur");
  assert.equal(state.unreadCount, 1);
  await update("Handed over to carrier", "en-US");
  assert.equal(notifications.length, 1);
  const simulate = vm.runInContext("sendTestNotifications", context);
  for (const count of [1, 15, 20]) {
    const from = notifications.length;
    assert.equal((await simulate(count)).sent, count);
    const batch = notifications.slice(from);
    assert.equal(new Set(batch.map(item => item.id)).size, count);
    assert.match(batch.at(-1).title, new RegExp("Test " + count + "/" + count));
  }
  assert.equal(state.unreadCount, 1);
});
