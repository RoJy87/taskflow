import {
  ConnectedSocket,
  MessageBody,
  OnGatewayConnection,
  OnGatewayDisconnect,
  SubscribeMessage,
  WebSocketGateway,
  WebSocketServer,
} from '@nestjs/websockets';
import { JwtService } from '@nestjs/jwt';
import { Server, Socket } from 'socket.io';
import { OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { createAdapter } from '@socket.io/redis-adapter';
import { PrismaService } from '../common/prisma/prisma.service';
import { RedisService } from '../common/redis/redis.service';
import { JsonLogger } from '../common/logging/json-logger';
import { REALTIME_CHANNEL } from '../common/events/events.service';

interface SocketUser {
  id: string;
  email: string;
}

@WebSocketGateway({
  namespace: '/ws',
  cors: { origin: true, credentials: true },
  transports: ['websocket', 'polling'],
})
export class RealtimeGateway
  implements OnGatewayConnection, OnGatewayDisconnect, OnModuleInit, OnModuleDestroy
{
  @WebSocketServer() server: Server;
  private readonly logger = new JsonLogger();

  constructor(
    private readonly jwt: JwtService,
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
  ) {}

  async onModuleInit(): Promise<void> {
    // Redis adapter: события, опубликованные любым инстансом, доходят до всех сокетов.
    // Отдельные duplicate-клиенты, чтобы не конфликтовать с каналом доменных событий.
    const adapterPub = this.redis.client.duplicate();
    const adapterSub = this.redis.client.duplicate();
    // Для namespace-гейтвея @WebSocketServer() отдаёт Namespace, у которого
    // адаптер ставится на корневой io-сервер (namespace.server).
    const io = ((this.server as unknown as { server?: unknown }).server ?? this.server) as {
      adapter: (adapter: unknown) => void;
    };
    io.adapter(createAdapter(adapterPub, adapterSub));
    await this.redis.subscriber.subscribe(REALTIME_CHANNEL);
    this.redis.subscriber.on('message', (channel: string, raw: string) => {
      if (channel !== REALTIME_CHANNEL) return;
      try {
        const event = JSON.parse(raw) as {
          type: string;
          orgId: string;
          projectId?: string | null;
          taskId?: string | null;
          targetUserId?: string | null;
          payload: unknown;
          actorId?: string | null;
          ts: string;
        };
        const body = {
          type: event.type,
          orgId: event.orgId,
          projectId: event.projectId ?? null,
          taskId: event.taskId ?? null,
          actorId: event.actorId ?? null,
          payload: event.payload,
          ts: event.ts,
        };
        if (event.targetUserId) {
          this.server.to(`user:${event.targetUserId}`).emit('event', body);
          return;
        }
        if (event.projectId) this.server.to(`project:${event.projectId}`).emit('event', body);
        this.server.to(`org:${event.orgId}`).emit('event', body);
      } catch {
        /* некорректное сообщение игнорируем */
      }
    });
  }

  async onModuleDestroy(): Promise<void> {
    // Гейтвей может уничтожаться раньше Redis-сервиса (порядок хуков),
    // поэтому не полагаемся на то, что клиент ещё жив.
    await this.redis?.subscriber?.unsubscribe(REALTIME_CHANNEL).catch(() => undefined);
  }

  async handleConnection(socket: Socket): Promise<void> {
    try {
      const token =
        (socket.handshake.auth?.token as string | undefined) ??
        (socket.handshake.query?.token as string | undefined) ??
        (socket.handshake.headers.authorization?.startsWith('Bearer ')
          ? socket.handshake.headers.authorization.slice(7)
          : undefined);
      if (!token) throw new Error('missing token');

      const payload = await this.jwt.verifyAsync<{ sub: string; email: string; sid: string; typ: string }>(
        token,
        { secret: process.env.JWT_ACCESS_SECRET },
      );
      if (payload.typ !== 'access') throw new Error('wrong token type');

      const user: SocketUser = { id: payload.sub, email: payload.email };
      socket.data.user = user;
      await socket.join(`user:${user.id}`);
      this.logger.debug(`Socket ${socket.id} connected as ${user.email}`, 'RealtimeGateway');
    } catch {
      socket.emit('unauthorized', { message: 'Invalid or missing access token' });
      socket.disconnect(true);
    }
  }

  handleDisconnect(socket: Socket): void {
    const user = socket.data.user as SocketUser | undefined;
    if (user) this.logger.debug(`Socket ${socket.id} disconnected`, 'RealtimeGateway');
  }

  /** Клиент подписывается на проект; членство проверяется на сервере. */
  @SubscribeMessage('join:project')
  async joinProject(
    @ConnectedSocket() socket: Socket,
    @MessageBody() body: { projectId?: string },
  ): Promise<{ ok: boolean }> {
    const user = socket.data.user as SocketUser | undefined;
    if (!user || !body?.projectId) return { ok: false };

    const project = await this.prisma.project.findUnique({
      where: { id: body.projectId },
      select: { id: true, orgId: true },
    });
    if (!project) return { ok: false };
    const membership = await this.prisma.orgMember.findUnique({
      where: { orgId_userId: { orgId: project.orgId, userId: user.id } },
      select: { role: true },
    });
    if (!membership) return { ok: false };

    await socket.join(`project:${project.id}`);
    await socket.join(`org:${project.orgId}`);
    return { ok: true };
  }

  @SubscribeMessage('leave:project')
  async leaveProject(
    @ConnectedSocket() socket: Socket,
    @MessageBody() body: { projectId?: string },
  ): Promise<{ ok: boolean }> {
    if (body?.projectId) await socket.leave(`project:${body.projectId}`);
    return { ok: true };
  }
}
