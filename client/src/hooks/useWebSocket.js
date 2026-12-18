import { useCallback, useEffect, useRef, useState } from 'react';

function getWebSocketUrl() {
  const configuredUrl = import.meta.env.VITE_WS_URL;
  if (configuredUrl) return `${configuredUrl}/ws`;

  const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${protocol}//${window.location.host}/ws`;
}

export function useWebSocket({ onMessage } = {}) {
  const [ready, setReady] = useState(false);
  const [error, setError] = useState(null);

  const socketRef = useRef(null);
  const reconnectTimerRef = useRef(null);
  const onMessageRef = useRef(onMessage);
  onMessageRef.current = onMessage;

  const connect = useCallback(() => {
    const socket = new WebSocket(getWebSocketUrl());
    socketRef.current = socket;

    socket.onopen = () => {
      setReady(true);
      setError(null);
    };

    socket.onclose = () => {
      setReady(false);
      clearTimeout(reconnectTimerRef.current);
      reconnectTimerRef.current = setTimeout(connect, 2500); // simple auto-reconnect
    };

    socket.onerror = () => {
      setError('WebSocket connection error');
    };

    socket.onmessage = (event) => {
      try {
        const message = JSON.parse(event.data);
        onMessageRef.current?.(message);
      } catch (err) {
        console.error('[WS] Failed to parse message:', err);
      }
    };
  }, []);

  const send = useCallback((payload) => {
    const socket = socketRef.current;
    if (!socket || socket.readyState !== WebSocket.OPEN) return false;
    socket.send(JSON.stringify(payload));
    return true;
  }, []);

  const close = useCallback(() => {
    clearTimeout(reconnectTimerRef.current);
    const socket = socketRef.current;
    if (socket) {
      socket.onclose = null; // prevent reconnect when we intentionally close
      socket.close();
      socketRef.current = null;
    }
    setReady(false);
  }, []);

  useEffect(() => {
    connect();
    return close;
  }, [close, connect]);

  return { ready, error, send, close };
}