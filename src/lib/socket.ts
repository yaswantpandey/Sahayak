import { io, type Socket } from 'socket.io-client';
import { getAuthToken } from './api.ts';

let socketInstance: Socket | null = null;
let connectedToken: string | null = null;

export function getRealtimeSocket(): Socket | null {
  if (import.meta.env.PROD) return null;
  const token = getAuthToken();
  if (!token) {
    disconnectRealtimeSocket();
    return null;
  }
  if (socketInstance && connectedToken === token) {
    return socketInstance;
  }
  disconnectRealtimeSocket();
  connectedToken = token;
  socketInstance = io({
    path: '/socket.io',
    auth: { token },
    transports: ['websocket', 'polling'],
    reconnection: true,
    reconnectionDelay: 1200,
    reconnectionAttempts: 10,
  });
  return socketInstance;
}

export function disconnectRealtimeSocket(): void {
  if (socketInstance) {
    socketInstance.removeAllListeners();
    socketInstance.disconnect();
    socketInstance = null;
  }
  connectedToken = null;
}

export function joinJobRoom(jobId: string): void {
  const socket = getRealtimeSocket();
  if (socket) {
    socket.emit('job:join', jobId);
  }
}

export function leaveJobRoom(jobId: string): void {
  if (socketInstance) {
    socketInstance.emit('job:leave', jobId);
  }
}
