// Les mois affichés par AliExpress suivent les formats calendaires locaux.
const orderLocales = ["fr", "en", "es", "de", "it", "pt", "nl", "pl", "ru", "tr", "ar", "ja", "ko", "zh", "uk", "he", "th", "id", "vi", "cs", "ro", "sv"];
const etaLabels = /date de livraison estimée|livraison (?:estimée|prévue)|arrivée estimée|(?:estimated|expected) (?:delivery(?: date)?|arrival)|(?:fecha de )?entrega (?:estimada|prevista)|voraussichtliche[rs]? (?:lieferung|liefertermin|lieferdatum)|geschätzte lieferung|consegna (?:stimata|prevista)|(?:data de )?entrega (?:estimada|prevista)|previsão de entrega|verwachte (?:levering|bezorging)|geschatte levering|przewidywana (?:data )?dostaw[ay]|ориентировочн[а-я]+ (?:дата|срок) доставки|ожидаемая дата доставки|预计(?:送达|交付|到达|配送)(?:日期|时间)?|預計(?:送達|交付|到達|配送)(?:日期|時間)?|お届け予定(?:日)?|配送予定日|배송 예정일|예상 배송(?:일)?|موعد التسليم المتوقع|تاريخ التسليم المتوقع|التسليم المتوقع|tahmini teslimat(?: tarihi)?|очікувана дата доставки|תאריך אספקה משוער|วันที่จัดส่งโดยประมาณ|perkiraan pengiriman|ngày giao hàng dự kiến|předpokládané doručení|livrare estimată|beräknad leverans/iu;

function normalizeOrderText(value) {
  return String(value || "").normalize("NFKC").replace(/[٠-٩۰-۹]/g, digit =>
    String(digit.charCodeAt(0) % 16)
  ).replace(/[\u200e\u200f\u061c]/g, "").replace(/\s+/g, " ").trim();
}

function monthKey(value) {
  return value.toLowerCase().normalize("NFD").replace(/\p{M}/gu, "").replace(/\./g, "").trim();
}

let localizedMonths;
function getLocalizedMonths() {
  if (localizedMonths) return localizedMonths;
  const candidates = new Map();
  for (const language of orderLocales) {
    for (const width of ["long", "short"]) {
      for (const withDay of [true, false]) {
        const format = new Intl.DateTimeFormat(language, {
          timeZone: "UTC", calendar: "gregory", month: width, ...(withDay && { day: "numeric" })
        });
        for (let month = 1; month <= 12; month++) {
          const value = format.formatToParts(new Date(Date.UTC(2026, month - 1, 15))).find(part => part.type === "month")?.value;
          const key = monthKey(value || "");
          if (!/^[\p{L} ]{3,}$/u.test(key)) continue;
          candidates.set(key, candidates.has(key) && candidates.get(key) !== month ? null : month);
        }
      }
    }
  }
  localizedMonths = new Map([...candidates].filter(([, month]) => month));
  return localizedMonths;
}

function validOrderDate(year, month, day) {
  if (year >= 2400 && year < 2700) year -= 543;
  if (year < 2000 || year > 2200 || month < 1 || month > 12 || day < 1 || day > 31) return "";
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCDate() === day && date.getUTCMonth() === month - 1 ? date.toISOString().slice(0, 10) : "";
}

