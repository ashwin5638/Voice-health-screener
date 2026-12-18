import http from 'http';
import express from 'express';
import cors from 'cors';
import { WebSocketServer } from 'ws';
import { env } from './config/env.js';
import { createCallHandler } from './websocket/callHandler.js';

const app = express();
app.use(cors());
app.use(express.json());

// Simple health check (useful for local testing and deployment)
app.get('/health', (_req, res) => {
  res.json({ ok: true, service: 'voice-health-screener' });
});

const server = http.createServer(app);

// WebSocket endpoint: ws://localhost:5000/ws
const wss = new WebSocketServer({ server, path: '/ws' });

wss.on('connection', (ws) => {
  console.log('[WS] Client connected');
  createCallHandler(ws);
});

server.listen(env.PORT, () => {
  console.log(`Server running on http://localhost:${env.PORT}`);
  console.log(`WebSocket running on ws://localhost:${env.PORT}/ws`);

  if (!env.GEMINI_API_KEY && !env.OPENROUTER_API_KEY) {
    console.warn('Warning: No LLM API keys set. Add GEMINI_API_KEY or OPENROUTER_API_KEY in server/.env');
  }
});