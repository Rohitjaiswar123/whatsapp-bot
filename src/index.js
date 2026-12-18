import 'dotenv/config';
import fs from 'node:fs';
import pino from 'pino';
import qrcode from 'qrcode-terminal';
import makeWASocket, {
  DisconnectReason,
  fetchLatestBaileysVersion,
  useMultiFileAuthState,
} from '@whiskeysockets/baileys';
import { parseReferralMessage } from './parser.js';
import { appendReferral } from './sheets.js';

const AUTH_DIR = './auth_info';
const PROCESSED_IDS_PATH = './processed_ids.json';
const DOCTORS_MAP_PATH = './doctors.json';
const MAX_STORED_IDS = 5000;

function loadJson(filePath, fallback) {
  try {
    if (fs.existsSync(filePath)) {
      return JSON.parse(fs.readFileSync(filePath, 'utf8'));
    }
  } catch (err) {
    console.warn(`Warning: Failed to read ${filePath}:`, err.message);
  }
  return fallback;
}

const doctorsMap = loadJson(DOCTORS_MAP_PATH, {});
const processedIds = new Set(loadJson(PROCESSED_IDS_PATH, []));

function markProcessed(id) {
  processedIds.add(id);
  const arr = Array.from(processedIds).slice(-MAX_STORED_IDS);
  fs.writeFileSync(PROCESSED_IDS_PATH, JSON.stringify(arr, null, 2));
}

function jidToPhone(jid = '') {
  return jid.split('@')[0].split(':')[0];
}

function resolveDoctorName(jid, fallbackName = '') {
  const phone = jidToPhone(jid);
  return doctorsMap[phone] || fallbackName || phone;
}

function extractText(message = {}) {
  return (
    message.conversation ||
    message.extendedTextMessage?.text ||
    message.imageMessage?.caption ||
    message.videoMessage?.caption ||
    ''
  ).trim();
}

function extractMentionedDoctors(message = {}) {
  const mentioned = message.extendedTextMessage?.contextInfo?.mentionedJid || [];
  return mentioned.map((jid) => resolveDoctorName(jid));
}

async function handleIncomingMessage(sock, msg) {
  const messageId = msg.key?.id;
  const chatJid = msg.key?.remoteJid;

  if (!messageId || !chatJid) return;
  if (msg.key.fromMe) return; // Read-only: ignore own messages
  if (!chatJid.endsWith('@g.us')) return; // Only process WhatsApp group chats
  if (processedIds.has(messageId)) return;

  const targetGroup = process.env.TARGET_GROUP_JID?.trim();
  if (!targetGroup) {
    try {
      const meta = await sock.groupMetadata(chatJid);
      console.log(`[GROUP DISCOVERY] "${meta.subject}" -> TARGET_GROUP_JID=${chatJid}`);
    } catch {
      console.log(`[GROUP DISCOVERY] TARGET_GROUP_JID=${chatJid}`);
    }
    return;
  }

  if (chatJid !== targetGroup) return;

  const text = extractText(msg.message);
  if (!text) return;

  const senderJid = msg.key.participant || chatJid;
  const referringDoctor = resolveDoctorName(senderJid, msg.pushName);
  const mentionedDoctors = extractMentionedDoctors(msg.message);

  try {
    const parsed = await parseReferralMessage(text, {
      referringDoctor,
      mentionedDoctors,
    });

    if (!parsed.is_referral) {
      markProcessed(messageId);
      return;
    }

    const ts = msg.messageTimestamp
      ? new Date(Number(msg.messageTimestamp) * 1000).toISOString()
      : new Date().toISOString();

    await appendReferral({
      timestamp: ts,
      messageId,
      referringDoctor,
      referredToDoctor: parsed.referred_to_doctor || 'Unspecified',
      patientName: parsed.patient_name || 'Unspecified',
      patientPhone: parsed.patient_phone || '',
      notes: parsed.notes || '',
      rawMessage: text,
    });

    markProcessed(messageId);
    console.log(
      `[LOGGED] ${referringDoctor} -> ${parsed.referred_to_doctor || 'Unspecified'} | Patient: ${parsed.patient_name || 'Unspecified'}`
    );
  } catch (err) {
    console.error(`[ERROR] Failed processing message ${messageId}:`, err.message);
  }
}

async function startBot() {
  const { state, saveCreds } = await useMultiFileAuthState(AUTH_DIR);
  const { version } = await fetchLatestBaileysVersion();

  const sock = makeWASocket({
    version,
    auth: state,
    logger: pino({ level: 'silent' }),
    markOnlineOnConnect: false, // Stay passive/invisible
  });

  sock.ev.on('creds.update', saveCreds);

  sock.ev.on('connection.update', (update) => {
    const { connection, lastDisconnect, qr } = update;

    if (qr) {
      console.log('\nScan this QR code with your dedicated WhatsApp number:\n');
      qrcode.generate(qr, { small: true });
    }

    if (connection === 'open') {
      console.log('WhatsApp Referral Listener connected (read-only mode).');
      if (!process.env.TARGET_GROUP_JID) {
        console.log('TARGET_GROUP_JID is blank. Send any message in your group to print its JID.');
      }
    }

    if (connection === 'close') {
      const statusCode = lastDisconnect?.error?.output?.statusCode;
      const shouldReconnect = statusCode !== DisconnectReason.loggedOut;
      console.log(`Connection closed (code ${statusCode}). Reconnecting: ${shouldReconnect}`);
      if (shouldReconnect) {
        setTimeout(startBot, 3000);
      } else {
        console.log('Logged out. Delete ./auth_info and restart to scan QR again.');
      }
    }
  });

  sock.ev.on('messages.upsert', async ({ messages, type }) => {
    if (type !== 'notify' && type !== 'append') return;
    for (const msg of messages) {
      await handleIncomingMessage(sock, msg);
    }
  });
}

startBot().catch((err) => {
  console.error('Fatal startup error:', err);
  process.exit(1);
});
