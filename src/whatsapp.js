const fs = require("node:fs/promises");
const path = require("node:path");
const crypto = require("node:crypto");
const QRCode = require("qrcode");
const { InputFile } = require("grammy");
const baileys = require("@whiskeysockets/baileys");
const makeWASocket = baileys.default || baileys;
const { useMultiFileAuthState, DisconnectReason, Browsers, fetchLatestBaileysVersion } = baileys;

class WhatsAppManager {
  constructor(api, store, dataDir) {
    this.api = api;
    this.store = store;
    this.sessionsDir = path.join(dataDir, "whatsapp");
    this.sessions = new Map();
    this.reconnectTimers = new Map();
  }

  async init() {
    await fs.mkdir(this.sessionsDir, { recursive: true, mode: 0o700 });
    for (const account of this.store.listAccounts()) {
      // Pending phone-link attempts are not restarted automatically.
      if (account.status !== "logged_out" &&
          !(account.phone && account.pairingRequestedAt && account.status !== "подключён")) {
        this.connect(account.id).catch(error => {
          console.error("WhatsApp reconnect failed:", account.id, error.message);
        });
      }
    }
  }

  async addAccount(chatId, phone) {
    const normalizedPhone = String(phone || "").replace(/\D/g, "");
    if (!/^\d{8,15}$/.test(normalizedPhone)) {
      throw new Error("Введите номер с кодом страны, только цифры (8–15 знаков).");
    }
    const now = Date.now();
    const previousAttempt = this.store.listAccounts()
      .filter(item => item.phone === normalizedPhone && item.pairingRequestedAt)
      .reduce((latest, item) => Math.max(latest, Number(item.pairingRequestedAt) || 0), 0);
    const cooldownMs = 120000;
    const remaining = cooldownMs - (now - previousAttempt);
    if (remaining > 0) {
      const seconds = Math.ceil(remaining / 1000);
      throw new Error("Для этого номера действует пауза. Следующий запрос кода можно сделать через " + seconds + " сек. Не запрашивай код чаще одного раза в 2 минуты.");
    }
    const id = crypto.randomBytes(4).toString("hex");
    const number = this.store.listAccounts().length + 1;
    await this.store.addAccount({
      id,
      label: "Аккаунт " + number,
      phone: normalizedPhone,
      pairingRequestedAt: now,
      chatId,
      status: "готовится код привязки",
      createdAt: new Date().toISOString()
    });
    await this.connect(id);
    return id;
  }

  async addQrAccount(chatId) {
    const id = crypto.randomBytes(4).toString("hex");
    const number = this.store.listAccounts().length + 1;
    await this.store.addAccount({
      id,
      label: "Аккаунт " + number,
      chatId,
      status: "готовится QR",
      createdAt: new Date().toISOString()
    });
    await this.connect(id);
    return id;
  }

