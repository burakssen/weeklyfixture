import type { RedisClient } from '@devvit/web/server';
import type {
  CacheMetadata,
  CacheSource,
  Fixture,
  FixturesResponse,
  StoredFixturesWeek,
  SyncStatus,
} from '../../shared/api';

type SportsDbEvent = Record<string, unknown>;

export type FixtureStore = Pick<RedisClient, 'get' | 'mGet' | 'mSet' | 'set'>;

export type CachedFixturesLookup =
  | {
      status: 'ready';
      data: FixturesResponse;
    }
  | {
      status: 'empty';
      message: string;
    };

const LEAGUE_ID = '4339';
const SPORTS_DB_BASE_URL = 'https://thesportsdb.com/api/v1/json/3';
const DEFAULT_WEEK_KEY = 'superlig:meta:default-week';
const AVAILABLE_WEEKS_KEY = 'superlig:meta:available-weeks';
const LAST_SYNC_AT_KEY = 'superlig:meta:last-sync-at';
const LAST_SYNC_STATUS_KEY = 'superlig:meta:last-sync-status';

export const DEFAULT_SEASON = '2025-2026';

function buildWeekCacheKey(season: string, week: string): string {
  return `superlig:season:${season}:week:${week}`;
}

function readString(value: unknown): string | undefined {
  if (typeof value === 'string' && value.trim() !== '') {
    return value;
  }

  if (typeof value === 'number' && Number.isFinite(value)) {
    return String(value);
  }

  return undefined;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function isFixtureStatus(value: unknown): value is Fixture['status'] {
  return value === 'live' || value === 'finished' || value === 'scheduled';
}

function isFixture(value: unknown): value is Fixture {
  return (
    isRecord(value) &&
    typeof value['id'] === 'string' &&
    typeof value['week'] === 'number' &&
    typeof value['date'] === 'string' &&
    typeof value['time'] === 'string' &&
    typeof value['homeTeam'] === 'string' &&
    typeof value['awayTeam'] === 'string' &&
    typeof value['venue'] === 'string' &&
    isFixtureStatus(value['status'])
  );
}

function isStoredFixturesWeek(value: unknown): value is StoredFixturesWeek {
  return (
    isRecord(value) &&
    typeof value['week'] === 'string' &&
    typeof value['season'] === 'string' &&
    (typeof value['cachedAt'] === 'string' || value['cachedAt'] === null) &&
    Array.isArray(value['fixtures']) &&
    value['fixtures'].every(isFixture)
  );
}

function parseStoredFixturesWeek(raw: string | undefined): StoredFixturesWeek | null {
  if (!raw) {
    return null;
  }

  try {
    const parsed: unknown = JSON.parse(raw);
    return isStoredFixturesWeek(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

function parseAvailableWeeks(raw: string | null | undefined): string[] {
  if (!raw) {
    return [];
  }

  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) {
      return [];
    }

    return sortWeeks(
      parsed.flatMap((value) => {
        const week = readString(value);
        return week ? [week] : [];
      })
    );
  } catch {
    return [];
  }
}

function parseSyncStatus(raw: string | null | undefined): SyncStatus {
  if (raw === 'success' || raw === 'failed') {
    return raw;
  }

  return 'never';
}

function normalizeStatus(event: SportsDbEvent): Fixture['status'] {
  const status = (readString(event['strStatus']) ?? '').toLowerCase();
  if (status.includes('in play') || status.includes('live')) {
    return 'live';
  }

  if (status.includes('match finished') || status.includes('finished') || status.includes('ft')) {
    return 'finished';
  }

  return 'scheduled';
}

function normalizeFixture(event: SportsDbEvent, week: number): Fixture {
  const homeTeam = readString(event['strHomeTeam']) ?? 'Unknown';
  const awayTeam = readString(event['strAwayTeam']) ?? 'Unknown';

  return {
    id: readString(event['idEvent']) ?? `${week}-${homeTeam}-${awayTeam}`,
    week,
    date: readString(event['dateEvent']) ?? '',
    time: readString(event['strTime']) ?? readString(event['strTimeLocal']) ?? 'TBD',
    homeTeam,
    awayTeam,
    venue: readString(event['strVenue']) ?? 'Venue TBC',
    status: normalizeStatus(event),
  };
}

function extractEvents(payload: unknown): SportsDbEvent[] {
  if (!isRecord(payload)) {
    return [];
  }

  const events = payload['events'];
  return Array.isArray(events) ? events.filter(isRecord) : [];
}

function extractRound(events: SportsDbEvent[]): string | null {
  const firstEvent = events[0];
  if (!firstEvent) {
    return null;
  }

  return readString(firstEvent['intRound']) ?? null;
}

function sortWeeks(weeks: string[]): string[] {
  const deduped = new Set<string>();

  for (const week of weeks) {
    if (week.trim() !== '') {
      deduped.add(week);
    }
  }

  return Array.from(deduped).sort((left, right) => Number(left) - Number(right));
}

function getSource(isStale: boolean): CacheSource {
  return isStale ? 'redis-stale' : 'redis';
}

async function fetchSportsDbEvents(
  fetchImpl: typeof fetch,
  endpoint: string,
  query: Record<string, string>
): Promise<SportsDbEvent[]> {
  const response = await fetchImpl(buildSportsDbUrl(endpoint, query));

  if (!response.ok) {
    throw new Error(`SportsDB request failed with status ${response.status}`);
  }

  const payload: unknown = await response.json();
  return extractEvents(payload);
}

async function inferCurrentWeek(fetchImpl: typeof fetch): Promise<string> {
  const nextEvents = await fetchSportsDbEvents(fetchImpl, 'eventsnextleague.php', {
    id: LEAGUE_ID,
  });
  const nextRound = extractRound(nextEvents);

  if (nextRound) {
    return nextRound;
  }

  const lastEvents = await fetchSportsDbEvents(fetchImpl, 'eventslastleague.php', {
    id: LEAGUE_ID,
  });
  const lastRound = extractRound(lastEvents);

  if (lastRound) {
    return lastRound;
  }

  throw new Error('Unable to infer a matchweek from SportsDB.');
}

async function readAvailableWeeks(store: FixtureStore): Promise<string[]> {
  const rawWeeks = await store.get(AVAILABLE_WEEKS_KEY);
  return parseAvailableWeeks(rawWeeks);
}

export function buildSportsDbUrl(
  endpoint: string,
  query: Record<string, string>
): URL {
  const url = new URL(`${SPORTS_DB_BASE_URL}/${endpoint}`);

  for (const [key, value] of Object.entries(query)) {
    url.searchParams.set(key, value);
  }

  return url;
}

export async function readCacheMetadata(store: FixtureStore): Promise<CacheMetadata> {
  const [currentWeekRaw, availableWeeksRaw, cachedAtRaw, lastSyncStatusRaw] = await store.mGet([
    DEFAULT_WEEK_KEY,
    AVAILABLE_WEEKS_KEY,
    LAST_SYNC_AT_KEY,
    LAST_SYNC_STATUS_KEY,
  ]);

  const availableWeeks = parseAvailableWeeks(availableWeeksRaw);
  const currentWeek = currentWeekRaw ?? availableWeeks.at(-1) ?? '';
  const lastSyncStatus = parseSyncStatus(lastSyncStatusRaw);
  const cachedAt = cachedAtRaw ?? null;
  const isStale = availableWeeks.length > 0 && lastSyncStatus === 'failed';

  return {
    currentWeek,
    availableWeeks,
    cachedAt,
    lastSyncStatus,
    isStale,
    source: getSource(isStale),
  };
}

export async function syncWeeklyFixtures({
  store,
  fetchImpl = fetch,
  season = DEFAULT_SEASON,
  now = new Date(),
}: {
  store: FixtureStore;
  fetchImpl?: typeof fetch;
  season?: string;
  now?: Date;
}): Promise<FixturesResponse> {
  const timestamp = now.toISOString();

  try {
    const week = await inferCurrentWeek(fetchImpl);
    const events = await fetchSportsDbEvents(fetchImpl, 'eventsround.php', {
      id: LEAGUE_ID,
      r: week,
      s: season,
    });

    if (events.length === 0) {
      throw new Error(`No fixtures returned for week ${week}.`);
    }

    const snapshot: StoredFixturesWeek = {
      fixtures: events.map((event) => normalizeFixture(event, Number(week))),
      week,
      season,
      cachedAt: timestamp,
    };
    const availableWeeks = sortWeeks([...(await readAvailableWeeks(store)), week]);

    await store.mSet({
      [buildWeekCacheKey(season, week)]: JSON.stringify(snapshot),
      [DEFAULT_WEEK_KEY]: week,
      [AVAILABLE_WEEKS_KEY]: JSON.stringify(availableWeeks),
      [LAST_SYNC_AT_KEY]: timestamp,
      [LAST_SYNC_STATUS_KEY]: 'success',
    });

    return {
      ...snapshot,
      availableWeeks,
      source: 'redis',
      isStale: false,
    };
  } catch (error) {
    await store.mSet({
      [LAST_SYNC_AT_KEY]: timestamp,
      [LAST_SYNC_STATUS_KEY]: 'failed',
    });

    throw error;
  }
}

export function getFixtureSyncErrorMessage(error: unknown): string {
  if (
    error instanceof Error &&
    error.message.includes('HTTP request to domain: thesportsdb.com is not allowed')
  ) {
    return 'Sync is blocked until thesportsdb.com is approved in Reddit Developer Settings.';
  }

  return 'Unable to sync fixtures right now.';
}

export async function readFixturesFromCache({
  store,
  season = DEFAULT_SEASON,
  requestedWeek,
}: {
  store: FixtureStore;
  season?: string;
  requestedWeek?: string;
}): Promise<CachedFixturesLookup> {
  const metadata = await readCacheMetadata(store);
  const week = requestedWeek ?? metadata.currentWeek;

  if (!week) {
    return {
      status: 'empty',
      message: 'Fixtures are not available yet. The first weekly update has not completed.',
    };
  }

  const snapshot = parseStoredFixturesWeek(await store.get(buildWeekCacheKey(season, week)));
  if (!snapshot) {
    return {
      status: 'empty',
      message: `Fixtures for week ${week} are not available yet.`,
    };
  }

  return {
    status: 'ready',
    data: {
      ...snapshot,
      availableWeeks: metadata.availableWeeks,
      source: metadata.source,
      isStale: metadata.isStale,
    },
  };
}
