# HANTEREYES

Telegram bot for an owner-controlled WhatsApp QR validation workflow.

## Implemented
- Owner-only Telegram access using numeric Telegram user IDs.
- Automatically handles incoming QR photos and image documents.
- Decodes QR images locally and checks common WhatsApp linking payload shapes.
- Does not return, log, or persist QR contents, pairing codes, or authentication material.
- Stores a small local event history.
- Account menu reports honestly that no accounts are linked until a real integration exists.

## Linking limitation
A WhatsApp linking QR is a short-lived authentication credential. Decoding an image does not link a device. A real link must use a supported WhatsApp device-linking flow and be confirmed by the account owner. This project does not silently consume arbitrary QR screenshots, hijack sessions, bypass confirmation, or bulk-link devices. Remote unlinking also needs a supported integration; deleting a local record alone cannot unlink a WhatsApp device.

## Requirements
- Node.js 20+
- Telegram bot token from @BotFather
- Telegram numeric user ID(s) for ADMIN_IDS

## Run
1. Run npm install.
2. Copy .env.example to .env.
3. Set BOT_TOKEN and ADMIN_IDS.
4. Run npm start.

On BotHost, set Node.js 20+, start command npm start, and configure environment variables in the hosting panel. Use persistent storage for DATA_DIR. Never commit .env, WhatsApp credentials, session files, or QR payloads.

## Commands
- /start — menu
- /help — usage
- Send a QR image — automatic validation
