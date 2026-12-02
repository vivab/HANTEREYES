const crypto = require("node:crypto");
const { InlineKeyboard } = require("grammy");
const { inspectQr } = require("./qr-inspector");

function createBot(bot, config, store, whatsapp) {
  const isAdmin = ctx => Boolean(ctx.from && config.adminIds.has(ctx.from.id));
  const pendingPhoneChats = new Set();
  const pendingQr = new Map();

  bot.use(async (ctx, next) => {
    if (!isAdmin(ctx)) {
      if (ctx.chat) await ctx.reply("Доступ закрыт. Бот доступен только владельцу.");
      return;
    }
    if (ctx.chat && ctx.chat.type !== "private") {
      await ctx.reply("Для безопасности WhatsApp QR и SMS-коды можно обрабатывать только в личном чате с ботом.");
      return;
    }
    await next();
  });

  const menu = () => new InlineKeyboard()
    .text("📱 Сделать бот главным", "add_primary")
    .row()
    .text("📷 Сканировать QR", "scan_qr")
    .row()
    .text("📱 Аккаунты", "accounts")
    .text("📋 События", "events");

  bot.command("start", ctx => ctx.reply(
    "HANTEREYES готов. Сначала зарегистрируй свой номер как главный WhatsApp-клиент. После подключения отправляй сюда QR WhatsApp Web — бот сможет его подтвердить.",
    { reply_markup: menu() }
  ));
  bot.command("help", ctx => ctx.reply(
    "1) «Сделать бот главным» — бот запросит код и зарегистрирует номер как основной мобильный клиент. WhatsApp на прежнем телефоне может выйти из аккаунта, а старая история чатов автоматически не перенесётся.\n" +
    "2) После подключения нажми «Сканировать QR» и отправь фото QR со страницы WhatsApp Web.\n" +
    "3) Бот проверит QR и покажет отдельное подтверждение перед привязкой.\n\n" +
    "QR и SMS-коды — секреты. Не пересылай их другим людям. Используй только свои аккаунты и устройства."
  ));

  bot.callbackQuery("add_primary", async ctx => {
    await ctx.answerCallbackQuery();
    const keyboard = new InlineKeyboard()
      .text("Да, продолжить", "confirm_primary_start")
      .text("Отмена", "cancel_primary_start");
    await ctx.reply(
      "⚠️ Важно: регистрация номера через SMS переносит его на HANTEREYES как на главный мобильный клиент, а WhatsApp на текущем телефоне может выйти из аккаунта. Старые чаты и история с телефона автоматически не перенесутся: HANTEREYES начнёт собирать историю только после регистрации. Продолжай только со своим номером, если согласен.",
      { reply_markup: keyboard }
    );
  });
  bot.callbackQuery("cancel_primary_start", async ctx => {
    await ctx.answerCallbackQuery("Отменено");
    await ctx.reply("Перенос не начинался.", { reply_markup: menu() });
  });
  bot.callbackQuery("confirm_primary_start", async ctx => {
    await ctx.answerCallbackQuery();
    pendingPhoneChats.add(ctx.chat.id);
    await ctx.reply("Отправь свой номер с кодом страны, только цифры. Например: 15551234567. После запроса WhatsApp пришлёт SMS-код.");
  });

  bot.callbackQuery("scan_qr", async ctx => {
    await ctx.answerCallbackQuery();
    if (!whatsapp.getPrimaryAccount()) {
      await ctx.reply("Сначала сделай HANTEREYES главным устройством через «Сделать бот главным».");
      return;
    }
    await ctx.reply("Отправь сюда фото QR-кода WhatsApp Web (страница «Привязать устройство»). Не отправляй QR от незнакомого человека.");
  });

  bot.on("message:text", async (ctx, next) => {
    const chatId = ctx.chat.id;
    const raw = ctx.message.text.trim();

    if (whatsapp.hasPendingRegistration(chatId)) {
      const code = raw.replace(/\D/g, "");
      if (!/^\d{6}$/.test(code)) {
        await ctx.reply("Отправь код WhatsApp из 6 цифр.");
        return;
      }
      await ctx.deleteMessage().catch(() => {});
      await ctx.reply("⏳ Проверяю код WhatsApp и запускаю главный клиент…");
      try {
        const account = await whatsapp.confirmPrimaryCode(chatId, code);
        await store.addEvent({ type: "whatsapp_primary", result: "registration_confirmed", accountId: account.id });
        await ctx.reply("✅ Код принят. Запускаю HANTEREYES как главный WhatsApp-клиент…");
      } catch (error) {
        console.error("Primary WhatsApp registration failed:", error.message);
        await ctx.reply("❌ Не удалось завершить регистрацию: " + error.message);
      }
      return;
    }

    if (pendingPhoneChats.has(chatId)) {
      const phone = raw.replace(/[\s()+-]/g, "");
      if (!/^\d{8,15}$/.test(phone)) {
        await ctx.reply("Номер не распознан. Отправь 8–15 цифр вместе с кодом страны.");
        return;
      }
      pendingPhoneChats.delete(chatId);
      await ctx.reply("⏳ Запрашиваю SMS-код для главной регистрации…");
      try {
        const account = await whatsapp.requestPrimaryCode(chatId, phone);
        await store.addEvent({ type: "whatsapp_primary", result: "sms_code_requested", accountId: account.id });
        await ctx.reply("📩 Запрос кода отправлен для +" + account.phone + ". Введи полученный код из 6 цифр следующим сообщением. Обычно он приходит по SMS; если WhatsApp выберет альтернативный способ, проверь уведомление в старом аккаунте. Не отправляй код никому.");
      } catch (error) {
        console.error("Primary WhatsApp code request failed:", error.message);
        await ctx.reply("❌ Не удалось запросить SMS-код: " + error.message);
      }
      return;
    }
    return next();
  });

  bot.callbackQuery("accounts", async ctx => {
    await ctx.answerCallbackQuery();
    const accounts = store.listAccounts();
    if (!accounts.length) {
      await ctx.reply("Главных аккаунтов пока нет.", { reply_markup: menu() });
      return;
    }
    const keyboard = new InlineKeyboard();
    const lines = accounts.map((account, index) => {
      keyboard.text("🗑 Удалить " + account.label, "remove:" + account.id).row();
      return (index + 1) + ". " + account.label + " — " + account.status +
        (account.phone ? " (+" + account.phone + ")" : "");
    });
    await ctx.reply(lines.join("\n") + "\n\nУдаление отключит локальную сессию HANTEREYES.", { reply_markup: keyboard });
  });

  bot.callbackQuery(/^remove:([a-f0-9]{8})$/, async ctx => {
    await ctx.answerCallbackQuery();
    const id = ctx.match[1];
    const account = store.listAccounts().find(item => item.id === id);
    if (!account) return ctx.reply("Аккаунт уже отсутствует.");
    const keyboard = new InlineKeyboard()
      .text("Да, удалить", "confirm_remove:" + id)
      .text("Отмена", "accounts");
    await ctx.reply("Отключить " + account.label + " и удалить локальные данные сессии?", { reply_markup: keyboard });
  });
  bot.callbackQuery(/^confirm_remove:([a-f0-9]{8})$/, async ctx => {
    await ctx.answerCallbackQuery();
    const id = ctx.match[1];
    try {
      await whatsapp.removeAccount(id);
      await store.addEvent({ type: "whatsapp_unlink", result: "local_session_removed", accountId: id });
      await ctx.reply("🗑 Локальная сессия отключена и удалена. Проверь статус аккаунта в WhatsApp на телефоне.");
    } catch (error) {
      console.error("WhatsApp account removal failed:", error.message);
      await ctx.reply("Не удалось полностью удалить сессию. Проверь логи хостинга.");
    }
  });

  bot.callbackQuery("events", async ctx => {
    await ctx.answerCallbackQuery();
    const events = store.state.events.slice(0, 10);
    await ctx.reply(events.length
      ? events.map(event => event.at + " — " + event.type + ": " + event.result).join("\n")
      : "Событий пока нет.");
  });

  bot.callbackQuery(/^approve_qr:([a-f0-9]{12})$/, async ctx => {
    await ctx.answerCallbackQuery();
    const token = ctx.match[1];
    const item = pendingQr.get(token);
    if (!item || item.chatId !== ctx.chat.id || Date.now() - item.createdAt > 120000) {
      pendingQr.delete(token);
      await ctx.reply("QR уже истёк или был обработан. Отправь актуальный QR ещё раз.");
      return;
    }
    clearTimeout(item.expiryTimer);
    pendingQr.delete(token);
    await ctx.reply("⏳ Подтверждаю QR и передаю устройству сохранённую историю сообщений…");
    try {
      const result = await whatsapp.approvePrimaryQr(item.payload);
      await store.addEvent({ type: "whatsapp_qr_approval", result: result.result.status, accountId: result.account.id });
      await ctx.reply(
        "✅ Запрос обработки QR завершён.\n" +
        (result.output.length ? result.output.join("\n").slice(0, 3500) : "WhatsApp принял запрос.") +
        "\n\nПроверь раздел «Связанные устройства» в WhatsApp."
      );
    } catch (error) {
      console.error("Primary QR approval failed:", error.code || "", error.message);
      const afterApproval = error.afterApproval
        ? "\n⚠️ Само подтверждение уже могло пройти, но передача истории прервалась. Не отправляй тот же QR повторно; сначала проверь связанные устройства."
        : "";
      await ctx.reply("❌ Не удалось подтвердить QR: " + (error.code || error.message) + afterApproval);
    }
  });
  bot.callbackQuery(/^cancel_qr:([a-f0-9]{12})$/, async ctx => {
    await ctx.answerCallbackQuery("Отменено");
    const item = pendingQr.get(ctx.match[1]);
    if (item) clearTimeout(item.expiryTimer);
    pendingQr.delete(ctx.match[1]);
    await ctx.reply("QR не подтверждался.");
  });

  async function handleImage(ctx, fileId) {
    const status = await ctx.reply("🔎 Сканирую QR…");
    try {
      const file = await ctx.api.getFile(fileId);
      if (!file.file_path) throw new Error("Missing Telegram file path");
      const response = await fetch("https://api.telegram.org/file/bot" + config.token + "/" + file.file_path);
      if (!response.ok) throw new Error("Telegram file download failed");
      const bytes = Buffer.from(await response.arrayBuffer());
      const result = await inspectQr(bytes, { includePayload: true });

      if (!result.found || !result.whatsappLinkQr || !result.payload) {
        await ctx.api.editMessageText(ctx.chat.id, status.message_id,
          result.found
            ? "❌ QR распознан, но это не QR привязки WhatsApp Web. Код не сохранён."
            : "❌ QR не найден. Отправь чёткое фото целиком.");
        return;
      }

      const preview = await whatsapp.previewPrimaryQr(result.payload);
      for (const [key, value] of pendingQr) {
        if (Date.now() - value.createdAt > 120000) pendingQr.delete(key);
      }
      const token = crypto.randomBytes(6).toString("hex");
      const expiryTimer = setTimeout(() => pendingQr.delete(token), 120000);
      if (typeof expiryTimer.unref === "function") expiryTimer.unref();
      pendingQr.set(token, { chatId: ctx.chat.id, payload: result.payload, createdAt: Date.now(), expiryTimer });
      const history = preview.history || {};
      const historyLine = [
        Number.isFinite(history.chats) ? history.chats + " чатов" : null,
        Number.isFinite(history.records) ? history.records + " сообщений" : null,
        Number.isFinite(history.losses) && history.losses > 0 ? "потери: " + history.losses : null
      ].filter(Boolean).join(", ") || "объём истории уточняется";
      const keyboard = new InlineKeyboard()
        .text("✅ Подтвердить привязку", "approve_qr:" + token)
        .text("Отмена", "cancel_qr:" + token);
      await ctx.api.editMessageText(ctx.chat.id, status.message_id,
        "✅ QR WhatsApp Web распознан.\n" +
        "Главный аккаунт: +" + preview.account.phone + "\n" +
        "Будет передано сохранённое содержимое: " + historyLine + ". Это история, которую HANTEREYES успел сохранить, а не полный архив телефона.\n\n" +
        "Подтверждай только если это твоё устройство и ты сам открыл запрос привязки.",
        { reply_markup: keyboard }
      );
    } catch (error) {
      console.error("QR processing failed:", error.code || "", error.message);
      await ctx.api.editMessageText(ctx.chat.id, status.message_id,
        "❌ Не удалось обработать QR: " + (error.code || error.message));
    } finally {
      await ctx.deleteMessage().catch(() => {});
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
