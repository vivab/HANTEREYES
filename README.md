# HANTEREYES

Owner-only Telegram bot for registering a WhatsApp number as a primary mobile client and approving WhatsApp Web companion QR codes.

## Features
- Owner-only Telegram access through numeric Telegram user IDs.
- Registers a number as the primary WhatsApp mobile client through SMS verification.
- Connects the primary session and keeps a bounded local message history.
- Accepts a WhatsApp Web linked-device QR image in the private Telegram chat.
- Validates the QR locally, then asks for explicit confirmation before approving the companion and handing over the history kept by the bot.
- Persists primary sessions and restores them after restart.
- Lists accounts and allows local session removal.
- QR payloads are kept in memory only while awaiting confirmation; they are not written to logs or the state file.

## Important account-transfer warning

Registering an existing WhatsApp number through SMS as a new primary mobile client can log the current WhatsApp app on the phone out of that account. Existing chat history and contacts are not automatically migrated to this new primary client; HANTEREYES starts collecting messages after registration. Only continue with a number you own and intend to transfer to HANTEREYES. The code request is not guaranteed: WhatsApp may refuse unofficial clients, datacenter IP addresses, or a number due to anti-abuse checks.

The integration uses the community-maintained whalibmob package and WhatsApp's undocumented mobile protocol. It is not an official WhatsApp API, is not affiliated with WhatsApp, and can stop working when WhatsApp changes its protocol. Test with a spare number first. Do not use your main number until a spare-number registration and QR approval have both been verified.

A QR is a temporary authentication credential. Never forward it to anyone. The bot only accepts QR images in the private admin chat and asks for confirmation before approving. Session credentials and the local message history are highly sensitive: keep DATA_DIR on persistent private storage, do not publish it, and never commit it to GitHub.

## Requirements
- Node.js 20+
- Telegram bot token from @BotFather
- Numeric Telegram user ID(s) for ADMIN_IDS

## BotHost setup
- Runtime: Node.js 20+
- Start command: npm start
- Environment variables:
  - BOT_TOKEN: Telegram bot token
  - ADMIN_IDS: numeric Telegram user ID, or comma-separated numeric IDs
  - DATA_DIR: optional persistent directory; defaults to ./data

Use a persistent disk for DATA_DIR; otherwise WhatsApp sessions and saved history may be lost on redeploy/restart.

Previous Baileys companion sessions are not migrated into primary mobile sessions. On startup they are labelled as legacy sessions; remove them from the Accounts menu if you no longer need their local files.\n\n## Bot workflow\n1. /start — open the menu.
2. Сделать бот главным — confirm the transfer warning, enter the phone number, then enter the SMS code.
3. Сканировать QR — send a WhatsApp Web QR image to the private chat and confirm the approval.
4. Аккаунты — view and remove local sessions.

## Local checks
- npm install
- npm run check
- npm start
