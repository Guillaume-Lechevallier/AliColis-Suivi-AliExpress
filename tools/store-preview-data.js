// Cette simulation sert seulement au visuel de la fiche. Elle ne fait pas partie du ZIP.
const demoOrders = [
  { title: "Sac en toile", status: "En attente de livraison", date: "2026-12-11", step: "Arrivé au centre de tri", color: "orange" },
  { title: "Câble USB-C tressé", status: "En transit", date: "2026-12-11", step: "Colis pris en charge", color: "blue" },
  { title: "Lampe de bureau", status: "Expédié", date: "2026-12-15", step: "Départ du centre logistique", color: "violet" },
  { title: "Trousse de voyage", status: "En transit", date: "2026-12-18", step: "Colis pris en charge", color: "orange" }
];
const previewOrders = demoOrders.map((demo, index) => ({
  id: String(100000 + index),
  title: demo.title,
  titleVerified: true,
  status: demo.status,
  statusKey: "transit",
  etaDate: demo.date,
  etaLabel: new Intl.DateTimeFormat("fr-FR", { dateStyle: "medium", timeZone: "UTC" }).format(new Date(demo.date + "T12:00:00Z")),
  deliveryStep: demo.step,
  color: demo.color
}));
Object.defineProperty(window, "chrome", { value: {
  storage: {
    local: { get: async () => ({ orders: previewOrders, lastSync: "2026-12-05T12:00:00Z", unreadCount: 2 }) },
    onChanged: { addListener() {} }
  },
  runtime: { sendMessage: async () => ({ ok: true }) }
} });
window.addEventListener("load", () => {
  document.documentElement.style.overflow = "hidden";
  const firstGroup = document.querySelector(".date-group");
  if (firstGroup) firstGroup.open = true;
});