  async connect(id) {
    if (!/^[a-f0-9]{8}$/.test(id)) throw new Error("Invalid account ID");
    if (this.sessions.has(id)) return;
    const account = this.store.listAccounts().find(item => item.id === id);
    if (!account) throw new Error("Account not found");

    const folder = path.join(this.sessionsDir, id);
    await fs.mkdir(folder, { recursive: true, mode: 0o700 });
    const { state, saveCreds } = await useMultiFileAuthState(folder);

    // WhatsApp Web changes its protocol revision independently of the
    // Baileys npm package. Fetch the current compatible revision, but never
    // let a slow version lookup block account startup indefinitely.
    let waVersion;
    if (typeof fetchLatestBaileysVersion === "function") {
      let versionTimer;
      try {
        const result = await Promise.race([
          fetchLatestBaileysVersion(),
          new Promise((_, reject) => {
            versionTimer = setTimeout(() => reject(new Error("WA version lookup timed out")), 8000);
          })
        ]);
        if (Array.isArray(result?.version) && result.version.length === 3) {
          waVersion = result.version;
          console.log("Using WhatsApp Web protocol version:", waVersion.join("."));
        }
      } catch (error) {
        console.warn("Could not fetch current WhatsApp Web version; using Baileys bundled default:", error.message);
      } finally {
        if (versionTimer) clearTimeout(versionTimer);
      }
    } else {
      console.warn("Baileys does not export fetchLatestBaileysVersion; using bundled default");
    }

    const socket = makeWASocket({
      ...(waVersion ? { version: waVersion } : {}),
      auth: state,
      browser: Browsers.ubuntu("Chrome"),
      syncFullHistory: false,
      markOnlineOnConnect: false
    });
    this.sessions.set(id, socket);
    socket.ev.on("creds.update", saveCreds);
    let pairingCodeRequested = false;
    let pairingCodeInFlight = false;
    let pairingAttempted = false;
    let pairingTimeout;
    if (account.phone && !state.creds.registered) {
      pairingTimeout = setTimeout(async () => {
        if (pairingCodeRequested) return;
        await this.store.updateAccount(id, { status: "тайм-аут ожидания WhatsApp" });
        try {
          await this.api.sendMessage(account.chatId,
            "⌛ WhatsApp не начал выдавать код за 30 секунд. Проверь логи BotHost; попробуй позже. Номер аккаунта: " + account.phone
          );
        } catch (sendError) {
          console.error("Pairing timeout notification failed:", sendError.message);
        }
      }, 30000);
    }

    socket.ev.on("connection.update", async update => {
      // Baileys emits a QR update in pairing-code mode too. Wait for that
      // event: calling requestPairingCode on the earlier connecting event can
      // race the WebSocket handshake and fail with "Connection Closed".
      if (update.connection || update.qr || update.lastDisconnect) {
        const closeCode = update.lastDisconnect?.error?.output?.statusCode || null;
        const closeMessage = update.lastDisconnect?.error?.message || null;
        console.log("WhatsApp connection update:", {
          accountId: id,
          connection: update.connection || null,
          hasQr: Boolean(update.qr),
          closeCode,
          closeMessage
        });
      }

      if (update.qr &&
          account.phone && !state.creds.registered &&
          !pairingCodeRequested && !pairingCodeInFlight && !pairingAttempted) {
        pairingAttempted = true;
        pairingCodeInFlight = true;
        try {
          const code = await Promise.race([
            socket.requestPairingCode(account.phone),
            new Promise((_, reject) => setTimeout(
              () => reject(new Error("WhatsApp не ответил на запрос кода за 20 секунд")),
              20000
            ))
          ]);
          pairingCodeRequested = true;
          if (pairingTimeout) clearTimeout(pairingTimeout);
          await this.store.updateAccount(id, { status: "ожидает подтверждения кодом" });
          await this.api.sendMessage(account.chatId,
            "🔐 Код привязки для " + account.label + ":\n\n" +
            "<code>" + code + "</code>\n\n" +
            "На телефоне открой WhatsApp → Связанные устройства → Привязать устройство → Привязать по номеру телефона и введи этот код.\n" +
            "Код временный. Никому его не пересылай. После подтверждения бот сохранит сессию автоматически.",
            { parse_mode: "HTML" }
          );
        } catch (error) {
          const disconnectCode = error?.output?.statusCode || error?.statusCode || "unknown";
          console.error("WhatsApp pairing-code request failed:", {
            accountId: id,
            statusCode: disconnectCode,
            message: error.message,
            lastDisconnect: socket.ws?.readyState
          }, error.stack || "");

          await this.store.updateAccount(id, { status: "ошибка получения кода" });
          try {
            await this.api.sendMessage(account.chatId,
              "❌ Не удалось получить код привязки: " + error.message +
              "\nПроверь номер, доступность WhatsApp и логи BotHost. Попробуй добавить аккаунт заново."
            );
          } catch (sendError) {
            console.error("Pairing error notification failed:", sendError.message);
          }
        } finally {
          if (pairingTimeout) clearTimeout(pairingTimeout);
          pairingCodeInFlight = false;
        }
      } else if (update.qr && !account.phone) {
        try {
          const image = await QRCode.toBuffer(update.qr, { type: "png", width: 520, margin: 2 });
          await this.api.sendPhoto(account.chatId, new InputFile(image, "whatsapp-" + id + ".png"), {
            caption: "📲 QR для " + account.label + "\n\nОткрой WhatsApp на своём телефоне → Связанные устройства → Привязать устройство и отсканируй этот QR. Используй самый свежий QR; он быстро истекает. Никому его не пересылай."
          });
          await this.store.updateAccount(id, { status: "ожидает сканирования" });
        } catch (error) {
          console.error("QR delivery failed:", error.message);
        }
      }
      if (update.connection === "open") {
        const rawId = socket.user && socket.user.id ? socket.user.id : "";
        const phone = rawId.split(":")[0].split("@")[0] || null;
        await this.store.updateAccount(id, { status: "подключён", phone });
        await this.api.sendMessage(account.chatId, "✅ " + account.label + " успешно подключён" + (phone ? ": " + phone : "") + ".");
      }

      if (update.connection === "close") {
        this.sessions.delete(id);
        const statusCode = update.lastDisconnect?.error?.output?.statusCode;
        const loggedOut = statusCode === DisconnectReason.loggedOut;
        await this.store.updateAccount(id, { status: loggedOut ? "вышел из аккаунта" : "соединение прервано" });
        const currentAccount = this.store.listAccounts().find(item => item.id === id);
        if (!loggedOut && currentAccount && (!currentAccount.phone || state.creds.registered)) {
          const oldTimer = this.reconnectTimers.get(id);
          if (oldTimer) clearTimeout(oldTimer);
          const timer = setTimeout(() => {
            this.reconnectTimers.delete(id);
            this.connect(id).catch(error => console.error("WhatsApp reconnect failed:", error.message));
          }, 5000);
          this.reconnectTimers.set(id, timer);
        }
      }
    });
  }

  async removeAccount(id) {
    if (!/^[a-f0-9]{8}$/.test(id)) throw new Error("Invalid account ID");
    const socket = this.sessions.get(id);
    let remoteLogout = false;
    if (socket) {
      try {
        await socket.logout();
        remoteLogout = true;
      } catch (error) {
        console.error("WhatsApp logout failed:", error.message);
      }
      this.sessions.delete(id);
    }
    const timer = this.reconnectTimers.get(id);
    if (timer) clearTimeout(timer);
    this.reconnectTimers.delete(id);
    await fs.rm(path.join(this.sessionsDir, id), { recursive: true, force: true });
    await this.store.removeAccount(id);
    return remoteLogout;
  }
}

module.exports = { WhatsAppManager };
