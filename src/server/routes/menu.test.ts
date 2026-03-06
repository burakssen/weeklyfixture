import assert from 'node:assert/strict';
import test from 'node:test';
import type { FixturesResponse } from '../../shared/api';
import { createMenu } from './menu.ts';
import type { FixtureStore } from '../core/fixtures.ts';

class MemoryStore implements FixtureStore {
  private readonly values = new Map<string, string>();

  async get(key: string): Promise<string | undefined> {
    return this.values.get(key);
  }

  async mGet(keys: string[]): Promise<(string | null)[]> {
    return keys.map((key) => this.values.get(key) ?? null);
  }

  async mSet(keyValues: { [key: string]: string }): Promise<void> {
    for (const [key, value] of Object.entries(keyValues)) {
      this.values.set(key, value);
    }
  }

  async set(key: string, value: string): Promise<string> {
    this.values.set(key, value);
    return 'OK';
  }
}

function createFixturesResponse(): FixturesResponse {
  return {
    fixtures: [
      {
        id: 'fixture-1',
        week: 26,
        date: '2026-03-14',
        time: '18:00:00',
        homeTeam: 'Galatasaray',
        awayTeam: 'Fenerbahce',
        venue: 'Ali Sami Yen',
        status: 'scheduled',
      },
    ],
    week: '26',
    season: '2025-2026',
    cachedAt: '2026-03-09T06:00:00.000Z',
    availableWeeks: ['26'],
    source: 'redis',
    isStale: false,
  };
}

void test('manual sync menu action shows a fixture sync success toast', async () => {
  const menu = createMenu({
    store: new MemoryStore(),
    syncWeeklyFixturesFn: async () => createFixturesResponse(),
  });

  const response = await menu.request('http://localhost/sync-fixtures', {
    method: 'POST',
  });
  const payload = await response.json();

  assert.equal(response.status, 200);
  assert.deepEqual(payload, {
    showToast: 'Fixtures synced for week 26.',
  });
});

void test('manual sync menu action shows an error toast when syncing fails', async () => {
  const menu = createMenu({
    store: new MemoryStore(),
    syncWeeklyFixturesFn: async () => {
      throw new Error('permission denied');
    },
  });

  const response = await menu.request('http://localhost/sync-fixtures', {
    method: 'POST',
  });
  const payload = await response.json();

  assert.equal(response.status, 500);
  assert.deepEqual(payload, {
    showToast: 'Unable to sync fixtures right now.',
  });
});
