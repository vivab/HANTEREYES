const path = require("node:path");

function loadConfig() {
  const token = process.env.BOT_TOKEN;
  if (!token) throw new Error("BOT_TOKEN is required.");
  const adminIds = (process.env.ADMIN_IDS || "").split(",").map(v => Number(v.trim())).filter(v => Number.isSafeInteger(v) && v > 0);
  if (!adminIds.length) throw new Error("Set at least one numeric Telegram user ID in ADMIN_IDS.");
  return { token, adminIds: new Set(adminIds), dataDir: path.resolve(process.env.DATA_DIR || "./data") };
}
module.exports = { loadConfig };
