const { InlineKeyboard } = require("grammy");
const { decodeQr } = require("./qr");

function createBot(bot, config, store) {
  const isAdmin = ctx => Boolean(ctx.from && config.adminIds.has(ctx.from.id));
  bot.use(async (ctx, next) => {
    if (!isAdmin(ctx)) { if (ctx.chat) await ctx.reply("Доступ закрыт. Бот доступен только владельцу."); return; }
    await next();
  });
  const menu = () => new InlineKeyboard().text("📷 Проверить QR", "help_qr").text("📱 Аккаунты", "accounts").row().text("📋 Последние события", "events");
  bot.command("start", ctx => ctx.reply("HANTEREYES запущен. Отправь фото QR WhatsApp — проверка начнётся автоматически. Проверка QR сама по себе не привязывает устройство.", { reply_markup: menu() }));
  bot.command("help", ctx => ctx.reply("Отправь QR как фото или изображение-документ. Бот проверит его формат. Содержимое QR не сохраняется. Реальная привязка требует подтверждения владельца в поддерживаемом WhatsApp flow."));
  bot.callbackQuery("help_qr", async ctx => { await ctx.answerCallbackQuery(); await ctx.reply("Просто отправь фото QR-кода сюда."); });
  bot.callbackQuery("accounts", async ctx => {
    await ctx.answerCallbackQuery();
    const accounts = store.listAccounts();
    await ctx.reply(accounts.length ? accounts.map((a,i) => (i+1)+". "+a.label+" — "+a.status).join("\n") : "Подключённых аккаунтов пока нет. Не показываю фиктивные подключения: интеграция привязки ещё не настроена.");
  });
  bot.callbackQuery("events", async ctx => {
    await ctx.answerCallbackQuery();
    const events = store.state.events.slice(0,10);
    await ctx.reply(events.length ? events.map(e => e.at+" — "+e.type+": "+e.result).join("\n") : "Событий пока нет.");
  });
  async function handleImage(ctx, fileId) {
    const status = await ctx.reply("🔎 Проверяю QR-код…");
    try {
      const file = await ctx.api.getFile(fileId);
      if (!file.file_path) throw new Error("Missing Telegram file path");
      const response = await fetch("https://api.telegram.org/file/bot"+config.token+"/"+file.file_path);
      if (!response.ok) throw new Error("Telegram file download failed");
      const bytes = Buffer.from(await response.arrayBuffer());
      if (bytes.length > 8 * 1024 * 1024) throw new Error("Image exceeds 8 MB");
      const result = await decodeQr(bytes);
      await store.addEvent({ type:"qr_check", result: !result.found ? "not_found" : result.validForWhatsApp ? "whatsapp_like" : "other_qr" });
      const message = !result.found
        ? "❌ QR не найден. Отправь более чёткое фото."
        : result.validForWhatsApp
          ? "✅ QR распознан: формат похож на WhatsApp Link Device.\n\n⚠️ Это только проверка изображения — устройство не привязано. QR является временным секретом входа, не пересылай его посторонним."
          : "⚠️ QR распознан, но формат не похож на QR привязки WhatsApp. Ничего не подключено.";
      await ctx.api.editMessageText(ctx.chat.id, status.message_id, message);
    } catch (error) {
      console.error("QR processing failed:", error.message);
      await store.addEvent({ type:"qr_check", result:"error" });
      await ctx.api.editMessageText(ctx.chat.id, status.message_id, "Не удалось обработать изображение. Проверь формат и попробуй снова.");
    }
  }
  bot.on("message:photo", ctx => handleImage(ctx, ctx.message.photo.at(-1).file_id));
  bot.on("message:document", ctx => {
    const doc = ctx.message.document;
    if (doc.mime_type && doc.mime_type.startsWith("image/")) return handleImage(ctx, doc.file_id);
  });
  return bot;
}
module.exports = { createBot };
