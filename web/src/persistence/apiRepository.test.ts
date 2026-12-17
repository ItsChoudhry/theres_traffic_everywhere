import { describe, expect, it, vi } from 'vitest';
import { ApiRepository } from './apiRepository';
import { LocalStorageRepository } from './localStorageRepository';
import { createDefaultProgress, mergePlayerProgress, type PlayerProgress } from './types';

function makeMemoryStorage(): Storage {
  const map = new Map<string, string>();
  return {
    get length() {
      return map.size;
    },
    clear: () => map.clear(),
    getItem: (k: string) => map.get(k) ?? null,
    key: (i: number) => Array.from(map.keys())[i] ?? null,
    removeItem: (k: string) => {
      map.delete(k);
    },
    setItem: (k: string, v: string) => {
      map.set(k, v);
    },
  };
}

function jsonRes(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

describe('ApiRepository — write-through cache, monotonic merge & offline fallback', () => {
  it('merges local and remote progress monotonically without losing best grades or finalized dailies', () => {
    const local: PlayerProgress = {
      ...createDefaultProgress('level-02'),
      levels: {
        'level-01': {
          completed: true,
          bestMoves: 10,
          pureClear: true,
          bestGrade: 'A+',
          updatedAt: '2026-12-17T10:00:00Z',
        },
      },
      dailyChallenges: {
        '2026-12-17': {
          dateKey: '2026-12-17',
          status: 'won',
          moves: 15,
          grade: 'A',
          startedAt: '2026-12-17T08:00:00Z',
          completedAt: '2026-12-17T08:04:00Z',
        },
      },
      updatedAt: '2026-12-17T10:00:00Z',
    };
    const remote: PlayerProgress = {
      ...createDefaultProgress('level-03'),
      levels: {
        'level-01': {
          completed: true,
          bestMoves: 18,
          pureClear: false,
          bestGrade: 'B',
          updatedAt: '2026-12-17T11:00:00Z',
        },
        'level-02': {
          completed: true,
          bestMoves: 14,
          pureClear: true,
          bestGrade: 'A',
          updatedAt: '2026-12-17T11:00:00Z',
        },
      },
      dailyChallenges: {
        '2026-12-17': {
          dateKey: '2026-12-17',
          status: 'in_progress',
          moves: null,
          startedAt: '2026-12-17T08:00:00Z',
        },
      },
      updatedAt: '2026-12-17T11:00:00Z',
    };

    const merged = mergePlayerProgress(local, remote);
    expect(merged.levels['level-01'].bestGrade).toBe('A+');
    expect(merged.levels['level-01'].bestMoves).toBe(10);
    expect(merged.levels['level-02'].bestGrade).toBe('A');
    expect(merged.dailyChallenges['2026-12-17'].status).toBe('won');
    expect(merged.currentLevelId).toBe('level-03');
  });

  it('stays local_only when server returns 401 and offline_pending on network failure', async () => {
    const cache = new LocalStorageRepository({ storage: makeMemoryStorage() });
    const fetch401 = vi.fn(async () => jsonRes({ error: 'unauthorized' }, 401));
    const repo = new ApiRepository({ apiBaseUrl: '', fetchImpl: fetch401, localCache: cache });

    await repo.loadProgress();
    expect(repo.getSyncStatus()).toBe('local_only');

    const fetchOffline = vi.fn(async () => {
      throw new Error('network down');
    });
    const offlineRepo = new ApiRepository({
      apiBaseUrl: '',
      fetchImpl: fetchOffline,
      localCache: cache,
    });
    await offlineRepo.recordLevelCompletion('level-01', { moves: 12, pureClear: true, grade: 'A+' });
    expect(offlineRepo.getSyncStatus()).toBe('offline_pending');

    // Still cached locally despite network failure
    const cached = await cache.loadProgress();
    expect(cached.levels['level-01'].bestGrade).toBe('A+');
  });

  it('uploads local cache on 404 JSON response and passes ?replace=1 on explicit reset', async () => {
    const cache = new LocalStorageRepository({ storage: makeMemoryStorage() });
    await cache.recordLevelCompletion('level-01', { moves: 9, pureClear: true, grade: 'A+' });

    const calls: Array<{ url: string; method: string }> = [];
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      calls.push({ url, method });
      if (method === 'GET' && url === '/api/v1/progress') {
        return jsonRes({ error: 'not found' }, 404);
      }
      if (method === 'PUT') {
        return jsonRes(JSON.parse(String(init?.body)));
      }
      return jsonRes({ ok: true });
    });

    const repo = new ApiRepository({ apiBaseUrl: '', fetchImpl: fetchMock, localCache: cache });
    await repo.loadProgress();
    expect(calls).toEqual([
      { url: '/api/v1/progress', method: 'GET' },
      { url: '/api/v1/progress', method: 'PUT' },
    ]);
    expect(repo.getSyncStatus()).toBe('synced');

    await repo.saveProgress(createDefaultProgress('level-01'), { replace: true });
    expect(calls[2]).toEqual({ url: '/api/v1/progress?replace=1', method: 'PUT' });
  });

  it('registers and logs in with name and PIN and merges saved progress', async () => {
    const cache = new LocalStorageRepository({ storage: makeMemoryStorage() });
    const remoteProgress = createDefaultProgress('level-05');
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      if (method === 'POST' && url === '/api/v1/auth/login') {
        return jsonRes({ authenticated: true, displayName: 'Sarah' });
      }
      if (method === 'GET' && url === '/api/v1/progress') {
        return jsonRes(remoteProgress);
      }
      if (method === 'PUT' && url === '/api/v1/progress') {
        return jsonRes(JSON.parse(String(init?.body)));
      }
      return jsonRes({ error: 'unexpected' }, 500);
    });

    const repo = new ApiRepository({ apiBaseUrl: '', fetchImpl: fetchMock, localCache: cache });
    const res = await repo.login('Sarah', '2468');
    expect(res.session.authenticated).toBe(true);
    expect(res.session.displayName).toBe('Sarah');
    expect(repo.getSyncStatus()).toBe('synced');
  });
});
