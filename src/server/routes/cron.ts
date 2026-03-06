import { Hono } from 'hono';
import { redis } from '@devvit/web/server';
import type { TaskResponse } from '@devvit/web/server';
import { DEFAULT_SEASON, syncWeeklyFixtures } from '../core/fixtures';

type WeeklySyncTaskRequest = {
  name?: string;
  data?: {
    season?: string;
  };
};

export const cron = new Hono();

cron.post('/weekly-sync', async (c) => {
  const input: WeeklySyncTaskRequest = await c.req.json();
  const season = input.data?.season?.trim() || DEFAULT_SEASON;

  try {
    await syncWeeklyFixtures({
      store: redis,
      season,
    });

    return c.json<TaskResponse>({}, 200);
  } catch (error) {
    console.error('Weekly Super Lig sync failed:', error);
    return c.json<TaskResponse>({}, 500);
  }
});