function parseLocalizedEta(value, language = "", currentYear = new Date().getFullYear()) {
  const text = normalizeOrderText(value);
  const yearFirst = text.match(/^(\d{4})\s*(?:[-/.]|[年년])\s*(\d{1,2})\s*(?:[-/.]|[月월])\s*(\d{1,2})[日일]?/u);
  if (yearFirst) return validOrderDate(...yearFirst.slice(1).map(Number));
  const asian = text.match(/^(\d{1,2})\s*[月월]\s*(\d{1,2})\s*[日일]?/u);
  if (asian) return validOrderDate(currentYear, +asian[1], +asian[2]);
  const numeric = text.match(/^(\d{1,2})\s*[/.]\s*(\d{1,2})\s*[/.]\s*(\d{4})/);
  if (numeric) {
    const [, first, second, year] = numeric.map(Number);
    const monthFirst = /^en-us\b/i.test(language) && first <= 12;
    return validOrderDate(year, monthFirst ? first : second, monthFirst ? second : first);
  }
  const cleaned = monthKey(text).replace(/(\d)\s+(?:al|au|a|bis|ate|tot|do|to)\s+(\d)/g, "$1–$2")
    .replace(/\b(?:de|del|do|roku|r)\b/g, " ").replace(/\s+/g, " ").trim();
  const monthMap = getLocalizedMonths();
  const findMonth = value => monthMap.get(value) || monthMap.get(value.split(" ")[0]) ||
    (/^ב[\u0590-\u05ff]/u.test(value) ? monthMap.get(value.slice(1).split(" ")[0]) : undefined);
  const match = cleaned.match(/^(\d{1,2})(?:\s*[-–—]\s*(\d{1,2}))?\s+([\p{L}]+(?: [\p{L}]+)?)(?:[,\s]+(\d{4}))?/u);
  if (match) {
    const month = findMonth(match[3]);
    if (month) return validOrderDate(Number(match[4] || currentYear), month, +(match[2] || match[1]));
  }
  const reverse = cleaned.match(/^([\p{L}]+(?: [\p{L}]+)?)\s+(\d{1,2})(?:\s*[-–—]\s*(\d{1,2}))?(?:[,\s]+(\d{4}))?/u);
  const month = reverse && findMonth(reverse[1]);
  return month ? validOrderDate(Number(reverse[4] || currentYear), month, +(reverse[3] || reverse[2])) : "";
}

function localizedEstimate(value, language, isEstimateField = false, currentYear = new Date().getFullYear()) {
  const text = normalizeOrderText(value);
  const label = etaLabels.exec(text);
  if (!label && !isEstimateField) return "";
  const field = (label ? text.slice(label.index + label[0].length) : text)
    .replace(/^[\s:：]+/, "").replace(/^(?:du|between|by|del|entre|vom|até)\s+/i, "");
  const compact = parseLocalizedEta(field, language, currentYear);
  if (!compact) return "";
  const range = field.match(/^(.+?)\s+(?:[-–—]|au|à|al|bis|até|tot|do|to|y|et|and)\s+(.+)/iu);
  if (!range) return compact;
  const year = Number(compact.slice(0, 4));
  const end = parseLocalizedEta(range[2], language, year);
  if (end && end < compact && compact.slice(5, 7) === "12" && end.slice(5, 7) === "01" &&
      !/\d{4}/.test(range[2])) return parseLocalizedEta(range[2], language, year + 1);
  return end || compact;
}

const localizedStatuses = {
  delivered: /^(?:entregado|entregue|zugestellt|consegnato|bezorgd|dostarczono|доставлен[оа]?|teslim edildi|تم التسليم|配達済み|已送达|已送達|배송 완료)$/iu,
  transit: /^(?:en tránsito|em trânsito|in zustellung|in transito|onderweg|w transporcie|в пути|yolda|قيد النقل|輸送中|运输中|運輸中|배송 중|en espera de entrega|aguardando entrega|in attesa di consegna|wartet auf lieferung)$/iu,
  shipped: /^(?:enviado|versandt|spedito|verzonden|wysłano|отправлен[оа]?|gönderildi|تم الشحن|発送済み|已发货|已發貨|발송 완료)$/iu,
  preparing: /^(?:pendiente de envío|aguardando envio|wartet auf versand|in preparazione|wacht op verzending|oczekuje na wysyłkę|ожидает отправки|gönderim bekleniyor|بانتظار الشحن|発送待ち|待发货|待發貨|발송 대기)$/iu
};

const orderViewPositions = { "sync-processing": 2, "sync-processed": 3, "load-delivered": 4 };

function structuralOrderTab(tabs, mode) {
  return tabs.length === 5 ? tabs[orderViewPositions[mode]] : undefined;
}

function countOrderTab(tab) {
  const match = normalizeOrderText(tab?.innerText || tab?.textContent).match(/\((\d+)\)\s*$/);
  return match ? Number(match[1]) : null;
}
