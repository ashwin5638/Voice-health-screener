import dotenv from 'dotenv';

dotenv.config();

// Central place for environment variables used by the server.
export const env = {
  PORT: Number(process.env.PORT || 5000),

  // Speech-to-text (Groq Whisper API)
  GROQ_API_KEY: process.env.GROQ_API_KEY || '',

  // LLM provider 1 (primary)
  GEMINI_API_KEY: process.env.GEMINI_API_KEY || '',
  GEMINI_BASE_URL: process.env.GEMINI_BASE_URL || 'https://generativelanguage.googleapis.com/v1beta/openai/',
  GEMINI_MODEL: process.env.GEMINI_MODEL || 'gemini-2.0-flash',

  // LLM provider 2 (fallback)
  OPENROUTER_API_KEY: process.env.OPENROUTER_API_KEY || '',
  OPENROUTER_BASE_URL: process.env.OPENROUTER_BASE_URL || 'https://openrouter.ai/api/v1',
  OPENROUTER_MODEL: process.env.OPENROUTER_MODEL || 'meta-llama/llama-3.3-8b-instruct:free',
};