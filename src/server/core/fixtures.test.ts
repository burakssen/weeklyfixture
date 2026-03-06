import assert from 'node:assert/strict';
import test from 'node:test';
import {
  DEFAULT_SEASON,
  buildSportsDbUrl,
  readCacheMetadata,
  readFixturesFromCache,
  syncWeeklyFixtures,
  type FixtureStore,
} from './fixtures.ts';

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

function createSportsDbFetch({
  nextRound = '26',
  roundFixtures = [
    {
      idEvent: 'fixture-1',
      intRound: '26',
      dateEvent: '2026-03-14',
      strTime: '18:00:00',
      strHomeTeam: 'Galatasaray',
      strAwayTeam: 'Fenerbahce',
      strVenue: 'Ali Sami Yen',
      strStatus: 'Scheduled',
    },
  ],
}: {
  nextRound?: string;
  roundFixtures?: Record<string, unknown>[];
}): typeof fetch {
  const fetchImpl: typeof fetch = async (input, init) => {
    void init;

    const requestUrl =
      input instanceof Request ? new URL(input.url) : new URL(input.toString());
    const endpoint = requestUrl.pathname.split('/').at(-1);

    if (endpoint === 'eventsnextleague.php') {
      return new Response(JSON.stringify({ events: [{ intRound: nextRound }] }), {
        status: 200,
      });
    }

    if (endpoint === 'eventslastleague.php') {
      return new Response(JSON.stringify({ events: [{ intRound: '25' }] }), {
        status: 200,
      });
    }

    if (endpoint === 'eventsround.php') {
      return new Response(JSON.stringify({ events: roundFixtures }), { status: 200 });
    }

    return new Response(JSON.stringify({ events: [] }), { status: 404 });
  };

  return fetchImpl;
}

void test('syncWeeklyFixtures stores a successful weekly snapshot and metadata', async () => {
  const store = new MemoryStore();
  const now = new Date('2026-03-09T06:00:00.000Z');

  const result = await syncWeeklyFixtures({
    store,
    fetchImpl: createSportsDbFetch({}),
    now,
  });

  assert.equal(result.week, '26');
  assert.equal(result.season, DEFAULT_SEASON);
  assert.equal(result.availableWeeks.join(','), '26');
  assert.equal(result.source, 'redis');
  assert.equal(result.isStale, false);
  assert.equal(result.cachedAt, now.toISOString());

  const metadata = await readCacheMetadata(store);
  assert.equal(metadata.currentWeek, '26');
  assert.equal(metadata.availableWeeks.join(','), '26');
  assert.equal(metadata.lastSyncStatus, 'success');
  assert.equal(metadata.cachedAt, now.toISOString());
});

void test('syncWeeklyFixtures keeps the previous snapshot and marks the archive stale on failure', async () => {
  const store = new MemoryStore();

  await syncWeeklyFixtures({
    store,
    fetchImpl: createSportsDbFetch({ nextRound: '26' }),
    now: new Date('2026-03-09T06:00:00.000Z'),
  });

  await assert.rejects(
    syncWeeklyFixtures({
      store,
      fetchImpl: async () => {
        throw new Error('permission denied');
      },
      now: new Date('2026-03-16T06:00:00.000Z'),
    }),
    /permission denied/
  );

  const metadata = await readCacheMetadata(store);
  assert.equal(metadata.lastSyncStatus, 'failed');
  assert.equal(metadata.isStale, true);

  const cachedFixtures = await readFixturesFromCache({
    store,
    season: DEFAULT_SEASON,
    requestedWeek: '26',
  });

  assert.equal(cachedFixtures.status, 'ready');
  if (cachedFixtures.status === 'ready') {
    assert.equal(cachedFixtures.data.source, 'redis-stale');
    assert.equal(cachedFixtures.data.isStale, true);
    assert.equal(cachedFixtures.data.fixtures.length, 1);
  }
});

void test('buildSportsDbUrl uses the bare thesportsdb.com host', () => {
  const url = buildSportsDbUrl('eventsround.php', {
    id: '4339',
    r: '26',
    s: DEFAULT_SEASON,
  });

  assert.equal(url.host, 'thesportsdb.com');
  assert.equal(url.pathname, '/api/v1/json/3/eventsround.php');
});

void test('readFixturesFromCache returns a cache-miss message for unsynced weeks', async () => {
  const store = new MemoryStore();

  await syncWeeklyFixtures({
    store,
    fetchImpl: createSportsDbFetch({ nextRound: '26' }),
    now: new Date('2026-03-09T06:00:00.000Z'),
  });

  const cachedFixtures = await readFixturesFromCache({
    store,
    season: DEFAULT_SEASON,
    requestedWeek: '27',
  });

  assert.equal(cachedFixtures.status, 'empty');
  if (cachedFixtures.status === 'empty') {
    assert.equal(cachedFixtures.message, 'Fixtures for week 27 are not available yet.');
  }
});
