import { GoogleGenAI, Type } from '@google/genai';

const REFERRAL_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    is_referral: {
      type: Type.BOOLEAN,
      description: 'True only if the message is a doctor referring a patient to another doctor or clinic.',
    },
    referred_to_doctor: {
      type: Type.STRING,
      description: 'Name of the doctor or clinic the patient is being referred to. Empty string if unclear.',
    },
    patient_name: {
      type: Type.STRING,
      description: 'Full or first name of the patient. Empty string if not provided.',
    },
    patient_phone: {
      type: Type.STRING,
      description: 'Patient phone number (digits only or formatted). Empty string if not provided.',
    },
    notes: {
      type: Type.STRING,
      description: 'Medical reason, specialty, or short referral notes. Empty string if none.',
    },
  },
  required: ['is_referral', 'referred_to_doctor', 'patient_name', 'patient_phone', 'notes'],
};

let aiClient = null;

function getAIClient() {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) return null;
  if (!aiClient) {
    aiClient = new GoogleGenAI({ apiKey });
  }
  return aiClient;
}

/**
 * Fallback parser when GEMINI_API_KEY is not set.
 * Expects messages starting with "#refer" or "/refer", e.g.:
 *   #refer Patient: Ramesh Kumar | Phone: 9876543210 | To: Dr. Sharma | Knee pain
 * or comma-separated:
 *   #refer Ramesh Kumar, 9876543210, Dr. Sharma, Knee pain
 */
function parseWithKeyword(text, mentionedDoctors) {
  const trimmed = text.trim();
  if (!/^([#/]refer)\b/i.test(trimmed)) {
    return { is_referral: false };
  }

  const body = trimmed.replace(/^([#/]refer)\b[:\s-]*/i, '');
  const parts = body.split(/[|\n,]+/).map((p) => p.trim()).filter(Boolean);

  let patientName = '';
  let patientPhone = '';
  let referredToDoctor = mentionedDoctors[0] || '';
  const extraNotes = [];

  for (const part of parts) {
    if (/^(to|doctor|dr)\s*:/i.test(part)) {
      referredToDoctor = part.replace(/^(to|doctor|dr)\s*:\s*/i, '').trim();
    } else if (/^(patient|name)\s*:/i.test(part)) {
      patientName = part.replace(/^(patient|name)\s*:\s*/i, '').trim();
    } else if (/^(phone|mobile|mob|contact)\s*:/i.test(part)) {
      patientPhone = part.replace(/^(phone|mobile|mob|contact)\s*:\s*/i, '').trim();
    } else if (/^\+?\d[\d\s-]{7,}$/.test(part) && !patientPhone) {
      patientPhone = part;
    } else if (/^dr\.?\s+/i.test(part) && !referredToDoctor) {
      referredToDoctor = part;
    } else if (!patientName) {
      patientName = part;
    } else {
      extraNotes.push(part);
    }
  }

  return {
    is_referral: true,
    referred_to_doctor: referredToDoctor || 'Unspecified',
    patient_name: patientName || 'Unspecified',
    patient_phone: patientPhone || '',
    notes: extraNotes.join(' | '),
  };
}

/**
 * Parse a WhatsApp group message to determine if it is a patient referral
 * and extract structured fields.
 */
export async function parseReferralMessage(text, { referringDoctor, mentionedDoctors }) {
  const ai = getAIClient();
  if (!ai) {
    return parseWithKeyword(text, mentionedDoctors);
  }

  const model = process.env.GEMINI_MODEL || 'gemini-2.5-flash';
  const prompt = [
    'You monitor a doctors WhatsApp group to log patient referrals.',
    'Determine if the message below is a doctor referring a patient to another doctor/clinic.',
    'Casual greetings, thank-yous, questions without a patient referral, or scheduling chatter should have is_referral = false.',
    '',
    `Sender (Referring Doctor): ${referringDoctor}`,
    mentionedDoctors.length > 0
      ? `Doctors @mentioned in this message: ${mentionedDoctors.join(', ')}`
      : 'Doctors @mentioned in this message: none',
    '',
    `Message: """${text}"""`,
  ].join('\n');

  const response = await ai.models.generateContent({
    model,
    contents: prompt,
    config: {
      responseMimeType: 'application/json',
      responseSchema: REFERRAL_SCHEMA,
      temperature: 0,
    },
  });

  const parsed = JSON.parse(response.text);

  // Prefer the @mentioned doctor if the model left referred_to_doctor blank
  if (parsed.is_referral && !parsed.referred_to_doctor && mentionedDoctors.length > 0) {
    parsed.referred_to_doctor = mentionedDoctors[0];
  }

  return parsed;
}
