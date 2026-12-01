require("dotenv").config();
const { Bot } = require("grammy");
const { loadConfig } = require("./config");
const { Store } = require("./store");
const { createBot } = require("./bot");

async function main() {
  const config = loadConfig();
  const store = new Store(config.dataDir);
  await store.init();
  const bot = createBot(new Bot(config.token), config, store);
  bot.catch(error => console.error("Telegram bot error:", error.message));
  await bot.start({ onStart: info => console.log("HANTEREYES started as @" + info.username) });
}
main().catch(error => { console.error("Startup failed:", error.message); process.exitCode = 1; });
