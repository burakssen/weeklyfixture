import { Hono } from 'hono';
import { context, redis, reddit } from '@devvit/web/server';
import type {
  ApiErrorResponse,
  DecrementResponse,
  IncrementResponse,
  InitResponse,
  SyncFixturesResponse,
} from '../../shared/api';
import {
  DEFAULT_SEASON,
  getFixtureSyncErrorMessage,
  readCacheMetadata,
  readFixturesFromCache,
  syncWeeklyFixtures,
  type FixtureStore,
} from '../core/fixtures';

type ApiStore = FixtureStore & Pick<typeof redis, 'incrBy'>;
type RedditApi = Pick<typeof reddit, 'getCurrentUsername' | 'getModerators'>;

type ApiDependencies = {
  postId?: string;
  redditClient?: RedditApi;
  season?: string;
  store?: ApiStore;
  subredditName?: string;
};

async function isModeratorForSubreddit({
  redditClient,
  subredditName,
  username,
}: {
  redditClient: RedditApi;
  subredditName?: string;
  username?: string;
}): Promise<boolean> {
  if (!subredditName || !username) {
    return false;
  }

  const moderators = await redditClient
    .getModerators({
      subredditName,
      username,
      limit: 1,
      pageSize: 1,
    })
    .all();

  return moderators.length > 0;
}

export function createApi({
  postId,
  redditClient = reddit,
  season = DEFAULT_SEASON,
  store = redis,
  subredditName,
}: ApiDependencies = {}) {
  const api = new Hono();

  api.get('/init', async (c) => {
    const resolvedPostId = postId ?? context.postId;
    const resolvedSubredditName = subredditName ?? context.subredditName;

    if (!resolvedPostId) {
      return c.json<ApiErrorResponse>(
        {
          status: 'error',
          code: 'INIT_UNAVAILABLE',
          message: 'postId is required but missing from context.',
        },
        400
      );
    }

    try {
      const [count, username, metadata] = await Promise.all([
        store.get('count'),
        redditClient.getCurrentUsername(),
        readCacheMetadata(store),
      ]);
      const isModerator = await isModeratorForSubreddit({
        redditClient,
        subredditName: resolvedSubredditName,
        username,
      });

      return c.json<InitResponse>({
        type: 'init',
        postId: resolvedPostId,
        count: count ? Number.parseInt(count, 10) : 0,
        username: username ?? 'anonymous',
        isModerator,
        currentWeek: metadata.currentWeek,
        availableWeeks: metadata.availableWeeks,
        cachedAt: metadata.cachedAt,
        isStale: metadata.isStale,
      });
    } catch (error) {
      console.error(`API init failed for post ${resolvedPostId}:`, error);
      return c.json<ApiErrorResponse>(
        {
          status: 'error',
          code: 'INIT_UNAVAILABLE',
          message: 'Unable to load fixture availability right now.',
        },
        500
      );
    }
  });

  api.get('/fixtures', async (c) => {
    const requestedWeek = c.req.query('week') ?? undefined;

    try {
      const cachedFixtures = await readFixturesFromCache({
        store,
        season,
        requestedWeek,
      });

      if (cachedFixtures.status === 'empty') {
        return c.json<ApiErrorResponse>(
          {
            status: 'error',
            code: requestedWeek ? 'FIXTURE_CACHE_MISS' : 'FIXTURE_CACHE_EMPTY',
            message: cachedFixtures.message,
          },
          404
        );
      }

      return c.json(cachedFixtures.data);
    } catch (error) {
      console.error('Failed to read stored fixtures:', error);
      return c.json<ApiErrorResponse>(
        {
          status: 'error',
          code: 'FIXTURE_CACHE_EMPTY',
          message: 'Unable to load fixtures right now.',
        },
        500
      );
    }
  });

  api.post('/sync', async (c) => {
    const resolvedSubredditName = subredditName ?? context.subredditName;

    try {
      const username = await redditClient.getCurrentUsername();
      const isModerator = await isModeratorForSubreddit({
        redditClient,
        subredditName: resolvedSubredditName,
        username,
      });

      if (!isModerator) {
        return c.json<ApiErrorResponse>(
          {
            status: 'error',
            code: 'FORBIDDEN',
            message: 'Only moderators can sync fixtures manually.',
          },
          403
        );
      }

      const result = await syncWeeklyFixtures({
        store,
        season,
      });

      return c.json<SyncFixturesResponse>({
        type: 'sync',
        week: result.week,
      });
    } catch (error) {
      console.error('Manual fixture sync failed:', error);
      return c.json<ApiErrorResponse>(
        {
          status: 'error',
          code: 'SYNC_FAILED',
          message: getFixtureSyncErrorMessage(error),
        },
        500
      );
    }
  });

  api.post('/increment', async (c) => {
    const resolvedPostId = postId ?? context.postId;

    if (!resolvedPostId) {
      return c.json<ApiErrorResponse>(
        {
          status: 'error',
          code: 'INIT_UNAVAILABLE',
          message: 'postId is required.',
        },
        400
      );
    }

    const count = await store.incrBy('count', 1);
    return c.json<IncrementResponse>({
      count,
      postId: resolvedPostId,
      type: 'increment',
    });
  });

  api.post('/decrement', async (c) => {
    const resolvedPostId = postId ?? context.postId;

    if (!resolvedPostId) {
      return c.json<ApiErrorResponse>(
        {
          status: 'error',
          code: 'INIT_UNAVAILABLE',
          message: 'postId is required.',
        },
        400
      );
    }

    const count = await store.incrBy('count', -1);
    return c.json<DecrementResponse>({
      count,
      postId: resolvedPostId,
      type: 'decrement',
    });
  });

  return api;
}

export const api = createApi();
