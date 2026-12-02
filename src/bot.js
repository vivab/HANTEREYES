const { InlineKeyboard, InputFile } = require("grammy");
const { inspectQr } = require("./qr-inspector");

function createBot(bot, config, store, whatsapp) {
  const isAdmin = ctx => Boolean(ctx.from && config.adminIds.has(ctx.from.id));
  bot.use(async (ctx, next) => {
    if (!isAdmin(ctx)) {
      if (ctx.chat) await ctx.reply("Доступ закрыт. Бот доступен только владельцу.");
      return;
    }
    await next();
  });

  const menu = () => new InlineKeyboard()
    .text("➕ По номеру", "add_account")
    .text("📷 По QR", "add_qr_account")
    .row()
    .text("📱 Аккаунты", "accounts")
    .row()
    .text("📷 Проверить QR-фото", "help_qr")
    .text("📋 События", "events");

  bot.command("start", ctx => ctx.reply(
    "HANTEREYES готов. Здесь можно привязать свои WhatsApp-аккаунты по номеру телефона и временному коду, а затем управлять сохранёнными сессиями.",
    { reply_markup: menu() }
  ));
  bot.command("help", ctx => ctx.reply(
    "Чтобы подключить HANTEREYES, выбери «По номеру» и введи временный код на основном телефоне либо выбери «По QR» и отсканируй QR, который бот пришлёт, через WhatsApp → Связанные устройства → Привязать устройство. QR-фото, которое ты отправляешь боту, проверяется отдельно и само по себе не авторизует аккаунт. Подключай только свои аккаунты."
  ));

  const pendingPhoneChats = new Set();

  bot.callbackQuery("add_qr_account", async ctx => {
    await ctx.answerCallbackQuery();
    await ctx.reply(
      "⏳ Создаю отдельную WhatsApp Web-сессию. Сейчас пришлю QR.\n\n" +
      "Открой WhatsApp на основном телефоне нужного аккаунта → Связанные устройства → Привязать устройство и отсканируй QR из следующего сообщения.\n" +
      "QR действует недолго; не пересылай его другим людям."
    );
    try {
      const id = await whatsapp.addQrAccount(ctx.chat.id);
      await store.addEvent({ type: "whatsapp_link", result: "qr_session_created", accountId: id });
    } catch (error) {
      console.error("WhatsApp QR linking start failed:", error.message);
      await ctx.reply("Не удалось создать QR-сессию: " + error.message);
    }
  });

  bot.callbackQuery("add_account", async ctx => {
    await ctx.answerCallbackQuery();
    pendingPhoneChats.add(ctx.chat.id);
    await ctx.reply(
      "📱 Отправь номер WhatsApp, который хочешь подключить, вместе с кодом страны.\n" +
      "Только цифры, например: 15551234567.\n\n" +
      "Бот запросит временный код привязки; ты введёшь его в WhatsApp на основном телефоне. Подключай только свой аккаунт."
    );
  });

  bot.on("message:text", async (ctx, next) => {
    if (!pendingPhoneChats.has(ctx.chat.id)) return next();
    const raw = ctx.message.text.trim();
    const phone = raw.replace(/[\s()+-]/g, "");
    if (!/^\d{8,15}$/.test(phone)) {
      await ctx.reply("Номер не распознан. Отправь 8–15 цифр вместе с кодом страны, без букв.");
      return;
    }
    pendingPhoneChats.delete(ctx.chat.id);
    await ctx.reply("⏳ Запрашиваю код привязки WhatsApp…");
    try {
      const id = await whatsapp.addAccount(ctx.chat.id, phone);
      await store.addEvent({ type: "whatsapp_link", result: "pairing_code_requested", accountId: id });
    } catch (error) {
      console.error("WhatsApp pairing start failed:", error.message);
      await ctx.reply("Не удалось запросить код: " + error.message);
    }
  });

  bot.callbackQuery("accounts", async ctx => {
    await ctx.answerCallbackQuery();
    const accounts = store.listAccounts();
    if (!accounts.length) {
      await ctx.reply("Пока нет привязанных аккаунтов. Нажми «Привязать WhatsApp».", { reply_markup: menu() });
      return;
    }
    const keyboard = new InlineKeyboard();
    const lines = accounts.map((account, index) => {
      keyboard.text("🗑 Удалить " + account.label, "remove:" + account.id).row();
      return (index + 1) + ". " + account.label + " — " + account.status + (account.phone ? " (" + account.phone + ")" : "");
    });
    await ctx.reply(lines.join("\n") + "\n\nУдаление попросит подтверждение.", { reply_markup: keyboard });
  });

  bot.callbackQuery(/^remove:([a-f0-9]{8})$/, async ctx => {
    await ctx.answerCallbackQuery();
    const id = ctx.match[1];
    const account = store.listAccounts().find(item => item.id === id);
    if (!account) return ctx.reply("Аккаунт уже отсутствует.");
    const keyboard = new InlineKeyboard()
      .text("Да, удалить", "confirm_remove:" + id)
      .text("Отмена", "accounts");
    await ctx.reply("Удалить " + account.label + "? Бот попробует выполнить выход из WhatsApp и удалить локальную сессию.", { reply_markup: keyboard });
  });

  bot.callbackQuery(/^confirm_remove:([a-f0-9]{8})$/, async ctx => {
    await ctx.answerCallbackQuery();
    const id = ctx.match[1];
    try {
      const remoteLogout = await whatsapp.removeAccount(id);
      await store.addEvent({ type: "whatsapp_unlink", result: remoteLogout ? "logout_requested" : "local_session_removed", accountId: id });
      await ctx.reply(remoteLogout
        ? "🗑 Сессия удалена. Команда выхода отправлена в WhatsApp."
        : "🗑 Локальная сессия удалена. Если WhatsApp был недоступен, дополнительно проверь и отключи устройство в WhatsApp → Связанные устройства.");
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

  bot.callbackQuery("help_qr", async ctx => {
    await ctx.answerCallbackQuery();
    await ctx.reply("Пришли фото QR WhatsApp Web для проверки формата. Важно: проверка не выполняет вход. QR со страницы WhatsApp Web должен сканироваться основным телефоном аккаунта; уже привязанная сессия HANTEREYES не может выступить вместо основного телефона.");
  });

  async function handleImage(ctx, fileId) {
    const status = await ctx.reply("🔎 Сканирую изображение и анализирую структуру QR…");
    try {
      const file = await ctx.api.getFile(fileId);
      if (!file.file_path) throw new Error("Missing Telegram file path");
      const response = await fetch("https://api.telegram.org/file/bot" + config.token + "/" + file.file_path);
      if (!response.ok) throw new Error("Telegram file download failed");
      const bytes = Buffer.from(await response.arrayBuffer());
      const result = await inspectQr(bytes);
      await store.addEvent({
        type: "qr_inspection",
        result: !result.found ? "not_found" : "decoded_" + result.shape,
        payloadLength: result.payloadLength || 0,
        segmentCount: result.segmentCount || 0
      });

      let message;
      if (!result.found) {
        message = "❌ QR не найден. Попробуй отправить более чёткое фото целиком.";
      } else if (result.whatsappLinkQr) {
        message = "✅ Похоже, это QR привязки WhatsApp.\n" +
          "Формат ссылки: подтверждён\n" +
          "Структура: " + result.segmentCount + " частей; ключи имеют ожидаемую длину\n" +
          "Длина QR: " + result.payloadLength + " символов\n\n" +
          "Сам QR не сохранён и не показан. Это только проверка формата, не авторизация.\n\n⚠️ Такой QR должен отсканировать основной телефон аккаунта: WhatsApp → Связанные устройства → Привязать устройство. Аккаунты, уже подключённые к HANTEREYES через Baileys, не могут подтвердить эту привязку вместо основного телефона.\n\nЧтобы подключить новую сессию HANTEREYES, выбери «По QR» в меню: бот создаст отдельный QR, который нужно отсканировать основным телефоном.";
      } else {
        message = "✅ QR успешно распознан, но формат привязки WhatsApp не подтверждён.\n" +
          "Форма данных: " + result.shape + "\n" +
          "Длина содержимого: " + result.payloadLength + " символов\n" +
          "Частей: " + result.segmentCount + "\n" +
          "Причина: " + result.whatsappReason + "\n\n" +
          "Содержимое QR не сохранено и не показано.";
      }
      await ctx.api.editMessageText(ctx.chat.id, status.message_id, message);
    } catch (error) {
      console.error("QR inspection failed:", error.message);
      await store.addEvent({ type: "qr_inspection", result: "error" });
      await ctx.api.editMessageText(ctx.chat.id, status.message_id, "Не удалось обработать изображение. Отправь обычное фото QR без обрезки.");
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
