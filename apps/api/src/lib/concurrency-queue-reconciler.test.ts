import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  backlog: [] as Array<string>,
  queued: new Set<string>(),
  zscoreBatches: [] as Array<number>,
  smembers: vi.fn(async (): Promise<Array<string>> => []),
  getBackloggedJobIDsOfOwner:
    vi.fn<
      (
        ownerId: string,
        afterId: string | null,
        limit: number,
      ) => Promise<Array<string>>
    >(),
  getBackloggedOwnerIDs: vi.fn(async (): Promise<Array<string>> => []),
  getJobsFromBacklog:
    vi.fn<
      (
        ids: Array<string>,
      ) => Promise<
        Array<{ id: string; data: { team_id: string }; priority: number }>
      >
    >(),
  getJobs: vi.fn(async (): Promise<Array<any>> => []),
  promoteJobFromBacklogOrAdd: vi.fn(async (id: string, data: any) => ({
    id,
    data,
  })),
  teamConcurrency: vi.fn(async (): Promise<number | null> => 2),
  getConcurrencyLimitActiveJobs: vi.fn(async (): Promise<Array<string>> => []),
  getNextConcurrentJob: vi.fn(async () => null),
  pushConcurrencyLimitedJob: vi.fn(async () => undefined),
  pushConcurrencyLimitedJobs:
    vi.fn<(teamId: string, jobs: Array<unknown>) => Promise<void>>(),
  pushConcurrencyLimitActiveJob: vi.fn(async () => undefined),
}));

vi.mock("../services/queue-service", () => ({
  getRedisConnection: () => ({
    smembers: mocks.smembers,
    pipeline: () => {
      const ids: Array<string> = [];
      const pipeline = {
        zscore: (_key: string, id: string) => {
          ids.push(id);
          return pipeline;
        },
        exec: async () => {
          mocks.zscoreBatches.push(ids.length);
          return ids.map(id => [null, mocks.queued.has(id) ? "1" : null]);
        },
      };
      return pipeline;
    },
  }),
}));

vi.mock("../services/worker/nuq", () => ({
  scrapeQueue: {
    getBackloggedJobIDsOfOwner: mocks.getBackloggedJobIDsOfOwner,
    getBackloggedOwnerIDs: mocks.getBackloggedOwnerIDs,
    getJobsFromBacklog: mocks.getJobsFromBacklog,
    getJobs: mocks.getJobs,
    promoteJobFromBacklogOrAdd: mocks.promoteJobFromBacklogOrAdd,
  },
}));

vi.mock("./concurrency-limit", () => ({
  MAX_BACKLOG_TIMEOUT_MS: 1000,
  getConcurrencyLimitActiveJobs: mocks.getConcurrencyLimitActiveJobs,
  getNextConcurrentJob: mocks.getNextConcurrentJob,
  observeJobEnqueued: vi.fn(),
  pushConcurrencyLimitActiveJob: mocks.pushConcurrencyLimitActiveJob,
  pushConcurrencyLimitedJob: mocks.pushConcurrencyLimitedJob,
  pushConcurrencyLimitedJobs: mocks.pushConcurrencyLimitedJobs,
  pushCrawlConcurrencyLimitActiveJob: vi.fn(async () => undefined),
  removeConcurrencyLimitActiveJob: vi.fn(async () => undefined),
  removeCrawlConcurrencyLimitActiveJob: vi.fn(async () => undefined),
}));

vi.mock("./crawl-redis", () => ({ getCrawl: vi.fn(async () => null) }));
vi.mock("./crawl-state-metrics", () => ({ recordCrawlStateMissing: vi.fn() }));
vi.mock("./limits", () => ({
  currentLimits: () => ({ teamConcurrency: mocks.teamConcurrency }),
}));
vi.mock("./logger", () => {
  const logger = {
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    debug: vi.fn(),
    child: vi.fn(),
  };
  logger.child.mockReturnValue(logger);
  return { logger };
});

import {
  BACKLOG_PAGE_SIZE,
  MAX_BACKLOG_IDS_PER_TEAM_PER_PASS,
  reconcileConcurrencyQueue,
} from "./concurrency-queue-reconciler";

