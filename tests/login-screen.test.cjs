const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { join } = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const load = name => readFileSync(join(__dirname, "..", name), "utf8");

test("sans connexion le bouton est seul et les anciennes commandes quittent la vue", () => {
  const html = load("popup.html");
  const start = html.indexOf('<main id="loginScreen"');
  const screen = html.slice(start, html.indexOf("</main>", start));
  assert.match(screen, /href="https:\/\/login\.aliexpress\.com\/\?return_url=/);
  assert.doesNotMatch(screen, /lock-symbol/);
  assert.match(screen, /Se connecter à AliExpress/);
  assert.doesNotMatch(screen, /id="orders"|Paramètres|Notifications/);
  assert.match(html, /<div id="dashboard" hidden>/);

  const elements = {
    "#loginScreen": { hidden: true },
    "#dashboard": { hidden: false },
    "#settingsPanel": { hidden: false },
    "#orders": { children: ["ancienne commande"], replaceChildren() { this.children = []; } }
  };
  const stateClasses = new Set();
  const context = vm.createContext({
    $: selector => elements[selector],
    document: {
      body: { classList: { toggle: (name, enabled) => enabled ? stateClasses.add(name) : stateClasses.delete(name) } }
    }
  });
  const script = load("popup.js");
  const handler = script.slice(script.indexOf("function renderSession"), script.indexOf("function renderActivity"));
  vm.runInContext('let orderMarkup = "ancienne commande";\n' + handler, context);
  const render = vm.runInContext("renderSession", context);
  assert.equal(render(true), false);
  assert.equal(elements["#loginScreen"].hidden, false);
  assert.equal(elements["#dashboard"].hidden, true);
  assert.equal(elements["#settingsPanel"].hidden, true);
  assert.deepEqual(elements["#orders"].children, []);
  assert.ok(stateClasses.has("session-locked"));
  assert.equal(render(false), true);
  assert.equal(elements["#loginScreen"].hidden, true);
  assert.equal(elements["#dashboard"].hidden, false);
  assert.ok(!stateClasses.has("session-locked"));
});

test("relecture immédiate après connexion, même avec la synchronisation automatique désactivée", async () => {
  const state = { loginRequired: true, autoSync: false, orders: [] };
  const session = {};
  const event = () => ({ addListener(handler) { this.fire = handler; } });
  const storage = values => ({
    get: async () => ({ ...values }),
    set: async patch => { Object.assign(values, patch); },
    remove: async key => { delete values[key]; }
  });
  const calls = [];
  let upstream = { orders: [] };
  const chrome = {
    runtime: {
      getURL: name => "ext://" + name, getContexts: async () => [], onMessage: event(),
      onInstalled: event(), onStartup: event(),
      async sendMessage(request) { calls.push(request.type); return upstream; }
    },
    storage: { local: storage(state), session: storage(session), onChanged: event() },
    alarms: { onAlarm: event(), clear: async () => {} },
    tabs: { onUpdated: event(), async create() { throw new Error("Un onglet a été ouvert sans clic"); } },
    offscreen: { createDocument: async () => {}, closeDocument: async () => {} },
    action: {}
  };
  const context = vm.createContext({ chrome, console });
  vm.runInContext(load("background.js").replace(/refreshToolbar\(\);\s*$/, ""), context);
  const dispatch = (type, sender = { url: "ext://popup.html" }) =>
    new Promise(resolve => chrome.runtime.onMessage.fire({ type }, sender, resolve));
  assert.equal((await dispatch("verify-aliexpress-login")).ok, true);
  assert.equal(state.loginRequired, false);
  assert.ok(calls.includes("sync-processed"));

  state.loginRequired = true;
  upstream = { requiresLogin: true };
  await dispatch("aliexpress-session-confirmed", {
    url: "https://www.aliexpress.com/p/order/index.html", tab: { id: 8 }, frameId: 0
  });
  assert.equal(state.loginRequired, false);
  assert.match(state.syncError, /Session confirmée/);
});
