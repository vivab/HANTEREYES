# HANTEREYES

Owner-controlled Telegram bot for linking and managing WhatsApp Web companion sessions.

## Features
- Owner-only Telegram access through numeric Telegram user IDs.
- Creates separate WhatsApp Web companion sessions either by sending a live QR code to the admin chat or by requesting a phone-number pairing code.
- The account owner scans the QR in WhatsApp: **Settings → Linked devices → Link a device**.
- Supports multiple separate WhatsApp accounts/sessions.
- Persists session credentials in the configured data directory and reconnects sessions after restart.
- Lists connection status and lets the owner request logout and remove a session after confirmation.
- Can still inspect a QR image sent to Telegram, but inspecting an image does not authenticate a device.
- Does not automate outbound messages or bulk messaging.

## QR direction and limitation

- The QR inspector can recognize a WhatsApp Web linked-device QR, but it does not approve or authenticate that QR.
- A WhatsApp Web QR sent by HANTEREYES must be scanned by the account's primary phone. A Baileys session created by this bot is a companion device and cannot act as the primary phone to approve another companion link. A QR image sent by the user to the bot is only inspected; it is not used to log in.

## Important
This integration uses the community-maintained Baileys library to connect through the WhatsApp Web multi-device protocol. It is **not an official WhatsApp Business API** and is not affiliated with WhatsApp. Compatibility can change, and WhatsApp may disconnect sessions or restrict use. Use only accounts you own or are explicitly authorized to manage, and follow WhatsApp's terms.

A QR is a temporary authentication credential. Never forward it to anyone. Scan only the QR sent to your private admin chat. Session credential files are highly sensitive: keep `DATA_DIR` on persistent private storage, do not publish it, and never commit it to GitHub. Removing a local session attempts to send a logout request; if the phone was offline, verify the device is also removed in WhatsApp → Linked devices.

## Requirements
- Node.js 20+
- Telegram bot token from @BotFather
- Numeric Telegram user ID(s) for `ADMIN_IDS`

## BotHost setup
- Runtime: Node.js 20+
- Start command: `npm start`
- Environment variables:
  - `BOT_TOKEN`: Telegram bot token
  - `ADMIN_IDS`: numeric Telegram user ID, or comma-separated numeric IDs
  - `DATA_DIR`: optional persistent directory; defaults to `./data`

After deploying, run `npm install` (the host normally does this automatically), then restart. Use a persistent disk for `DATA_DIR`; otherwise WhatsApp sessions may be lost on redeploy/restart.

## Commands
- `/start` — open the menu
- `/help` — linking instructions
- **По QR** — create a new session and receive its live QR; scan it with the account's primary phone\n- **По номеру** — request a phone-number pairing code
- **Аккаунты** — view sessions and remove one with confirmation
- **Проверить QR-фото** — inspect an image without linking it

## Local checks
- `npm install`
- `npm run check`
- `npm start`
