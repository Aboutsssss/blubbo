import { getSettings } from "./store.js";

let seq = 0;
const events = [];
const MAX_EVENTS = 100;

export function pushNotification({ title, body, kind = "info", conversationId = null }) {
  const settings = getSettings();
  if (settings.notificationsEnabled === false) return null;
  const item = {
    id: ++seq,
    title: String(title || "Blubbo").slice(0, 120),
    body: String(body || "").slice(0, 300),
    kind,
    conversationId,
    at: new Date().toISOString()
  };
  events.push(item);
  if (events.length > MAX_EVENTS) events.splice(0, events.length - MAX_EVENTS);
  return item;
}

export function pollNotifications(since = 0) {
  const n = Number(since) || 0;
  return { latestId: seq, items: events.filter((e) => e.id > n) };
}

export function registerNotificationRoutes(app) {
  app.get("/api/notifications/poll", (req, res) => {
    res.json(pollNotifications(req.query.since));
  });
}
