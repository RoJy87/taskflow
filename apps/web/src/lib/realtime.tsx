import { createContext, useContext, useEffect, useRef } from 'react';
import { io, Socket } from 'socket.io-client';
import { useQueryClient } from '@tanstack/react-query';
import { tokenStore } from './api';
import { useAuth } from './auth';

export interface RealtimeEvent {
  type: string;
  orgId: string;
  projectId: string | null;
  taskId: string | null;
  actorId: string | null;
  payload: Record<string, unknown>;
  ts: string;
}

type Listener = (event: RealtimeEvent) => void;

interface RealtimeContextValue {
  subscribe: (listener: Listener) => () => void;
  joinProject: (projectId: string) => void;
}

const RealtimeContext = createContext<RealtimeContextValue>({ subscribe: () => () => undefined, joinProject: () => undefined });

export function RealtimeProvider({ children }: { children: React.ReactNode }) {
  const { status } = useAuth();
  const socketRef = useRef<Socket | null>(null);
  const listeners = useRef(new Set<Listener>());
  const projects = useRef(new Set<string>());
  const queryClient = useQueryClient();
  const pending = useRef<Set<string>>(new Set());
  const timer = useRef<number | null>(null);

  useEffect(() => {
    if (status !== 'authenticated') return;

    const socket = io('/ws', {
      auth: { token: tokenStore.get() },
      transports: ['websocket', 'polling'],
      reconnectionDelay: 1000,
      reconnectionDelayMax: 10000,
    });
    socketRef.current = socket;

    // Повторно подписываемся на комнаты после реконнекта
    socket.on('connect', () => {
      for (const projectId of projects.current) socket.emit('join:project', { projectId });
    });

    const scheduleInvalidation = (event: RealtimeEvent) => {
      if (event.taskId) pending.current.add(event.taskId);
      if (timer.current) window.clearTimeout(timer.current);
      timer.current = window.setTimeout(() => {
        for (const taskId of pending.current) {
          void queryClient.invalidateQueries({ queryKey: ['task', taskId] });
          void queryClient.invalidateQueries({ queryKey: ['comments', taskId] });
          void queryClient.invalidateQueries({ queryKey: ['activities', taskId] });
        }
        pending.current.clear();
        void queryClient.invalidateQueries({ queryKey: ['tasks'] });
        void queryClient.invalidateQueries({ queryKey: ['board'] });
        void queryClient.invalidateQueries({ queryKey: ['sprints'] });
        void queryClient.invalidateQueries({ queryKey: ['backlog'] });
        void queryClient.invalidateQueries({ queryKey: ['search'] });
        if (event.type === 'notification.created') {
          void queryClient.invalidateQueries({ queryKey: ['notifications'] });
          void queryClient.invalidateQueries({ queryKey: ['unread-count'] });
        }
      }, 250);
    };

    socket.on('event', (event: RealtimeEvent) => {
      for (const listener of listeners.current) listener(event);
      scheduleInvalidation(event);
    });

    return () => {
      socket.disconnect();
      socketRef.current = null;
      if (timer.current) window.clearTimeout(timer.current);
    };
  }, [status, queryClient]);

  const value: RealtimeContextValue = {
    subscribe: (listener) => {
      listeners.current.add(listener);
      return () => {
        listeners.current.delete(listener);
      };
    },
    joinProject: (projectId) => {
      projects.current.add(projectId);
      socketRef.current?.emit('join:project', { projectId });
    },
  };

  return <RealtimeContext.Provider value={value}>{children}</RealtimeContext.Provider>;
}

export function useRealtime(): RealtimeContextValue {
  return useContext(RealtimeContext);
}

export function useProjectRealtime(projectId: string | undefined, onEvent?: (event: RealtimeEvent) => void): void {
  const { subscribe, joinProject } = useRealtime();

  useEffect(() => {
    if (!projectId) return;
    joinProject(projectId);
    const unsubscribe = subscribe((event) => {
      if (event.projectId === projectId) onEvent?.(event);
    });
    return unsubscribe;
  }, [projectId]);
}
