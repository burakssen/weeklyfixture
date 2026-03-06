import './index.css';

import { showToast } from '@devvit/web/client';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { createRoot } from 'react-dom/client';
import {
  AlertTriangle,
  CalendarDays,
  Clock3,
  MapPin,
  RefreshCcw,
  Search,
} from 'lucide-react';
import { Badge, Button, Card, CardContent, CardHeader, CardTitle, Input, Select } from './components/ui';
import type {
  ApiErrorResponse,
  Fixture,
  FixturesResponse,
  InitResponse,
  SyncFixturesResponse,
} from '../shared/api';

type GroupedFixtures = Record<string, Fixture[]>;

type FixtureMeta = {
  isStale: boolean;
  season: string;
};

const DEFAULT_SEASON = '2025-2026';

const EMPTY_FIXTURE_META: FixtureMeta = {
  isStale: false,
  season: DEFAULT_SEASON,
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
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
    (value['status'] === 'live' ||
      value['status'] === 'finished' ||
      value['status'] === 'scheduled')
  );
}

function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((item) => typeof item === 'string');
}

function isInitResponse(value: unknown): value is InitResponse {
  return (
    isRecord(value) &&
    value['type'] === 'init' &&
    typeof value['postId'] === 'string' &&
    typeof value['count'] === 'number' &&
    typeof value['username'] === 'string' &&
    typeof value['isModerator'] === 'boolean' &&
    typeof value['currentWeek'] === 'string' &&
    isStringArray(value['availableWeeks']) &&
    (typeof value['cachedAt'] === 'string' || value['cachedAt'] === null) &&
    typeof value['isStale'] === 'boolean'
  );
}

function isFixturesResponse(value: unknown): value is FixturesResponse {
  return (
    isRecord(value) &&
    Array.isArray(value['fixtures']) &&
    value['fixtures'].every(isFixture) &&
    typeof value['week'] === 'string' &&
    typeof value['season'] === 'string' &&
    isStringArray(value['availableWeeks']) &&
    (value['source'] === 'redis' || value['source'] === 'redis-stale') &&
    (typeof value['cachedAt'] === 'string' || value['cachedAt'] === null) &&
    typeof value['isStale'] === 'boolean'
  );
}

function isSyncFixturesResponse(value: unknown): value is SyncFixturesResponse {
  return (
    isRecord(value) &&
    value['type'] === 'sync' &&
    typeof value['week'] === 'string'
  );
}

function isApiErrorResponse(value: unknown): value is ApiErrorResponse {
  return (
    isRecord(value) &&
    value['status'] === 'error' &&
    typeof value['code'] === 'string' &&
    typeof value['message'] === 'string'
  );
}

async function readPayload(response: Response): Promise<unknown> {
  try {
    return await response.json();
  } catch {
    return null;
  }
}

function getErrorMessage(payload: unknown, response: Response): string {
  if (isApiErrorResponse(payload)) {
    return payload.message;
  }

  return `Request failed with status ${response.status}.`;
}

async function fetchInit(): Promise<InitResponse> {
  const response = await fetch('/api/init');
  const payload = await readPayload(response);

  if (!response.ok) {
    throw new Error(getErrorMessage(payload, response));
  }

  if (!isInitResponse(payload)) {
    throw new Error('The app received an invalid init payload.');
  }

  return payload;
}

async function fetchFixturesByWeek(week: string, season?: string): Promise<FixturesResponse> {
  const params = new URLSearchParams({ week });
  if (season) {
    params.set('season', season);
  }

  const response = await fetch(`/api/fixtures?${params.toString()}`);
  const payload = await readPayload(response);

  if (!response.ok) {
    throw new Error(getErrorMessage(payload, response));
  }

  if (!isFixturesResponse(payload)) {
    throw new Error('The app received an invalid fixtures payload.');
  }

  return payload;
}

async function requestManualSync(): Promise<SyncFixturesResponse> {
  const response = await fetch('/api/sync', {
    method: 'POST',
  });
  const payload = await readPayload(response);

  if (!response.ok) {
    throw new Error(getErrorMessage(payload, response));
  }

  if (!isSyncFixturesResponse(payload)) {
    throw new Error('The app received an invalid sync payload.');
  }

  return payload;
}

function formatDate(dateString: string): string {
  if (!dateString) {
    return 'Date TBD';
  }

  try {
    return new Intl.DateTimeFormat('en-GB', {
      weekday: 'short',
      day: '2-digit',
      month: 'short',
      year: 'numeric',
    }).format(new Date(dateString));
  } catch {
    return dateString;
  }
}

