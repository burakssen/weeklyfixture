import { Hono } from 'hono';
import type { UiResponse } from '@devvit/web/shared';
import { context, redis } from '@devvit/web/server';
import {
  DEFAULT_SEASON,
  getFixtureSyncErrorMessage,
  syncWeeklyFixtures,
  type FixtureStore,
} from '../core/fixtures.ts';
import { createPost } from '../core/post.ts';

type MenuDependencies = {
  createPostFn?: typeof createPost;
  season?: string;
  store?: FixtureStore;
  subredditName?: string;
  syncWeeklyFixturesFn?: typeof syncWeeklyFixtures;
};

export function createMenu({
  createPostFn = createPost,
  season = DEFAULT_SEASON,
  store = redis,
  subredditName,
  syncWeeklyFixturesFn = syncWeeklyFixtures,
}: MenuDependencies = {}) {
  const menu = new Hono();

  menu.post('/post-create', async (c) => {
    try {
      const post = await createPostFn();
      const resolvedSubredditName = subredditName ?? context.subredditName;

      return c.json<UiResponse>(
        {
          navigateTo: `https://reddit.com/r/${resolvedSubredditName}/comments/${post.id}`,
        },
        200
      );
    } catch (error) {
      console.error(`Error creating post: ${error}`);
      return c.json<UiResponse>(
        {
          showToast: 'Failed to create post',
        },
        400
      );
    }
  });

  menu.post('/sync-fixtures', async (c) => {
    try {
      const result = await syncWeeklyFixturesFn({
        store,
        season,
      });

      return c.json<UiResponse>(
        {
          showToast: `Fixtures synced for week ${result.week}.`,
        },
        200
      );
    } catch (error) {
      console.error('Manual fixture sync failed:', error);
      return c.json<UiResponse>(
        {
          showToast: getFixtureSyncErrorMessage(error),
        },
        500
      );
    }
  });

  return menu;
}

export const menu = createMenu();