function makeIds(count: number): Array<string> {
  return Array.from(
    { length: count },
    (_, i) => `00000000-0000-4000-8000-${String(i).padStart(12, "0")}`,
  );
}

function backlogCallCursors(): Array<string | null> {
  return mocks.getBackloggedJobIDsOfOwner.mock.calls.map(call => call[1]);
}

describe("concurrency queue reconciler backlog scan", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.backlog = [];
    mocks.queued = new Set();
    mocks.teamConcurrency.mockResolvedValue(2);
    mocks.getBackloggedJobIDsOfOwner.mockImplementation(
      async (_ownerId: string, afterId: string | null, limit: number) => {
        const start =
          afterId === null ? 0 : mocks.backlog.findIndex(id => id > afterId);
        return start === -1 ? [] : mocks.backlog.slice(start, start + limit);
      },
    );
    mocks.zscoreBatches = [];
    mocks.getJobsFromBacklog.mockImplementation(async (ids: Array<string>) =>
      ids.map(id => ({ id, data: { team_id: "team" }, priority: 0 })),
    );
  });

  it("pages the backlog and only loads the jobs missing from each page", async () => {
    const ids = makeIds(BACKLOG_PAGE_SIZE * 2 + 10);
    mocks.backlog = ids;
    mocks.queued = new Set(ids.filter((_, i) => i % 500 !== 0));

    const result = await reconcileConcurrencyQueue({ teamId: "team-paged" });

    expect(backlogCallCursors()).toEqual([
      null,
      ids[BACKLOG_PAGE_SIZE - 1],
      ids[BACKLOG_PAGE_SIZE * 2 - 1],
    ]);
    expect(mocks.zscoreBatches).toEqual([
      BACKLOG_PAGE_SIZE,
      BACKLOG_PAGE_SIZE,
      10,
    ]);
    const loaded = mocks.getJobsFromBacklog.mock.calls.map(call => call[0]);
    expect(loaded).toEqual([
      [ids[0], ids[500]],
      [ids[1000], ids[1500]],
      [ids[2000]],
    ]);
    expect(result.teamsWithDrift).toBe(1);
    expect(result.jobsStarted).toBe(2);
    expect(result.jobsRequeued).toBe(3);
    expect(mocks.promoteJobFromBacklogOrAdd).toHaveBeenCalledTimes(2);
    const requeued = mocks.pushConcurrencyLimitedJobs.mock.calls.flatMap(
      call => call[1],
    );
    expect(requeued).toHaveLength(3);
  });

  it("caps the scan per pass and resumes from the cursor on the next pass", async () => {
    const extra = BACKLOG_PAGE_SIZE / 2;
    const ids = makeIds(MAX_BACKLOG_IDS_PER_TEAM_PER_PASS + extra);
    mocks.backlog = ids;
    mocks.queued = new Set(ids);

    await reconcileConcurrencyQueue({ teamId: "team-capped" });
    const firstPass = backlogCallCursors();
    expect(firstPass).toHaveLength(
      MAX_BACKLOG_IDS_PER_TEAM_PER_PASS / BACKLOG_PAGE_SIZE,
    );
    expect(firstPass[0]).toBeNull();
    for (const call of mocks.getJobsFromBacklog.mock.calls) {
      expect(call[0]).toEqual([]);
    }

    mocks.getBackloggedJobIDsOfOwner.mockClear();
    await reconcileConcurrencyQueue({ teamId: "team-capped" });
    expect(backlogCallCursors()).toEqual([
      ids[MAX_BACKLOG_IDS_PER_TEAM_PER_PASS - 1],
    ]);

    mocks.getBackloggedJobIDsOfOwner.mockClear();
    await reconcileConcurrencyQueue({ teamId: "team-capped" });
    expect(backlogCallCursors()[0]).toBeNull();
  });

  it("skips drift recovery when the team limit can't be resolved", async () => {
    mocks.backlog = makeIds(3);
    mocks.teamConcurrency.mockRejectedValue(new Error("limits down"));

    const result = await reconcileConcurrencyQueue({ teamId: "team-no-limit" });

    expect(result.teamsWithDrift).toBe(0);
    expect(mocks.promoteJobFromBacklogOrAdd).not.toHaveBeenCalled();
    expect(mocks.pushConcurrencyLimitedJobs).not.toHaveBeenCalled();
  });
});
