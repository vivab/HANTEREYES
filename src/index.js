require("dotenv").config();
const { Bot } = require("grammy");
const { loadConfig } = require("./config");
const { Store } = require("./store");
const { createBot } = require("./bot");
const { WhatsAppManager } = require("./whatsapp");

async function main() {
  const config = loadConfig();
  const store = new Store(config.dataDir);
  await store.init();
  const bot = new Bot(config.token);
  const whatsapp = new WhatsAppManager(bot.api, store, config.dataDir);
  createBot(bot, config, store, whatsapp);
  bot.catch(error => console.error("Telegram bot error:", error.message));

  const polling = bot.start({
    onStart: info => console.log("HANTEREYES started as @" + info.username)
  });
  await whatsapp.init();
  await polling;
}

main().catch(error => {
  console.error("Startup failed:", error.message);
  process.exitCode = 1;
});
