const fs = require("node:fs/promises");
const path = require("node:path");
const crypto = require("node:crypto");
const wa = require("whalibmob");

const {
  WhalibmobClient, createNewStore, loadStore, saveStore,
  requestSmsCode, verifyCode, storeFileFor, Cli, PrimaryLinkQr
} = wa;

class WhatsAppManager {
  constructor(api, store, dataDir) {
    this.api = api;
    this.store = store;
    this.sessionsDir = path.join(dataDir, "whatsapp");
    this.sessions = new Map();
    this.pendingRegistrations = new Map();
  }

  async init() {
    await fs.mkdir(this.sessionsDir, { recursive: true, mode: 0o700 });
    for (const account of this.store.listAccounts()) {
      if (account.mode !== "primary") {
        if (account.mode !== "legacy") {
          await this.store.updateAccount(account.id, {
            mode: "legacy",
            status: "старая companion-сессия Baileys — не перенесена"
          });
        }
        continue;
      }
      if (!account.phone || account.status === "logged_out") continue;
      try {
        const saved = loadStore(storeFileFor(this.sessionsDir, account.phone));
        if (saved && saved.registered) {
          await this.startPrimaryAccount(account, saved, false);
        } else if (saved && saved.codePending && account.chatId) {
          this.pendingRegistrations.set(account.chatId, { id: account.id, phone: account.phone, store: saved });
          await this.api.sendMessage(account.chatId,
            "⏳ Для +" + account.phone + " уже запрашивался SMS-код. Если он ещё действителен, отправь его сюда (6 цифр).");
        }
      } catch (error) {
        console.error("WhatsApp primary restore failed:", account.id, error.message);
        await this.store.updateAccount(account.id, { status: "ошибка восстановления" });
      }
    }
  }

  async requestPrimaryCode(chatId, phone) {
    const normalizedPhone = String(phone || "").replace(/\D/g, "");
    if (!/^\d{8,15}$/.test(normalizedPhone)) {
      throw new Error("Нужен номер с кодом страны, только цифры (8–15 знаков).");
    }
    const existing = this.store.listAccounts().find(item =>
      item.mode === "primary" && item.phone === normalizedPhone && item.status !== "logged_out"
    );
    if (existing && this.sessions.has(existing.id)) {
      throw new Error("Этот номер уже подключён как главный аккаунт.");
    }
    const previousAttempt = this.store.listAccounts()
      .filter(item => item.phone === normalizedPhone && item.mode === "primary")
      .reduce((latest, item) => Math.max(latest, Number(item.codeRequestedAt) || 0), 0);
    const remaining = 120000 - (Date.now() - previousAttempt);
    if (remaining > 0) throw new Error("Подожди " + Math.ceil(remaining / 1000) + " сек. перед следующим запросом кода.");

    const id = crypto.randomBytes(4).toString("hex");
    const registration = createNewStore(normalizedPhone, { name: "HANTEREYES" });
    await requestSmsCode(registration, "sms");
    registration.codePending = true;
    saveStore(registration, storeFileFor(this.sessionsDir, registration.phoneNumber));

    const account = {
      id,
      label: "Главный аккаунт " + (this.store.listAccounts().length + 1),
      phone: registration.phoneNumber,
      mode: "primary",
      chatId,
      status: "ожидает SMS-код",
      codeRequestedAt: Date.now(),
      createdAt: new Date().toISOString()
    };
    await this.store.addAccount(account);
    this.pendingRegistrations.set(chatId, { id, phone: registration.phoneNumber, store: registration });
    return account;
  }

  hasPendingRegistration(chatId) {
    return this.pendingRegistrations.has(chatId);
  }

  async confirmPrimaryCode(chatId, code) {
    const pending = this.pendingRegistrations.get(chatId);
    if (!pending) throw new Error("Нет ожидающей регистрации. Сначала запроси SMS-код.");
    const normalized = String(code || "").replace(/\D/g, "");
    if (!/^\d{6}$/.test(normalized)) throw new Error("Код должен состоять из 6 цифр.");

    const result = await verifyCode(pending.store, normalized);
    if (!result || !["ok", "sent", "verified"].includes(result.status)) {
      throw new Error("WhatsApp не подтвердил регистрацию. Статус: " + (result?.status || "неизвестен"));
    }

    pending.store.registered = true;
    pending.store.codePending = false;
    const phone = pending.store.phoneNumber;
    saveStore(pending.store, storeFileFor(this.sessionsDir, phone));
    this.pendingRegistrations.delete(chatId);
    await this.store.updateAccount(pending.id, {
      phone,
      status: "регистрация подтверждена, запускаю главный клиент"
    });

    const account = this.store.listAccounts().find(item => item.id === pending.id);
    await this.startPrimaryAccount(account, pending.store, true);
    return account;
  }