function statusLabel(status: Fixture['status']): string {
  if (status === 'live') {
    return 'Live';
  }

  if (status === 'finished') {
    return 'Finished';
  }

  return 'Scheduled';
}

function statusClassName(status: Fixture['status']): string {
  if (status === 'live') {
    return 'wf-live-chip';
  }

  if (status === 'finished') {
    return 'wf-finished-chip';
  }

  return 'wf-chip';
}

function groupFixturesByDate(fixtures: Fixture[]): GroupedFixtures {
  const grouped: GroupedFixtures = {};

  for (const fixture of fixtures) {
    const fixturesOnDate = grouped[fixture.date];

    if (fixturesOnDate) {
      fixturesOnDate.push(fixture);
    } else {
      grouped[fixture.date] = [fixture];
    }
  }

  for (const matchDate of Object.keys(grouped)) {
    const fixturesOnDate = grouped[matchDate];
    if (fixturesOnDate) {
      fixturesOnDate.sort((left, right) => left.time.localeCompare(right.time));
    }
  }

  return grouped;
}

function resolveWeek(currentWeek: string, availableWeeks: string[]): string {
  return currentWeek || availableWeeks.at(-1) || '';
}

export const SuperLigWeeklyFixturesApp = () => {
  const [fixtures, setFixtures] = useState<Fixture[]>([]);
  const [availableWeeks, setAvailableWeeks] = useState<string[]>([]);
  const [selectedWeek, setSelectedWeek] = useState('');
  const [selectedTeam, setSelectedTeam] = useState('all');
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const [syncing, setSyncing] = useState(false);
  const [error, setError] = useState('');
  const [isModerator, setIsModerator] = useState(false);
  const [fixtureMeta, setFixtureMeta] = useState<FixtureMeta>(EMPTY_FIXTURE_META);

  const loadFixtures = useCallback(async (week: string, season: string): Promise<void> => {
    setLoading(true);
    setError('');

    try {
      const data = await fetchFixturesByWeek(week, season);
      setFixtures(data.fixtures);
      setAvailableWeeks(data.availableWeeks);
      setFixtureMeta({
        isStale: data.isStale,
        season: data.season,
      });
    } catch (caughtError) {
      setFixtures([]);
      setError(caughtError instanceof Error ? caughtError.message : 'Unable to load fixtures.');
    } finally {
      setLoading(false);
    }
  }, []);

  const applyInitData = useCallback((data: InitResponse): string => {
    const nextWeek = resolveWeek(data.currentWeek, data.availableWeeks);

    setAvailableWeeks(data.availableWeeks);
    setSelectedWeek(nextWeek);
    setIsModerator(data.isModerator);
    setFixtureMeta((previous) => ({
      ...previous,
      isStale: data.isStale,
    }));

    return nextWeek;
  }, []);

  useEffect(() => {
    async function init(): Promise<void> {
      setLoading(true);
      setError('');

      try {
        const data = await fetchInit();
        const initialWeek = applyInitData(data);

        if (!initialWeek) {
          setFixtures([]);
          setLoading(false);
        }
      } catch (caughtError) {
        setFixtures([]);
        setLoading(false);
        setError(
          caughtError instanceof Error
            ? caughtError.message
            : 'Unable to initialize fixtures.'
        );
      }
    }

    void init();
  }, [applyInitData]);

  useEffect(() => {
    if (!selectedWeek) {
      setLoading(false);
      return;
    }

    void loadFixtures(selectedWeek, fixtureMeta.season);
  }, [fixtureMeta.season, loadFixtures, selectedWeek]);

  const handleManualSync = useCallback(async (): Promise<void> => {
    setSyncing(true);

    try {
      const syncData = await requestManualSync();
      showToast({
        text: `Fixtures synced for week ${syncData.week}.`,
        appearance: 'success',
      });

      const initData = await fetchInit();
      const nextWeek = applyInitData(initData);

      if (!nextWeek) {
        setFixtures([]);
        setError('');
      } else if (nextWeek === selectedWeek) {
        await loadFixtures(nextWeek, fixtureMeta.season);
      }
    } catch (caughtError) {
      const message =
        caughtError instanceof Error ? caughtError.message : 'Unable to sync fixtures right now.';
      showToast(message);
    } finally {
      setSyncing(false);
    }
  }, [applyInitData, fixtureMeta.season, loadFixtures, selectedWeek]);

  const availableTeams = useMemo(() => {
    const teams = new Set<string>();

    for (const fixture of fixtures) {
      teams.add(fixture.homeTeam);
      teams.add(fixture.awayTeam);
    }

    return Array.from(teams).sort((left, right) => left.localeCompare(right, 'tr'));
  }, [fixtures]);

  useEffect(() => {
    if (selectedTeam !== 'all' && !availableTeams.includes(selectedTeam)) {
      setSelectedTeam('all');
    }
  }, [availableTeams, selectedTeam]);

  const filteredFixtures = useMemo(() => {
    const query = search.trim().toLowerCase();

    return fixtures.filter((fixture) => {
      const matchesTeam =
        selectedTeam === 'all' ||
        fixture.homeTeam === selectedTeam ||
        fixture.awayTeam === selectedTeam;
      const matchesSearch =
        query.length === 0 ||
        fixture.homeTeam.toLowerCase().includes(query) ||
        fixture.awayTeam.toLowerCase().includes(query) ||
        fixture.venue.toLowerCase().includes(query);

      return matchesTeam && matchesSearch;
    });
  }, [fixtures, search, selectedTeam]);

  const filteredGroups = useMemo(
    () => groupFixturesByDate(filteredFixtures),
    [filteredFixtures]
  );

  const groupedDates = useMemo(
    () => Object.keys(filteredGroups).sort((left, right) => left.localeCompare(right)),
    [filteredGroups]
  );

  const hasWeeks = availableWeeks.length > 0;
  const hasActiveFilters = search.trim().length > 0 || selectedTeam !== 'all';
  const latestWeek = availableWeeks[availableWeeks.length - 1] ?? '';

  return (
    <div className="wf-app-shell min-h-screen p-4 md:p-6">
      <div className="mx-auto max-w-6xl space-y-6">
        <Card className="rounded-[2rem]">
          <CardHeader className="gap-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="wf-chip inline-flex rounded-full px-4 py-1.5 text-[0.7rem] font-semibold uppercase tracking-[0.24em]">
                Turkish Super Lig
              </div>
              <div className="flex flex-wrap items-center gap-3">
                {isModerator ? (
                  <Button
                    className="rounded-full px-4 py-2"
                    disabled={syncing}
                    onClick={() => {
                      void handleManualSync();
                    }}
                  >
                    <RefreshCcw className={`mr-2 h-4 w-4 ${syncing ? 'animate-spin' : ''}`} />
                    {syncing ? 'Syncing...' : 'Sync now'}
                  </Button>
                ) : null}
                <Badge
                  className="rounded-full px-4 py-1.5 text-[0.68rem] tracking-[0.2em]"
                  variant="outline"
                >
                  {selectedWeek ? `Matchweek ${selectedWeek}` : 'Fixtures unavailable'}
                </Badge>
              </div>
            </div>
            <div className="space-y-3">
              <CardTitle className="text-4xl md:text-5xl">Weekly Fixtures</CardTitle>
              <p className="wf-muted max-w-2xl text-sm leading-6 md:text-base">
                Browse each saved matchweek, filter by club, and view fixtures grouped by
                date.
              </p>
            </div>
          </CardHeader>
          <CardContent className="grid gap-4 md:grid-cols-[1.3fr,0.85fr,0.85fr]">
            <div className="relative">
              <Search className="wf-soft pointer-events-none absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2" />
              <Input
                className="rounded-2xl pl-11"
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                placeholder="Search club or stadium"
              />
            </div>

            <Select
              className="rounded-2xl"
              value={selectedWeek}
              onChange={(event) => setSelectedWeek(event.target.value)}
              disabled={!hasWeeks}
            >
              {hasWeeks ? null : <option value="">No weeks available yet</option>}
              {availableWeeks.map((week) => (
                <option key={week} value={week}>
                  Matchweek {week}
                </option>
              ))}
            </Select>

            <Select
              className="rounded-2xl"
              value={selectedTeam}
              onChange={(event) => setSelectedTeam(event.target.value)}
              disabled={availableTeams.length === 0}
            >
              <option value="all">All clubs</option>
              {availableTeams.map((team) => (
                <option key={team} value={team}>
                  {team}
                </option>
              ))}
            </Select>
          </CardContent>
          <CardContent className="flex flex-wrap gap-3">
            <Button
              variant="outline"
              className="rounded-2xl"
              disabled={!hasActiveFilters}
              onClick={() => {
                setSearch('');
                setSelectedTeam('all');
              }}
            >
              Clear filters
            </Button>
            <Button
              variant="outline"
              className="rounded-2xl"
              disabled={!latestWeek || selectedWeek === latestWeek}
              onClick={() => setSelectedWeek(latestWeek)}
            >
              Latest week
            </Button>
          </CardContent>
        </Card>

        {fixtureMeta.isStale ? (
          <Card className="wf-banner-danger rounded-[1.75rem] shadow-none">
            <CardContent className="flex items-start gap-3 p-5">
              <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0" />
              <div>
                <div className="text-sm font-semibold uppercase tracking-[0.18em]">
                  Fixtures may be out of date
                </div>
                <p className="mt-2 text-sm leading-6">
                  You are viewing the most recent available matchweek. A newer update has
                  not arrived yet.
                </p>
              </div>
            </CardContent>
          </Card>
        ) : null}

        {error ? (
          <Card className="wf-banner-danger rounded-[1.75rem] shadow-none">
            <CardContent className="flex items-start gap-3 p-5">
              <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0" />
              <div>
                <div className="text-sm font-semibold uppercase tracking-[0.18em]">
                  Fixtures unavailable
                </div>
                <p className="mt-2 text-sm leading-6">{error}</p>
              </div>
            </CardContent>
          </Card>
        ) : null}

        {loading ? (
          <Card className="rounded-[2rem]">
            <CardContent className="p-10 text-center">
              <div className="wf-soft text-[0.68rem] uppercase tracking-[0.2em]">
                Matchweek data
              </div>
              <div className="mt-3 text-2xl font-semibold">Loading fixtures...</div>
            </CardContent>
          </Card>
        ) : !hasWeeks ? (
          <Card className="rounded-[2rem]">
            <CardContent className="p-10 text-center">
              <h2 className="wf-display mt-1 text-3xl font-semibold">
                Fixtures not available yet
              </h2>
              <p className="wf-muted mx-auto mt-3 max-w-xl text-sm leading-6">
                This post will show the current matchweek once the first weekly update is
                available.
              </p>
            </CardContent>
          </Card>
        ) : filteredFixtures.length === 0 ? (
          <Card className="rounded-[2rem]">
            <CardContent className="p-10 text-center">
              <h2 className="wf-display text-3xl font-semibold">No fixtures match the filters</h2>
              <p className="wf-muted mt-3 text-sm leading-6">
                Try another week, clear the club filter, or search with fewer terms.
              </p>
            </CardContent>
          </Card>
        ) : (
          <div className="space-y-5">
            {groupedDates.map((date) => (
              <section key={date} className="space-y-3">
                <div className="flex items-center gap-3 px-1">
                  <CalendarDays className="wf-soft h-5 w-5" />
                  <h2 className="wf-display text-2xl font-semibold">{formatDate(date)}</h2>
                </div>

                <div className="grid gap-4">
                  {(filteredGroups[date] ?? []).map((fixture) => (
                    <Card key={fixture.id} className="rounded-[1.75rem]">
                      <CardContent className="p-5">
                        <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
                          <div className="space-y-3">
                            <div className="flex flex-wrap items-center gap-2 text-sm">
                              <div className="wf-muted inline-flex items-center gap-2">
                                <Clock3 className="h-4 w-4" />
                                {fixture.time}
                              </div>
                              <Badge
                                className={`rounded-full px-3 py-1 text-[0.62rem] ${statusClassName(fixture.status)}`}
                                variant="outline"
                              >
                                {statusLabel(fixture.status)}
                              </Badge>
                            </div>
                            <div className="wf-display flex flex-wrap items-center gap-3 text-2xl font-semibold">
                              <span>{fixture.homeTeam}</span>
                              <span className="wf-soft text-lg font-medium">vs</span>
                              <span>{fixture.awayTeam}</span>
                            </div>
                            <div className="wf-muted inline-flex items-center gap-2 text-sm">
                              <MapPin className="h-4 w-4" />
                              {fixture.venue}
                            </div>
                          </div>

                          <div className="wf-soft text-sm font-semibold uppercase tracking-[0.18em]">
                            Week {fixture.week}
                          </div>
                        </div>
                      </CardContent>
                    </Card>
                  ))}
                </div>
              </section>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};

const rootElement = document.getElementById('root');

if (rootElement) {
  createRoot(rootElement).render(
    <React.StrictMode>
      <SuperLigWeeklyFixturesApp />
    </React.StrictMode>
  );
}
