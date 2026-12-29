import type { Server as HttpServer } from 'node:http';
import { Server as SocketIOServer, type Socket } from 'socket.io';
import { verifySessionToken } from './auth.ts';
import type {
  AppNotification,
  JobChatMessage,
  JobDispute,
  JobLocationPoint,
  ServiceJob,
  UserRole,
} from '../src/shared/types.ts';

interface SocketAuthData {
  userId: string;
  role: UserRole;
}

let io: SocketIOServer | null = null;
let onJoinJobAuthorized: ((userId: string, role: UserRole, jobId: string) => boolean) | null = null;

export function attachRealtimeServer(
  httpServer: HttpServer,
  authorizeJobJoin: (userId: string, role: UserRole, jobId: string) => boolean
): SocketIOServer {
  onJoinJobAuthorized = authorizeJobJoin;
  const allowedOrigin = process.env.ALLOWED_ORIGIN;

  io = new SocketIOServer(httpServer, {
    path: '/socket.io',
    cors: allowedOrigin
      ? { origin: allowedOrigin, methods: ['GET', 'POST'] }
      : { origin: true, credentials: false },
    transports: ['websocket', 'polling'],
  });

  io.use((socket: Socket, next) => {
    const authToken =
      typeof socket.handshake.auth?.token === 'string'
        ? socket.handshake.auth.token
        : typeof socket.handshake.headers.authorization === 'string'
        ? socket.handshake.headers.authorization.replace(/^Bearer\s+/i, '')
        : '';
    if (!authToken) {
      next(new Error('AUTH_REQUIRED'));
      return;
    }
    const payload = verifySessionToken(authToken);
    if (!payload) {
      next(new Error('INVALID_TOKEN'));
      return;
    }
    socket.data.auth = { userId: payload.sub, role: payload.role } satisfies SocketAuthData;
    next();
  });

  io.on('connection', (socket: Socket) => {
    const auth = socket.data.auth as SocketAuthData | undefined;
    if (!auth) {
      socket.disconnect(true);
      return;
    }

    // Personal and role rooms for targeted server pushes
    socket.join(`user:${auth.userId}`);
    if (auth.role === 'admin') {
      socket.join('role:admin');
    } else if (auth.role === 'mechanic') {
      socket.join('role:mechanics');
    }

    socket.on('job:join', (jobId: unknown) => {
      if (typeof jobId !== 'string' || !jobId.trim()) return;
      if (onJoinJobAuthorized && onJoinJobAuthorized(auth.userId, auth.role, jobId)) {
        socket.join(`job:${jobId}`);
      }
    });

    socket.on('job:leave', (jobId: unknown) => {
      if (typeof jobId !== 'string' || !jobId.trim()) return;
      socket.leave(`job:${jobId}`);
    });
  });

  return io;
}

export function getRealtimeStats(): { connectedClients: number; enabled: boolean } {
  return {
    enabled: Boolean(io),
    connectedClients: io ? io.engine.clientsCount : 0,
  };
}

export function emitJobCreated(job: ServiceJob, offeredMechanicIds: string[]): void {
  if (!io) return;
  const sanitized = { ...job, arrivalOtpPreview: undefined };
  io.to('role:admin').emit('job:created', sanitized);
  io.to(`user:${job.driverId}`).emit('job:updated', job);
  for (const mechId of offeredMechanicIds) {
    io.to(`user:${mechId}`).emit('job:offer', sanitized);
  }
}

export function emitJobOfferToMechanics(job: ServiceJob, mechanicIds: string[]): void {
  if (!io) return;
  const sanitized = { ...job, arrivalOtpPreview: undefined };
  for (const mechId of mechanicIds) {
    io.to(`user:${mechId}`).emit('job:offer', sanitized);
  }
}

export function emitJobUpdated(job: ServiceJob): void {
  if (!io) return;
  const sanitized = { ...job, arrivalOtpPreview: undefined };
  io.to('role:admin').emit('job:updated', sanitized);
  io.to(`job:${job.id}`).emit('job:updated', sanitized);
  // Send driver their OTP-visible copy on their private room
  io.to(`user:${job.driverId}`).emit('job:updated', job);
  if (job.mechanicId) {
    io.to(`user:${job.mechanicId}`).emit('job:updated', sanitized);
  }
}

export function emitJobLocation(
  jobId: string,
  driverId: string,
  mechanicId: string | null,
  location: JobLocationPoint,
  distanceKm: number | null,
  etaMinutes: number | null
): void {
  if (!io) return;
  const payload = { jobId, location, distanceKm, etaMinutes };
  io.to(`job:${jobId}`).emit('job:location', payload);
  io.to(`user:${driverId}`).emit('job:location', payload);
  io.to('role:admin').emit('job:location', payload);
  if (mechanicId) {
    io.to(`user:${mechanicId}`).emit('job:location', payload);
  }
}

export function emitChatMessage(
  jobId: string,
  driverId: string,
  mechanicId: string | null,
  message: JobChatMessage
): void {
  if (!io) return;
  io.to(`job:${jobId}`).emit('chat:message', message);
  io.to(`user:${driverId}`).emit('chat:message', message);
  io.to('role:admin').emit('chat:message', message);
  if (mechanicId) {
    io.to(`user:${mechanicId}`).emit('chat:message', message);
  }
}

export function emitNotification(userId: string, notification: AppNotification): void {
  if (!io) return;
  io.to(`user:${userId}`).emit('notification:new', notification);
}

export function emitDisputeUpdated(dispute: JobDispute): void {
  if (!io) return;
  io.to('role:admin').emit('dispute:updated', dispute);
  io.to(`job:${dispute.jobId}`).emit('dispute:updated', dispute);
}
