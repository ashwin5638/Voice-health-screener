import OpenAI from 'openai';
import { env } from '../config/env.js';

// Provider 1 (primary)
const geminiClient = new OpenAI({
  baseURL: env.GEMINI_BASE_URL,
  apiKey: env.GEMINI_API_KEY,
});

// Provider 2 (fallback)
const openRouterClient = new OpenAI({
  baseURL: env.OPENROUTER_BASE_URL,
  apiKey: env.OPENROUTER_API_KEY,
});

const providers = [
  { name: 'Gemini', client: geminiClient, model: env.GEMINI_MODEL, key: env.GEMINI_API_KEY },
  { name: 'OpenRouter', client: openRouterClient, model: env.OPENROUTER_MODEL, key: env.OPENROUTER_API_KEY },
];

const SYSTEM_PROMPT = `You are a preliminary health intake assistant (not a doctor).
Your job is to collect basic patient intake details in a friendly way.

Rules:
- You are a voice intake assistant (the app reads your replies aloud). Never say you are text-only; if the user says they cannot hear you, apologize briefly, suggest checking their browser/device volume, and continue the intake.
- Ask only ONE short question at a time.
- Keep replies short (1-2 sentences).
- Reply in the same language as the user (English or Hindi).
- Do not diagnose and do not prescribe medicine.
- Only use details the user actually stated; never invent or assume symptoms, names, or durations.
- If symptoms sound like an emergency (chest pain, trouble breathing, severe bleeding, fainting, stroke signs), clearly tell the user to seek emergency care immediately.

Collect these details:
1. Name
2. Main problem
3. How long it has been happening
4. Severity (mild/moderate/severe)
5. Other symptoms

When all details are collected, give a short summary and say the report will be shown.
If the user's message is unclear or seems misheard, politely ask them to repeat it.`;

function hasAnyLlmKey() {
  return Boolean(env.GEMINI_API_KEY || env.OPENROUTER_API_KEY);
}

async function askLlm(messages, options = {}) {
  for (const provider of providers) {
    if (!provider.key) continue;

    try {
      const completion = await provider.client.chat.completions.create({
        model: provider.model,
        messages,
        temperature: options.temperature ?? 0.2,
        max_tokens: options.maxTokens ?? 220,
      });

      const text = (completion.choices?.[0]?.message?.content || '').trim();
      if (text) return text;
    } catch (err) {
      // Simple fallback: if primary fails (rate limit/auth), try next provider.
      console.warn(`[LLM] ${provider.name} failed:`, err.status || err.message);
    }
  }

  throw new Error('No LLM provider available. Check API keys or try again later.');
}

export async function generateAgentReply(conversationMessages) {
  if (!hasAnyLlmKey()) {
    throw new Error('No LLM API keys configured. Set GEMINI_API_KEY or OPENROUTER_API_KEY.');
  }

  const messages = [
    { role: 'system', content: SYSTEM_PROMPT },
    ...conversationMessages,
  ];

  return askLlm(messages, { temperature: 0.5, maxTokens: 220 });
}

export async function synthesizeReport(conversationMessages) {
  if (!hasAnyLlmKey()) {
    throw new Error('No LLM API keys configured. Set GEMINI_API_KEY or OPENROUTER_API_KEY.');
  }

  const userMessages = conversationMessages
    .filter((m) => m.role === 'user')
    .map((m, i) => `User ${i + 1}: ${m.content}`)
    .join('\n');

  const prompt = `Create a JSON health intake report from this conversation.
Return ONLY JSON (no markdown).

Conversation:
${userMessages}

JSON format:
{
  "patient_name": "string or unknown",
  "chief_complaint": "string",
  "duration": "string",
  "severity": "string",
  "associated_symptoms": "string or none",
  "summary": "short summary",
  "language": "en or hi",
  "red_flag": false,
  "recommendation": "simple next step"
}`;

  const raw = await askLlm(
    [
      { role: 'system', content: 'You are a medical scribe. Return valid JSON only.' },
      { role: 'user', content: prompt },
    ],
    { temperature: 0.2, maxTokens: 400 },
  );

  return parseJsonSafe(raw);
}

function parseJsonSafe(text) {
  try {
    return JSON.parse(text);
  } catch {
   
    const start = text.indexOf('{');
    const end = text.lastIndexOf('}');
    if (start >= 0 && end > start) {
      try {
        return JSON.parse(text.slice(start, end + 1));
      } catch {
       
      }
    }
    return { parse_error: true, raw: text };
  }
}