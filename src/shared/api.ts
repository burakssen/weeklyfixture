export type CacheSource = 'redis' | 'redis-stale';

export type SyncStatus = 'success' | 'failed' | 'never';

export type ApiErrorCode =
  | 'FIXTURE_CACHE_EMPTY'
  | 'FIXTURE_CACHE_MISS'
  | 'FORBIDDEN'
  | 'INIT_UNAVAILABLE'
  | 'SYNC_FAILED';

export type ApiErrorResponse = {
  status: 'error';
  code: ApiErrorCode;
  message: string;
};

export type InitResponse = {
  type: 'init';
  postId: string;
  count: number;
  username: string;
  isModerator: boolean;
  currentWeek: string;
  availableWeeks: string[];
  cachedAt: string | null;
  isStale: boolean;
};

export type SyncFixturesResponse = {
  type: 'sync';
  week: string;
};

export type IncrementResponse = {
  type: 'increment';
  postId: string;
  count: number;
};

export type DecrementResponse = {
  type: 'decrement';
  postId: string;
  count: number;
};

export type Fixture = {
  id: string;
  week: number;
  date: string;
  time: string;
  homeTeam: string;
  awayTeam: string;
  venue: string;
  status: 'live' | 'finished' | 'scheduled';
};

export type StoredFixturesWeek = {
  fixtures: Fixture[];
  week: string;
  season: string;
  cachedAt: string | null;
};

export type FixturesResponse = StoredFixturesWeek & {
  availableWeeks: string[];
  source: CacheSource;
  isStale: boolean;
};

export type CacheMetadata = {
  currentWeek: string;
  availableWeeks: string[];
  cachedAt: string | null;
  lastSyncStatus: SyncStatus;
  isStale: boolean;
  source: CacheSource;
};