  async startPrimaryAccount(account, savedStore, notify = true) {
    if (!account || !account.phone) throw new Error("Не найден номер главного аккаунта.");
    if (this.sessions.has(account.id)) return this.sessions.get(account.id);

    const client = new WhalibmobClient({
      sessionDir: this.sessionsDir,
      messageStore: { perChat: 100, maxMessages: 20000 }
    });
    client.on("connected", async () => {
      await this.store.updateAccount(account.id, { status: "главный аккаунт подключён" });
      if (notify && account.chatId) {
        await this.api.sendMessage(account.chatId,
          "✅ WhatsApp подключён как главный аккаунт: +" + account.phone +
          "\nТеперь можешь отправить боту QR WhatsApp Web — он сможет подтвердить привязку.");
      }
    });
    client.on("primary_link_invitation", async () => {
      if (account.chatId) {
        await this.api.sendMessage(account.chatId,
          "🔔 WhatsApp Web запросил привязку к главному аккаунту. Отправь сюда QR-код со страницы привязки, чтобы проверить и подтвердить его.");
      }
    });
    client.on("primary_link_progress", event => {
      console.log("Primary link progress:", account.id, event?.phase || "unknown");
    });
    client.on("error", error => {
      console.error("WhatsApp primary client error:", account.id, error.message);
    });

    this.sessions.set(account.id, client);
    try {
      await client.init(account.phone);
      await this.store.updateAccount(account.id, { status: "главный аккаунт подключён" });
      return client;
    } catch (error) {
      this.sessions.delete(account.id);
      await this.store.updateAccount(account.id, { status: "ошибка подключения" });
      throw error;
    }
  }

  getPrimaryAccount() {
    return this.store.listAccounts().find(account =>
      account.mode === "primary" && this.sessions.has(account.id)
    ) || null;
  }

  async previewPrimaryQr(payload) {
    const account = this.getPrimaryAccount();
    if (!account) throw new Error("Сначала зарегистрируй и подключи главный WhatsApp-аккаунт по SMS.");
    PrimaryLinkQr.parseCompanionQr(payload);
    const client = this.sessions.get(account.id);
    const readiness = await client.getPrimaryLinkReadiness();
    if (!readiness || readiness.ready !== true) {
      const blockers = Array.isArray(readiness?.blockers)
        ? readiness.blockers.map(item => item.code || item.detail || "unknown").join(", ")
        : "не удалось проверить готовность";
      throw new Error("Главный аккаунт пока не готов подтвердить QR: " + blockers);
    }
    return {
      account,
      history: readiness.history || {},
      needsConfirmation: Boolean(readiness.needsConfirmation)
    };
  }

  async approvePrimaryQr(payload) {
    const account = this.getPrimaryAccount();
    if (!account) throw new Error("Главный аккаунт не подключён.");
    const client = this.sessions.get(account.id);
    const output = [];
    const result = await Cli.LinkCommands.runLinkQr({
      client,
      payload,
      confirm: async () => true,
      print: line => output.push(String(line))
    });
    if (result.status === "sent") {
      await this.store.updateAccount(account.id, { status: "главный аккаунт подключён; QR подтверждён" });
    }
    return { account, result, output };
  }

  async removeAccount(id) {
    const account = this.store.listAccounts().find(item => item.id === id);
    if (!account) return false;
    const client = this.sessions.get(id);
    if (client) {
      try { await client.disconnect(); }
      catch (error) { console.error("WhatsApp disconnect failed:", error.message); }
      this.sessions.delete(id);
    }
    if (account.mode === "primary" && account.phone) {
      const prefix = account.phone + ".";
      for (const name of await fs.readdir(this.sessionsDir).catch(() => [])) {
        if (name === account.phone || name.startsWith(prefix)) {
          await fs.rm(path.join(this.sessionsDir, name), { recursive: true, force: true });
        }
      }
    } else if (account.id) {
      await fs.rm(path.join(this.sessionsDir, account.id), { recursive: true, force: true });
    }
    for (const [chatId, pending] of this.pendingRegistrations) {
      if (pending.id === id) this.pendingRegistrations.delete(chatId);
    }
    await this.store.removeAccount(id);
    return true;
  }
}

module.exports = { WhatsAppManager };
