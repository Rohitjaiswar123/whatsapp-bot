# WhatsApp Patient Referral Bot (Read-Only → Google Sheets)

A silent, read-only WhatsApp group listener that reads patient referral messages sent by doctors and logs them into a Google Sheet — including **who referred**, **which doctor it was shared to**, and **patient details**.

## Features
- **Read-only:** Never sends messages or replies in the group.
- **Smart Parsing:** Uses Gemini (`gemini-2.5-flash`) with structured JSON output to ignore casual chat and extract referrals, or falls back to `#refer` keyword parsing if `GEMINI_API_KEY` is omitted.
- **Doctor Mapping:** Resolves WhatsApp numbers and `@mentions` to clean doctor names via `doctors.json`.
- **Duplicate Protection:** Tracks WhatsApp `message_id` in `processed_ids.json` so reconnects never log duplicates.

---

## 1. Google Sheets Setup
1. Create a Google Sheet with a tab named `Referrals` (or set `GOOGLE_SHEET_TAB` in `.env`).
2. Copy the Sheet ID from its URL:
   `https://docs.google.com/spreadsheets/d/<GOOGLE_SHEET_ID>/edit`
3. In [Google Cloud Console](https://console.cloud.google.com/):
   - Enable the **Google Sheets API**.
   - Create a **Service Account** and download its JSON key.
   - Save the file as `service-account.json` in this folder.
4. Open your Google Sheet → **Share** → add the Service Account's `client_email` as **Editor**.

---

## 2. Configure & First Run (Scan QR + Get Group JID)
```bash
cp .env.example .env
npm install
```

Edit `.env` with your `GOOGLE_SHEET_ID` (and optional `GEMINI_API_KEY`). Leave `TARGET_GROUP_JID=` blank on the first run:

```bash
npm start
```

1. Scan the terminal QR code with a **dedicated WhatsApp number** that is a member of your doctors' group.
2. Send any message in the doctors' WhatsApp group. The terminal will print:
   ```text
   [GROUP DISCOVERY] "Doctors Referral Group" -> TARGET_GROUP_JID=120363...@g.us
   ```
3. Paste that `TARGET_GROUP_JID` into `.env`, add your doctors' phone numbers (with country code, no `+`) to `doctors.json`, and restart the bot.

---

## 3. Running 24/7

### Option A: VPS with PM2
```bash
npm install -g pm2
pm2 start ecosystem.config.cjs
pm2 save
pm2 startup
```

### Option B: Docker / Railway / Render
- Deploy using the included `Dockerfile`.
- Mount a **persistent volume** at `/app/auth_info` (and `/app/processed_ids.json` if desired) so your WhatsApp login persists across restarts.
- Set `GOOGLE_SERVICE_ACCOUNT_JSON` as an environment variable with the contents of `service-account.json` so you don't need to upload the key file.
