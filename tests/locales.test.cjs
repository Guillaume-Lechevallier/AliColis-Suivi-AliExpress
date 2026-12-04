const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { join } = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const load = name => readFileSync(join(__dirname, "..", name), "utf8");
const localeSource = load("locale.js");
const contentSource = load("content.js");
const samples = [
  ["fr", "Date de livraison estimée : 14 déc. 2026"],
  ["en-US", "Estimated delivery: 12/14/2026"],
  ["es", "Fecha de entrega estimada: 14 de diciembre de 2026"],
  ["de", "Voraussichtliche Lieferung: 14. Dezember 2026"],
  ["it", "Consegna stimata: 14 dicembre 2026"],
  ["pt", "Previsão de entrega: 14 de dezembro de 2026"],
  ["nl", "Verwachte levering: 14 december 2026"],
  ["pl", "Przewidywana data dostawy: 14 grudnia 2026"],
  ["ru", "Ожидаемая дата доставки: 14 декабря 2026"],
  ["tr", "Tahmini teslimat tarihi: 14 Aralık 2026"],
  ["ar", "تاريخ التسليم المتوقع: ١٤ ديسمبر ٢٠٢٦"],
  ["ja", "お届け予定日：２０２６年１２月１４日"],
  ["ko", "배송 예정일: 2026년 12월 14일"],
  ["zh", "预计送达：2026年12月14日"],
  ["uk", "Очікувана дата доставки: 14 грудня 2026"],
  ["he", "תאריך אספקה משוער: 14 בדצמבר 2026"],
  ["th", "วันที่จัดส่งโดยประมาณ: 14 ธันวาคม 2569"],
  ["id", "Perkiraan pengiriman: 14 Desember 2026"],
  ["vi", "Ngày giao hàng dự kiến: 14/12/2026"],
  ["cs", "Předpokládané doručení: 14. prosince 2026"],
  ["ro", "Livrare estimată: 14 decembrie 2026"],
  ["sv", "Beräknad leverans: 14 december 2026"]
];

const locales = vm.createContext({});
vm.runInContext(localeSource, locales);
const eta = vm.runInContext("localizedEstimate", locales);

for (const [language, text] of samples) {
  test("date de livraison " + language, () => {
    assert.equal(eta(text, language, false, 2026), "2026-12-14");
  });
}

test("plages, formats numériques locaux et dates invalides", () => {
  assert.equal(eta("Estimated delivery: Dec 30, 2026 – Jan 3, 2027", "en"), "2027-01-03");
  assert.equal(eta("Estimated delivery: Dec 30 – Jan 3", "en", false, 2026), "2027-01-03");
  assert.equal(eta("Entrega estimada: del 14 al 17 de diciembre de 2026", "es"), "2026-12-17");
  assert.equal(eta("Estimated delivery: 03/04/2026", "en-US"), "2026-03-04");
  assert.equal(eta("Livraison prévue : 03/04/2026", "fr"), "2026-04-03");
  assert.equal(eta("Livraison estimée : 31/02/2026", "fr"), "");
  assert.equal(eta("Commande passée le 14 décembre 2026", "fr"), "");
  assert.equal(eta("14. Dezember 2026", "de", true), "2026-12-14");
});

test("onglets Comet dans une langue inconnue, compteurs et statuts", async () => {
  let active = 0;
  const tabs = ["すべて", "支払い待ち（０）", "処理中（１）", "発送済み（２５）", "完了"].map((text, index) => ({
    innerText: text,
    classList: { contains: () => active === index },
    click() { active = index; }
  }));
  const nav = { querySelectorAll: () => tabs, querySelector: () => tabs[active] };
  const document = { querySelector: () => nav, querySelectorAll: () => tabs, documentElement: { lang: "ja" } };
  const context = vm.createContext({ document, location: { pathname: "/" }, window: {}, setTimeout: resolve => resolve() });
  context.window.top = context.window;
  vm.runInContext(localeSource + "\n" + contentSource, context);
  assert.equal(await vm.runInContext("selectOrderView('sync-processed')", context), true);
  assert.equal(active, 3);
  assert.equal(await vm.runInContext("selectOrderView('sync-processing')", context), true);
  assert.equal(active, 2);
  assert.equal(vm.runInContext("expectedActiveOrders('')", context), 26);
  assert.equal(vm.runInContext("classifyStatus('Zugestellt')", context), "delivered");
  assert.equal(vm.runInContext("classifyStatus('発送済み')", context), "shipped");
  assert.equal(vm.runInContext("structuralOrderTab([1, 2, 3, 4], 'sync-processed')", context), undefined);
});
