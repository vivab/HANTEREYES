const fs = require("node:fs/promises");
const path = require("node:path");
const crypto = require("node:crypto");

class Store {
  constructor(directory) {
    this.directory = directory;
    this.file = path.join(directory, "state.json");
    this.state = { events: [], accounts: [] };
    // All writes share one queue so concurrent updates cannot race on disk.
    this.saveQueue = Promise.resolve();
  }

  async init() {
    await fs.mkdir(this.directory, { recursive: true, mode: 0o700 });
    try {
      const parsed = JSON.parse(await fs.readFile(this.file, "utf8"));
      this.state = {
        events: Array.isArray(parsed.events) ? parsed.events : [],
        accounts: Array.isArray(parsed.accounts) ? parsed.accounts : []
      };
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
      await this.save();
    }
  }

  async save() {
    const write = this.saveQueue.then(async () => {
      // Take the snapshot inside the queue, after earlier writes have finished.
      const snapshot = JSON.stringify(this.state, null, 2);
      const temporary = this.file + "." + process.pid + "." + crypto.randomBytes(6).toString("hex") + ".tmp";
      try {
        await fs.writeFile(temporary, snapshot, { mode: 0o600 });
        await fs.rename(temporary, this.file);
      } catch (error) {
        await fs.rm(temporary, { force: true }).catch(() => {});
        throw error;
      }
    });

    // Keep the queue usable after a failed write, while returning the real
    // failure to the caller that requested this save.
    this.saveQueue = write.catch(() => {});
    return write;
  }

  async addEvent(event) {
    // Never persist QR contents, pairing codes, or authentication material.
    this.state.events.unshift({ id: Date.now().toString(36), at: new Date().toISOString(), ...event });
    this.state.events = this.state.events.slice(0, 100);
    await this.save();
  }

  async addAccount(account) {
    this.state.accounts.push(account);
    await this.save();
  }

  async updateAccount(id, patch) {
    const account = this.state.accounts.find(item => item.id === id);
    if (!account) return;
    Object.assign(account, patch);
    await this.save();
  }

  async removeAccount(id) {
    this.state.accounts = this.state.accounts.filter(item => item.id !== id);
    await this.save();
  }

  listAccounts() { return this.state.accounts; }
}

module.exports = { Store };
