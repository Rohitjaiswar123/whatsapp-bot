import fs from 'node:fs';
import { google } from 'googleapis';

const HEADERS = [
  'Timestamp',
  'Message ID',
  'Referring Doctor',
  'Referred To Doctor',
  'Patient Name',
  'Patient Phone',
  'Reason / Notes',
  'Status',
  'Raw Message',
];

function getAuth() {
  const inlineJson = process.env.GOOGLE_SERVICE_ACCOUNT_JSON;
  if (inlineJson) {
    const credentials = JSON.parse(inlineJson);
    return new google.auth.GoogleAuth({
      credentials,
      scopes: ['https://www.googleapis.com/auth/spreadsheets'],
    });
  }

  const keyFile = process.env.GOOGLE_SERVICE_ACCOUNT_PATH || './service-account.json';
  if (!fs.existsSync(keyFile)) {
    throw new Error(
      `Google service account file not found at "${keyFile}". Set GOOGLE_SERVICE_ACCOUNT_PATH or GOOGLE_SERVICE_ACCOUNT_JSON.`
    );
  }

  return new google.auth.GoogleAuth({
    keyFile,
    scopes: ['https://www.googleapis.com/auth/spreadsheets'],
  });
}

let sheetsClient = null;
let headerVerified = false;

async function getSheetsClient() {
  if (!sheetsClient) {
    const auth = getAuth();
    sheetsClient = google.sheets({ version: 'v4', auth });
  }
  return sheetsClient;
}

async function ensureHeaders(sheets, spreadsheetId, tabName) {
  if (headerVerified) return;

  const range = `${tabName}!A1:I1`;
  const res = await sheets.spreadsheets.values.get({ spreadsheetId, range });
  const existing = res.data.values?.[0] || [];

  if (existing.length === 0) {
    await sheets.spreadsheets.values.update({
      spreadsheetId,
      range,
      valueInputOption: 'USER_ENTERED',
      requestBody: { values: [HEADERS] },
    });
  }

  headerVerified = true;
}

/**
 * Append a parsed patient referral to the configured Google Sheet.
 */
export async function appendReferral(referral) {
  const spreadsheetId = process.env.GOOGLE_SHEET_ID;
  if (!spreadsheetId || spreadsheetId === 'your_google_sheet_id_here') {
    throw new Error('GOOGLE_SHEET_ID is not configured in .env');
  }

  const tabName = process.env.GOOGLE_SHEET_TAB || 'Referrals';
  const sheets = await getSheetsClient();

  await ensureHeaders(sheets, spreadsheetId, tabName);

  const row = [
    referral.timestamp,
    referral.messageId,
    referral.referringDoctor,
    referral.referredToDoctor,
    referral.patientName,
    referral.patientPhone,
    referral.notes,
    'Pending',
    referral.rawMessage,
  ];

  await sheets.spreadsheets.values.append({
    spreadsheetId,
    range: `${tabName}!A:I`,
    valueInputOption: 'USER_ENTERED',
    insertDataOption: 'INSERT_ROWS',
    requestBody: { values: [row] },
  });
}
