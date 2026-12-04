const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { join } = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const source = readFileSync(join(__dirname, "..", "background.js"), "utf8");

test("sablier au premier cycle, coche et croix stables ensuite", async () => {
  const state = {};
  const session = {};
  let now = 100_000;
  const scheduled = new Map();
  class Clock extends Date {
    static now() { return now; }
  }
  const rendered = [];
  const badges = [];
  const event = { addListener() {} };
  class Canvas {
    getContext() {
      return new Proxy({}, { get: (_, method) => {
        if (method === "createLinearGradient") return () => ({ addColorStop() {} });
        if (method === "getImageData") return () => ({});
        return () => {};
      } });
    }
  }
  const chrome = {
    runtime: { onInstalled: event, onStartup: event, onMessage: event },
    tabs: { onUpdated: event },
    storage: {
      local: { get: async () => ({ ...state }) },
      session: { get: async () => ({ ...session }), set: async patch => Object.assign(session, patch) },
      onChanged: event
    },
    alarms: {
      onAlarm: event, get: async () => ({ periodInMinutes: 0.5 }),
      create: async (name, options) => scheduled.set(name, options)
    },
    action: {
      setIcon: async () => {},
      setBadgeBackgroundColor: async () => {},
      setBadgeTextColor: async () => {},
      setBadgeText: async ({ text }) => badges.push(text),
      setTitle: async ({ title }) => rendered.push(title)
    }
  };
  const context = vm.createContext({ chrome, OffscreenCanvas: Canvas, console, Date: Clock });
  vm.runInContext(source, context);
  const refresh = vm.runInContext("refreshToolbar", context);
  const stateForIcon = vm.runInContext("toolbarState", context);
  await refresh();
  assert.match(rendered.at(-1), /En attente/);
  state.toolbarOutcome = "pending";
  state.syncState = "running";
  await refresh();
  assert.match(rendered.at(-1), /Première synchronisation en cours/);
  state.syncState = "dates";
  state.lastSync = "2026-12-04T22:00:00Z";
  await refresh();
  assert.equal(rendered.length, 2);
  state.toolbarOutcome = "ok";
  state.syncState = "ok";
  await refresh();
  assert.match(rendered.at(-1), /Rien à signaler/);
  state.syncState = "running";
  await refresh();
  assert.equal(rendered.length, 3);
  state.toolbarOutcome = "error";
  state.syncState = "error";
  state.unreadCount = 3;
  await refresh();
  assert.match(rendered.at(-1), /Échec.*3 nouveautés/);
  assert.equal(badges.at(-1), "3");
  state.syncState = "running";
  await refresh();
  assert.equal(rendered.length, 4);
  assert.equal(stateForIcon({ ...state, loginRequired: true }), "login");
  assert.equal(stateForIcon({ lastSync: state.lastSync, syncState: "running" }), "clear");

  const preview = vm.runInContext("showTestBadge", context);
  await preview(20);
  assert.equal(badges.at(-1), "20");
  assert.match(rendered.at(-1), /Test du badge/);
  assert.equal(state.unreadCount, 3);
  assert.equal(scheduled.get("clear-test-badge").when, 130_000);
  now += 30_001;
  await refresh();
  assert.equal(badges.at(-1), "3");
});
