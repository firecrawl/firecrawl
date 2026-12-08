import { randomUUID } from "node:crypto";
import type { KeySelector, Transaction } from "foundationdb";
import type { Logger } from "winston";
import { z } from "zod";
import { jsonValueSchema } from "../../../lib/json-types";
import type { JsonObject } from "../../../lib/json-types";
import { logger as _logger } from "../../../lib/logger";
import { QueueFullError } from "../../../lib/queue-full-error";
import { storedZeroDataRetention } from "../../../lib/request-context";
import { safeParseLogged } from "../../../lib/zod-log";
import { installedService } from "../../../service/service";
import { getNuqFdbDatabase } from "./client";
import type {
  NuqFdbJobStatus,
  JobMeta,
  JobStatusRecord,
  QueueEntry,
  GroupMeta,
} from "./keyspace";
import {
  NuqFdbKeyspace,
  encodeI64,
  decodeI64,
  encodeJson,
  decodeJson,
  groupMetaSchema,
  jobMetaSchema,
  jobStatusRecordSchema,
  queueEntrySchema,
  timeBucket,
  READY_SHARDS,
  F_GATED,
  F_CRAWL_GATED,
  F_LISTENABLE,
  F_ZDR,
  F_COUNTABLE,
  F_GACC,
  F_KEY_GATED,
  normalizeOwnerId,
} from "./keyspace";

export { normalizeOwnerId, F_GACC };
import {
  ONE,
  MINUS_ONE,
  EMPTY,
  LEASE_MS,
  COMPLETED_STANDALONE_RETENTION_MS,
  FAILED_STANDALONE_RETENTION_MS,
  newTxContext,
  pushReady,
  appendTeamPending,
  appendKeyPending,
  appendCrawlPending,
  setStatusQueued,
  setStatusPending,
  clearPendingPlacement,
  releaseSlotsAndPromote,
  deleteJobRecords,
  setGroupJobIndex,
  bumpGroupStatusCount,
  bumpTeamActive,
  groupJobIndexValueSchema,
} from "./ops";
import { NuqFdbGroupOps } from "./groups";
import { GroupNotActiveError } from "../nuq-group-error";

export const DATA_CHUNK_BYTES = 90 * 1024;
// FoundationDB caps transactions at 10,000,000 bytes of affected data. Keep
// enqueue batches much smaller so large payloads cannot accidentally combine
// into a commit-time transaction_too_large failure.
const FDB_TRANSACTION_BYTE_LIMIT = 10_000_000;
const ENQUEUE_BATCH_BYTE_BUDGET = 750 * 1024;
const ENQUEUE_SINGLE_JOB_BYTE_LIMIT = 8 * 1024 * 1024;
const ENQUEUE_MAX_JOBS_PER_TRANSACTION = 250;

export { QueueFullError };

const nuqJobStatusCompatSchema = z.enum([
  "queued",
  "active",
  "completed",
  "failed",
  "backlog",
]);

export type NuQJobStatusCompat = z.infer<typeof nuqJobStatusCompatSchema>;

const nuqFdbDefaultWebhookSchema = z
  .object({
    url: z.string().nullish(),
  })
  .catchall(jsonValueSchema.optional());

const nuqFdbDefaultJobDataSchema = z
  .object({
    mode: z.string().nullish(),
    url: z.string().nullish(),
    v1: z.boolean().nullish(),
    webhook: z
      .union([
        nuqFdbDefaultWebhookSchema,
        z.string().transform(url => ({ url })),
      ])
      .nullish(),
  })
  .catchall(jsonValueSchema.optional());

type NuQFdbDefaultJobData = z.infer<typeof nuqFdbDefaultJobDataSchema>;

const nuqFdbDefaultReturnValueSchema = z
  .object({
    blob: z.string().nullish(),
  })
  .catchall(jsonValueSchema.optional())
  .nullable();

type NuQFdbDefaultReturnValue = z.infer<typeof nuqFdbDefaultReturnValueSchema>;

const singleUrlsModeSchema = z.object({
  mode: z.literal("single_urls"),
});

export type NuQFdbJob<
  Data = NuQFdbDefaultJobData,
  ReturnValue = NuQFdbDefaultReturnValue,
> = {
  id: string;
  status: NuQJobStatusCompat;
  createdAt: Date;
  priority: number;
  data: Data;
  finishedAt?: Date;
  returnvalue?: ReturnValue;
  failedReason?: string;
  lock?: string;
  leaseExpiresAt?: Date;
  ownerId?: string;
  groupId?: string;
  /** In-memory limit of the gate that backlogged this job at enqueue time. */
  backlogLimit?: number;
};

export type NuQFdbJobOptions = {
  priority?: number;
  listenable?: boolean;
  ownerId?: string;
  groupId?: string;
  requireActiveGroup?: boolean;
  // when set, the job bypasses both concurrency gates (kickoff jobs)
  bypassGate?: boolean;
  // backlog timeout: if the job is still waiting for a slot at this time, it
  // is silently dropped (matches the PG backlog reaper)
  timesOutAt?: Date;
};

export type NuQFdbGate = {
  // null = unlimited (self-hosted)
  teamLimit: number | null;
  queueCap: number;
  // API-key-scoped concurrency limit; null/absent = the key is unlimited.
  // Only applies when the batch is team-gated (teamLimit !== null).
  key?: { id: string; limit: number } | null;
};

type NuQFdbBaseQueueOptions = {
  // whether jobs in this queue participate in group (crawl) accounting
  hasGroups: boolean;
  // queue that group-finish jobs are emitted into (scrape -> crawl_finished)
  finishedQueueName?: string;
  // lease duration override, used by tests
  leaseMs?: number;
};

type NuQFdbTypedQueueOptions<JobData, JobReturnValue> =
  NuQFdbBaseQueueOptions & {
    decodeData: (raw: unknown) => JobData;
    decodeReturnvalue: (raw: unknown) => JobReturnValue;
  };

type AddJobInput<Data> = {
  id: string;
  data: Data;
  options: NuQFdbJobOptions;
};

type PreparedAddJob<Data> = AddJobInput<Data> & {
  dataBuf: Buffer;
  dataChunks: Array<Buffer>;
  estimatedAffectedBytes: number;
};

function chunkBuffer(buf: Buffer, size: number): Array<Buffer> {
  const chunks: Array<Buffer> = [];
  for (let i = 0; i < buf.length; i += size) {
    chunks.push(buf.subarray(i, i + size));
  }
  return chunks.length > 0 ? chunks : [Buffer.alloc(0)];
}

function externalStatus(s: NuqFdbJobStatus): NuQJobStatusCompat | null {
  if (s === "pending") {
    return "backlog";
  }
  if (s === "cancelled") {
    return null;
  } // cancelled jobs read as gone, like PG row deletes
  return s;
}

function encodedJsonBytes(v: unknown): number {
  return Buffer.byteLength(JSON.stringify(v), "utf8");
}

const recoverableReadyEntryIdSchema = z.object({
  i: z.string().min(1),
});

function decodeNullableJsonChunks<T>(
  parts: Array<[Buffer, Buffer]>,
  decode: (raw: unknown) => T,
  context: {
    queueName: string;
    jobId: string;
    field: string;
    zeroDataRetention: boolean;
  },
): T | null {
  if (parts.length === 0) {
    return null;
  }
  try {
    const parsed: unknown = JSON.parse(
      Buffer.concat(parts.map(([, v]) => v)).toString("utf8"),
    );
    return parsed !== null ? decode(parsed) : null;
  } catch (error: unknown) {
    _logger.error("Failed to decode NuQ FDB job payload chunks", {
      ...context,
      error,
    });
    return null;
  }
}

function decodeOptionalJsonChunks<T>(
  parts: Array<[Buffer, Buffer]>,
  decode: (raw: unknown) => T,
  context: {
    queueName: string;
    jobId: string;
    field: string;
    zeroDataRetention: boolean;
  },
): T | undefined {
  if (parts.length === 0) {
    return decode(null);
  }
  try {
    const parsed: unknown = JSON.parse(
      Buffer.concat(parts.map(([, v]) => v)).toString("utf8"),
    );
    return decode(parsed);
  } catch (error: unknown) {
    _logger.error("Failed to decode NuQ FDB job payload chunks", {
      ...context,
      error,
    });
    return undefined;
  }
}

function decodeDefaultJobData(raw: unknown): NuQFdbDefaultJobData {
  const parsed = nuqFdbDefaultJobDataSchema.safeParse(raw);
  if (!parsed.success) {
    throw new Error("Invalid FDB job data payload");
  }
  return parsed.data;
}

function decodeDefaultReturnValue(raw: unknown): NuQFdbDefaultReturnValue {
  if (raw === undefined || raw === null) {
    return null;
  }
  const parsed = nuqFdbDefaultReturnValueSchema.safeParse(raw);
  if (!parsed.success) {
    throw new Error("Invalid FDB job returnvalue payload");
  }
  return parsed.data;
}

export class TypedNuQFdbQueue<JobData, JobReturnValue, JobDataInput = JobData> {
  public readonly ks: NuqFdbKeyspace;
  public readonly groupOps: NuqFdbGroupOps | null;
  // worker-local lease expiry tracking so renewLock can stay a blind write
  private leaseExps: Map<string, number> = new Map();

  constructor(
    public readonly queueName: string,
    public readonly options: NuQFdbTypedQueueOptions<JobData, JobReturnValue>,
  ) {
    this.ks = new NuqFdbKeyspace(queueName);
    this.groupOps = options.hasGroups
      ? new NuqFdbGroupOps(
          this.ks,
          options.finishedQueueName
            ? new NuqFdbKeyspace(options.finishedQueueName)
            : null,
        )
      : null;
  }

  private get db() {
    return getNuqFdbDatabase();
  }

  private storesResultsExternally(): boolean {
    return Boolean(
      installedService()?.modules.jobStore.storesResultsExternally?.(),
    );
  }

  private storeReturnvalueInline(): boolean {
    return !this.storesResultsExternally();
  }

  // === Enqueue

  public async addJob(
    id: string,
    data: JobDataInput,
    options: NuQFdbJobOptions,
    gate: NuQFdbGate,
  ): Promise<NuQFdbJob<JobData, JobReturnValue>> {
    const [job] = await this.addJobs([{ id, data, options }], gate);
    return job;
  }

  public async addJobs(
    jobs: Array<AddJobInput<JobDataInput>>,
    gate: NuQFdbGate,
    logger: Logger = _logger,
  ): Promise<Array<NuQFdbJob<JobData, JobReturnValue>>> {
    if (jobs.length === 0) {
      return [];
    }
    const ownerId = normalizeOwnerId(jobs[0].options.ownerId);
    if (jobs.some(j => normalizeOwnerId(j.options.ownerId) !== ownerId)) {
      throw new Error("addJobs requires all jobs to share an owner");
    }

    const prepared = jobs.map(j =>
      this.prepareAddJob(j, ownerId, gate.key?.id ?? null),
    );
    const results: Array<NuQFdbJob<JobData, JobReturnValue>> = [];
    let batch: Array<PreparedAddJob<JobDataInput>> = [];
    let batchBytes = 0;

    for (const job of prepared) {
      if (job.estimatedAffectedBytes > ENQUEUE_SINGLE_JOB_BYTE_LIMIT) {
        throw new Error(
          `NuQ FDB job ${job.id} is too large to enqueue safely: estimated ${job.estimatedAffectedBytes} bytes of affected data exceeds ${ENQUEUE_SINGLE_JOB_BYTE_LIMIT}`,
        );
      }

      if (job.estimatedAffectedBytes > ENQUEUE_BATCH_BYTE_BUDGET) {
        logger.warn("NuQ FDB enqueue job exceeds batch budget", {
          canonicalLog: "nuq-fdb/enqueue_batch",
          queueName: this.queueName,
          jobId: job.id,
          estimatedAffectedBytes: job.estimatedAffectedBytes,
          batchByteBudget: ENQUEUE_BATCH_BYTE_BUDGET,
          transactionByteLimit: FDB_TRANSACTION_BYTE_LIMIT,
        });
      }

      if (
        batch.length > 0 &&
        (batchBytes + job.estimatedAffectedBytes > ENQUEUE_BATCH_BYTE_BUDGET ||
          batch.length >= ENQUEUE_MAX_JOBS_PER_TRANSACTION)
      ) {
        results.push(...(await this.addJobsBatch(batch, ownerId, gate)));
        batch = [];
        batchBytes = 0;
      }

      batch.push(job);
      batchBytes += job.estimatedAffectedBytes;
    }

    if (batch.length > 0) {
      results.push(...(await this.addJobsBatch(batch, ownerId, gate)));
    }
    return results;
  }

  private prepareAddJob(
    job: AddJobInput<JobDataInput>,
    ownerId: string | null,
    keyId: string | null,
  ): PreparedAddJob<JobDataInput> {
    const dataBuf = Buffer.from(JSON.stringify(job.data ?? null), "utf8");
    const dataChunks = chunkBuffer(dataBuf, DATA_CHUNK_BYTES);
    const estimatedAffectedBytes = this.estimateEnqueueAffectedBytes(
      job,
      ownerId,
      keyId,
      dataChunks,
    );
    return {
      ...job,
      dataBuf,
      dataChunks,
      estimatedAffectedBytes,
    };
  }

  private estimateEnqueueAffectedBytes(
    job: AddJobInput<JobDataInput>,
    ownerId: string | null,
    keyId: string | null,
    dataChunks: Array<Buffer>,
  ): number {
    const ks = this.ks;
    const now = Date.now();
    const priority = job.options.priority ?? 0;
    const gid = job.options.groupId;
    const owner = ownerId ?? "";
    const entry: QueueEntry = {
      i: job.id,
      o: owner,
      g: gid,
      k: keyId ?? undefined,
      p: priority,
      f:
        F_GATED |
        F_CRAWL_GATED |
        F_KEY_GATED |
        F_LISTENABLE |
        F_ZDR |
        F_COUNTABLE |
        F_GACC,
      c: now,
      to: job.options.timesOutAt?.getTime(),
    };
    const meta: JobMeta = {
      c: now,
      p: priority,
      o: owner,
      g: gid,
      k: entry.k,
      f: entry.f,
      to: entry.to,
      dc: dataChunks.length,
    };

    let bytes =
      ks.jobMeta(job.id).length +
      encodedJsonBytes(meta) +
      ks.jobStatus(job.id).length +
      encodedJsonBytes({ s: "pending", st: 0 }) +
      ks.readyPrefix(READY_SHARDS - 1, priority).length +
      encodedJsonBytes(entry) +
      ks.readyShardCount(READY_SHARDS - 1).length +
      8;

    for (let i = 0; i < dataChunks.length; i++) {
      bytes += ks.jobData(job.id, i).length + dataChunks[i].length;
    }

    if (owner) {
      bytes +=
        ks.teamLimit(owner).length +
        8 +
        ks.teamActive(owner).length +
        8 +
        ks.teamActiveIndex(owner).length +
        8 +
        ks.teamPendingCount(owner).length +
        8 +
        ks.teamShardCount(owner, 0).length +
        8 +
        ks.teamPendingKey(owner, 0, priority, now, job.id).length +
        encodedJsonBytes(entry);
    }

    if (keyId) {
      bytes +=
        ks.keyLimit(keyId).length +
        8 +
        ks.keyActive(keyId).length +
        8 +
        ks.keyPendingCount(keyId).length +
        8 +
        ks.keyPendingKey(keyId, priority, now, job.id).length +
        encodedJsonBytes(entry);
    }

    if (gid) {
      bytes +=
        ks.groupMeta(gid).length +
        ks.groupRemaining(gid).length +
        8 +
        ks.groupCrawlActive(gid).length +
        8 +
        ks.groupStatusCount(gid, "pending").length +
        8 +
        ks.groupPendingCount(gid).length +
        8 +
        ks.groupPendingKey(gid, priority, now, job.id).length +
        encodedJsonBytes(entry) +
        ks.groupJob(gid, job.id).length +
        encodedJsonBytes({ m: 1, s: "pending" });
    }

    if (entry.to !== undefined) {
      bytes += ks.backlogTimeout(timeBucket(job.id), entry.to, job.id).length;
    }

    // Account for versionstamp suffixes, conflict ranges, tuple overhead, and
    // status loc variants. This intentionally overestimates so the batching
    // boundary stays conservative as placement changes inside the transaction.
    return bytes + 4096;
  }

  private async addJobsBatch(
    jobs: Array<PreparedAddJob<JobDataInput>>,
    ownerId: string | null,
    gate: NuQFdbGate,
  ): Promise<Array<NuQFdbJob<JobData, JobReturnValue>>> {
    const ks = this.ks;
    const teamLimit = gate.teamLimit;
    const keyGate = teamLimit !== null ? (gate.key ?? null) : null;
    return await this.db.doTn(async tn => {
      const txc = newTxContext();
      const now = Date.now();
      const out: Array<NuQFdbJob<JobData, JobReturnValue>> = [];

      let free = Infinity;
      if (teamLimit !== null && ownerId !== null) {
        const storedBuf = await tn.get(ks.teamLimit(ownerId));
        const stored = storedBuf ? decodeI64(storedBuf) : null;
        if (stored !== teamLimit) {
          tn.set(ks.teamLimit(ownerId), encodeI64(teamLimit));
          if (stored !== null && teamLimit > stored) {
            tn.set(ks.taskTeamRaise(ownerId), EMPTY);
          }
        }

        const pend = decodeI64(
          await tn.snapshot().get(ks.teamPendingCount(ownerId)),
        );
        if (pend + jobs.length > gate.queueCap) {
          throw new QueueFullError(pend, gate.queueCap);
        }

        // big-limit teams tolerate a small admission overshoot in exchange for
        // a conflict-free read; small-limit teams get the strict read
        const active =
          teamLimit >= 256
            ? decodeI64(await tn.snapshot().get(ks.teamActive(ownerId)))
            : decodeI64(await tn.get(ks.teamActive(ownerId)));
        free = Math.max(0, teamLimit - active);
      }

      // API-key gate state; only meaningful inside the team-gated world
      let keyFree = Infinity;
      const keyId = keyGate ? keyGate.id : null;
      if (keyId !== null && keyGate) {
        const storedBuf = await tn.get(ks.keyLimit(keyId));
        const stored = storedBuf ? decodeI64(storedBuf) : null;
        if (stored !== keyGate.limit) {
          tn.set(ks.keyLimit(keyId), encodeI64(keyGate.limit));
          if (stored !== null && keyGate.limit > stored) {
            tn.set(ks.taskKeyRaise(keyId), EMPTY);
          }
        }
        // key limits are small by definition: always the strict read
        const kActive = decodeI64(await tn.get(ks.keyActive(keyId)));
        keyFree = Math.max(0, keyGate.limit - kActive);
      }

      // crawl gate state per distinct live group
      const groupMetas = new Map<string, GroupMeta | null>();
      const crawlFree = new Map<string, number>();
      const crawlLimits = new Map<string, number>();
      if (this.options.hasGroups) {
        for (const j of jobs) {
          const gid = j.options.groupId;
          if (!gid || groupMetas.has(gid)) {
            continue;
          }
          const gMeta = decodeJson(
            await tn.get(ks.groupMeta(gid)),
            groupMetaSchema,
            "nuq-fdb.groupMeta",
          );
          groupMetas.set(gid, gMeta);
          if (gMeta && gMeta.s === "active" && teamLimit !== null) {
            const effM = (gMeta.d ?? 0) > 0 ? 1 : gMeta.m;
            if (effM !== undefined) {
              const cact = decodeI64(await tn.get(ks.groupCrawlActive(gid)));
              crawlFree.set(gid, effM - cact);
              crawlLimits.set(gid, effM);
            }
          }
        }
      }

      let granted = 0;
      let keyGranted = 0;
      const crawlAcquired = new Map<string, number>();

      for (const job of jobs) {
        const { requireActiveGroup, groupId } = job.options;
        if (
          requireActiveGroup &&
          (!groupId || groupMetas.get(groupId)?.s !== "active")
        ) {
          throw new GroupNotActiveError(groupId);
        }
      }

      for (const j of jobs) {
        const gid = j.options.groupId;
        const gMeta = gid ? groupMetas.get(gid) : null;
        const groupLive = !!gMeta && gMeta.s === "active";
        const gated = teamLimit !== null && !j.options.bypassGate;
        const groupCrawlFree =
          gated && gid && groupLive ? crawlFree.get(gid) : undefined;
        const crawlGated = groupCrawlFree !== undefined;
        const keyGated = gated && keyId !== null && keyGate !== null;
        const countable =
          this.options.hasGroups &&
          groupLive &&
          singleUrlsModeSchema.safeParse(j.data).success;

        let flags = 0;
        if (gated) {
          flags |= F_GATED;
        }
        if (crawlGated) {
          flags |= F_CRAWL_GATED;
        }
        if (keyGated) {
          flags |= F_KEY_GATED;
        }
        if (j.options.listenable) {
          flags |= F_LISTENABLE;
        }
        if (storedZeroDataRetention(j.data)) {
          flags |= F_ZDR;
        }
        if (countable) {
          flags |= F_COUNTABLE;
        }
        if (groupLive) {
          flags |= F_GACC;
        }

        const timesOutAt = gated ? j.options.timesOutAt?.getTime() : undefined;
        const entry: QueueEntry = {
          i: j.id,
          o: ownerId ?? "",
          g: gid,
          k: keyGated ? keyId : undefined,
          p: j.options.priority ?? 0,
          f: flags,
          c: now,
          to: timesOutAt,
        };

        const meta: JobMeta = {
          c: now,
          p: entry.p,
          o: entry.o,
          g: gid,
          k: entry.k,
          f: flags,
          to: timesOutAt,
          dc: j.dataChunks.length,
        };
        tn.set(ks.jobMeta(j.id), encodeJson(meta));
        j.dataChunks.forEach((chunk, ci) =>
          tn.set(ks.jobData(j.id, ci), chunk),
        );

        let placedStatus: NuqFdbJobStatus;
        let backlogLimit: number | undefined;
        if (!gated) {
          pushReady(tn, ks, entry, txc);
          setStatusQueued(tn, ks, j.id);
          placedStatus = "queued";
        } else if (crawlGated && gid && groupCrawlFree <= 0) {
          const loc = appendCrawlPending(tn, ks, entry);
          setStatusPending(tn, ks, j.id, loc);
          placedStatus = "pending";
          backlogLimit = crawlLimits.get(gid);
        } else if (keyGated && keyFree <= 0) {
          // holds the crawl slot (if any) while waiting in the key gate
          if (crawlGated && gid) {
            crawlFree.set(gid, groupCrawlFree - 1);
            crawlAcquired.set(gid, (crawlAcquired.get(gid) ?? 0) + 1);
          }
          const loc = appendKeyPending(tn, ks, entry);
          setStatusPending(tn, ks, j.id, loc);
          placedStatus = "pending";
          backlogLimit = keyGate.limit;
        } else {
          if (crawlGated && gid) {
            crawlFree.set(gid, groupCrawlFree - 1);
            crawlAcquired.set(gid, (crawlAcquired.get(gid) ?? 0) + 1);
          }
          if (keyGated) {
            keyFree--;
            keyGranted++;
          }
          if (free > 0) {
            free--;
            granted++;
            pushReady(tn, ks, entry, txc);
            setStatusQueued(tn, ks, j.id);
            placedStatus = "queued";
          } else {
            const loc = appendTeamPending(tn, ks, entry);
            setStatusPending(tn, ks, j.id, loc);
            placedStatus = "pending";
            backlogLimit = teamLimit;
          }
        }

        if (groupLive && gid) {
          tn.add(ks.groupRemaining(gid), ONE);
          setGroupJobIndex(tn, ks, gid, j.id, countable, placedStatus);
          if (countable) {
            bumpGroupStatusCount(tn, ks, gid, placedStatus, 1);
          }
        }

        const jobRecord: NuQFdbJob<JobData, JobReturnValue> = {
          id: j.id,
          status: placedStatus === "pending" ? "backlog" : "queued",
          createdAt: new Date(now),
          priority: entry.p,
          data: this.options.decodeData(j.data),
          ownerId: entry.o || undefined,
          groupId: gid,
        };
        if (backlogLimit !== undefined) {
          jobRecord.backlogLimit = backlogLimit;
        }
        out.push(jobRecord);
      }

      if (granted > 0 && ownerId !== null) {
        bumpTeamActive(tn, ks, ownerId, granted);
      }
      if (keyGranted > 0 && keyId !== null) {
        tn.add(ks.keyActive(keyId), encodeI64(keyGranted));
      }
      for (const [gid, n] of crawlAcquired) {
        tn.add(ks.groupCrawlActive(gid), encodeI64(n));
      }

      return out;
    });
  }

  // === Take (worker dequeue)

  public async getJobToProcess(
    logger: Logger = _logger,
  ): Promise<NuQFdbJob<JobData, JobReturnValue> | null> {
    const startedAt = Date.now();
    // blind random probes win at high occupancy (no coordination, conflicts
    // spread across shards); the occupancy scan below covers the sparse case
    const PROBES = 4;
    const tried = new Set<number>();
    let randomDropped = 0;
    while (tried.size < PROBES) {
      const shard = Math.floor(Math.random() * READY_SHARDS);
      if (tried.has(shard)) {
        continue;
      }
      const result = await this.takeFromShard(shard);
      if (result === "empty") {
        tried.add(shard);
        continue;
      }
      if (result === "dropped") {
        // tombstone or cancelled-group divert consumed an entry; same shard
        // may hold live work, try it again without burning a probe
        randomDropped++;
        continue;
      }
      this.leaseExps.set(result.id, result.leaseExpiresAt.getTime());
      logger.debug("NuQ FDB dequeue attempt", {
        canonicalLog: "nuq-fdb/dequeue",
        queueName: this.queueName,
        result: "job",
        path: "random_probe",
        durationMs: Date.now() - startedAt,
        readyShards: READY_SHARDS,
        randomProbeCount: tried.size + 1,
        randomEmptyCount: tried.size,
        randomDroppedCount: randomDropped,
      });
      return result;
    }

    // sparse queue: find non-empty shards via their occupancy counters
    const candidates = await this.db.doTn(async tn => {
      const r = this.ks.readyShardCountRange();
      const counts = await tn.snapshot().getRangeAll(r.begin, r.end);
      const nonEmpty: Array<number> = [];
      for (const [key, value] of counts) {
        if (decodeI64(value) > 0) {
          nonEmpty.push(Number(this.ks.unpackId(key)));
        }
      }
      return nonEmpty;
    });
    for (let i = candidates.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [candidates[i], candidates[j]] = [candidates[j], candidates[i]];
    }
    let fallbackDropped = 0;
    let fallbackEmpty = 0;
    let fallbackAttempts = 0;
    for (const shard of candidates.slice(0, 8)) {
      if (tried.has(shard)) {
        continue;
      }
      for (let attempt = 0; attempt < 4; attempt++) {
        fallbackAttempts++;
        const result = await this.takeFromShard(shard);
        if (result === "empty") {
          fallbackEmpty++;
          break;
        }
        if (result === "dropped") {
          fallbackDropped++;
          continue;
        }
        this.leaseExps.set(result.id, result.leaseExpiresAt.getTime());
        logger.debug("NuQ FDB dequeue attempt", {
          canonicalLog: "nuq-fdb/dequeue",
          queueName: this.queueName,
          result: "job",
          path: "sparse_scan",
          durationMs: Date.now() - startedAt,
          readyShards: READY_SHARDS,
          randomProbeCount: tried.size,
          randomEmptyCount: tried.size,
          randomDroppedCount: randomDropped,
          nonEmptyCandidateCount: candidates.length,
          fallbackAttemptCount: fallbackAttempts,
          fallbackEmptyCount: fallbackEmpty,
          fallbackDroppedCount: fallbackDropped,
        });
        return result;
      }
    }
    logger.debug("NuQ FDB dequeue attempt", {
      canonicalLog: "nuq-fdb/dequeue",
      queueName: this.queueName,
      result: "empty",
      path: "sparse_scan",
      durationMs: Date.now() - startedAt,
      readyShards: READY_SHARDS,
      randomProbeCount: tried.size,
      randomEmptyCount: tried.size,
      randomDroppedCount: randomDropped,
      nonEmptyCandidateCount: candidates.length,
      fallbackAttemptCount: fallbackAttempts,
      fallbackEmptyCount: fallbackEmpty,
      fallbackDroppedCount: fallbackDropped,
    });
    return null;
  }

  private async takeFromShard(
    shard: number,
  ): Promise<
    | (NuQFdbJob<JobData, JobReturnValue> & { leaseExpiresAt: Date })
    | "empty"
    | "dropped"
  > {
    const ks = this.ks;
    return await this.db.doTn(async tn => {
      const txc = newTxContext();
      const now = Date.now();
      const range = ks.readyShardRange(shard);
      const head = await tn.getRangeAll(range.begin, range.end, { limit: 1 });
      if (head.length === 0) {
        return "empty";
      }
      const [key, value] = head[0];
      tn.clear(key);
      tn.add(ks.readyShardCount(shard), MINUS_ONE);
      const e = decodeJson(value, queueEntrySchema, "nuq-fdb.queueEntry");
      if (!e) {
        const recovered = decodeJson(
          value,
          recoverableReadyEntryIdSchema,
          null,
        );
        if (recovered) {
          const [metaBuf, stBuf] = await Promise.all([
            tn.get(ks.jobMeta(recovered.i)),
            tn.get(ks.jobStatus(recovered.i)),
          ]);
          const meta = decodeJson(metaBuf, jobMetaSchema, "nuq-fdb.jobMeta");
          const st = decodeJson(
            stBuf,
            jobStatusRecordSchema,
            "nuq-fdb.jobStatus",
          );
          _logger.warn(
            "Dropping corrupt NuQ FDB ready shard entry",
            meta
              ? {
                  queueName: this.queueName,
                  shard,
                  jobId: recovered.i,
                  status: st?.s,
                  zeroDataRetention: Boolean(meta.f & F_ZDR),
                }
              : {
                  queueName: this.queueName,
                  shard,
                  status: st?.s,
                },
          );
          if (st?.s === "queued") {
            tn.set(
              ks.jobStatus(recovered.i),
              encodeJson({
                s: "failed",
                st: st.st,
                fa: now,
              } satisfies JobStatusRecord),
            );
            tn.set(
              ks.jobFailedReason(recovered.i),
              Buffer.from("Corrupt ready queue entry", "utf8"),
            );
            if (meta) {
              if (
                meta.f & F_ZDR ||
                (this.storesResultsExternally() && !meta.g)
              ) {
                const r = ks.jobDataRange(recovered.i);
                tn.clearRange(r.begin, r.end);
              }
              if (meta.g && meta.f & F_GACC && this.groupOps) {
                await this.groupOps.terminalAccounting(
                  tn,
                  meta.g,
                  recovered.i,
                  "queued",
                  "failed",
                  !!(meta.f & F_COUNTABLE),
                  now,
                  txc,
                );
              }
              const reconstructed: QueueEntry = {
                i: recovered.i,
                o: meta.o,
                g: meta.g,
                k: meta.k,
                p: meta.p,
                f: meta.f,
                c: meta.c,
                to: meta.to,
              };
              await releaseSlotsAndPromote(
                tn,
                ks,
                reconstructed,
                { team: true, key: true, crawl: true },
                now,
                txc,
              );
              if (!meta.g) {
                tn.set(
                  ks.jobExpiry(
                    timeBucket(recovered.i),
                    now + FAILED_STANDALONE_RETENTION_MS,
                    recovered.i,
                  ),
                  EMPTY,
                );
              }
            } else {
              tn.set(
                ks.jobExpiry(
                  timeBucket(recovered.i),
                  now + FAILED_STANDALONE_RETENTION_MS,
                  recovered.i,
                ),
                EMPTY,
              );
            }
          }
        } else {
          _logger.error(
            "Dropping corrupt NuQ FDB ready shard entry without recoverable job ID",
            {
              queueName: this.queueName,
              shard,
              byteLength: value.length,
            },
          );
        }
        return "dropped";
      }

      const st = decodeJson(
        await tn.get(ks.jobStatus(e.i)),
        jobStatusRecordSchema,
        "nuq-fdb.jobStatus",
      );
      if (!st || st.s !== "queued") {
        // tombstone (removed job) -- slots were released by the remover
        return "dropped";
      }

      if (e.g && this.options.hasGroups) {
        const gMeta = decodeJson(
          await tn.snapshot().get(ks.groupMeta(e.g)),
          groupMetaSchema,
          "nuq-fdb.groupMeta",
        );
        if (gMeta && gMeta.s === "cancelled") {
          // lazy cancellation: this job dies at take time
          if (e.f & F_GACC) {
            const gj = decodeJson(
              await tn.get(ks.groupJob(e.g, e.i)),
              groupJobIndexValueSchema,
              "nuq-fdb.groupJobIndex",
            );
            if (gj) {
              tn.clear(ks.groupJob(e.g, e.i));
              tn.add(ks.groupRemaining(e.g), MINUS_ONE);
              if (e.f & F_COUNTABLE) {
                bumpGroupStatusCount(tn, ks, e.g, "queued", -1);
              }
              tn.set(ks.taskGroupFinish(e.g), EMPTY);
            }
          }
          deleteJobRecords(tn, ks, e.i);
          await releaseSlotsAndPromote(
            tn,
            ks,
            e,
            { team: true, key: true, crawl: true },
            now,
            txc,
          );
          return "dropped";
        }
      }

      const meta = decodeJson(
        await tn.snapshot().get(ks.jobMeta(e.i)),
        jobMetaSchema,
        "nuq-fdb.jobMeta",
      );
      if (!meta) {
        return "dropped";
      }
      const dataRange = ks.jobDataRange(e.i);
      const dataParts = await tn
        .snapshot()
        .getRangeAll(dataRange.begin, dataRange.end);
      let data: JobData;
      try {
        if (dataParts.length === 0) {
          throw new Error("Missing FDB job data payload");
        }
        const rawData: unknown = JSON.parse(
          Buffer.concat(dataParts.map(([, v]) => v)).toString("utf8"),
        );
        data = this.options.decodeData(rawData);
      } catch (error: unknown) {
        const failedReason =
          error instanceof Error ? error.message : "Invalid job data payload";
        _logger.error("Dropping corrupt NuQ FDB job payload during dequeue", {
          queueName: this.queueName,
          jobId: e.i,
          shard,
          zeroDataRetention: Boolean(meta.f & F_ZDR),
          error,
        });
        tn.clearRange(dataRange.begin, dataRange.end);
        tn.set(
          ks.jobStatus(e.i),
          encodeJson({
            s: "failed",
            st: st.st,
            fa: now,
          } satisfies JobStatusRecord),
        );
        tn.set(
          ks.jobFailedReason(e.i),
          Buffer.from(failedReason.slice(0, DATA_CHUNK_BYTES), "utf8"),
        );
        if (meta.g && meta.f & F_GACC && this.groupOps) {
          await this.groupOps.terminalAccounting(
            tn,
            meta.g,
            e.i,
            "queued",
            "failed",
            !!(meta.f & F_COUNTABLE),
            now,
            txc,
          );
        }
        await releaseSlotsAndPromote(
          tn,
          ks,
          e,
          { team: true, key: true, crawl: true },
          now,
          txc,
        );
        if (!meta.g) {
          tn.set(
            ks.jobExpiry(
              timeBucket(e.i),
              now + FAILED_STANDALONE_RETENTION_MS,
              e.i,
            ),
            EMPTY,
          );
        }
        return "dropped";
      }

      const lock = randomUUID();
      const exp = now + (this.options.leaseMs ?? LEASE_MS);
      const rec: JobStatusRecord = { s: "active", l: lock, e: exp, st: st.st };
      tn.set(ks.jobStatus(e.i), encodeJson(rec));
      tn.set(ks.lease(timeBucket(e.i), exp, e.i), encodeJson({ l: lock }));
      if (e.g && e.f & F_COUNTABLE) {
        bumpGroupStatusCount(tn, ks, e.g, "queued", -1);
        bumpGroupStatusCount(tn, ks, e.g, "active", 1);
        setGroupJobIndex(tn, ks, e.g, e.i, true, "active");
      }

      return {
        id: e.i,
        status: "active" as const,
        createdAt: new Date(meta.c),
        priority: meta.p,
        data,
        lock,
        leaseExpiresAt: new Date(exp),
        ownerId: meta.o || undefined,
        groupId: meta.g,
      };
    });
  }

  // === Leases

  public async renewLock(
    id: string,
    lock: string,
    logger: Logger = _logger,
  ): Promise<boolean> {
    const oldExp = this.leaseExps.get(id);
    if (oldExp === undefined) {
      return false;
    }
    const ks = this.ks;
    const newExp = Date.now() + (this.options.leaseMs ?? LEASE_MS);
    try {
      await this.db.doTn(async tn => {
        // blind writes only; the sweeper validates the lock before reaping
        tn.clear(ks.lease(timeBucket(id), oldExp, id));
        tn.set(ks.lease(timeBucket(id), newExp, id), encodeJson({ l: lock }));
        // the lease index moved, keep the status record's expiry in sync for
        // observability; only the worker holding the lock writes this
        const st = decodeJson(
          await tn.snapshot().get(ks.jobStatus(id)),
          jobStatusRecordSchema,
          "nuq-fdb.jobStatus",
        );
        if (!st || st.s !== "active" || st.l !== lock) {
          throw new LockLostError();
        }
        tn.set(ks.jobStatus(id), encodeJson({ ...st, e: newExp }));
      });
    } catch (error) {
      if (error instanceof LockLostError) {
        this.leaseExps.delete(id);
        return false;
      }
      throw error;
    }
    this.leaseExps.set(id, newExp);
    return true;
  }

  // === Finish / fail

  public async jobFinish(
    id: string,
    lock: string,
    returnvalue: unknown,
    logger: Logger = _logger,
  ): Promise<boolean> {
    return this.finishOrFail(id, lock, "completed", returnvalue ?? null, null);
  }

  public async jobFail(
    id: string,
    lock: string,
    failedReason: string,
    logger: Logger = _logger,
  ): Promise<boolean> {
    return this.finishOrFail(id, lock, "failed", null, failedReason);
  }

  private async finishOrFail(
    id: string,
    lock: string,
    outcome: "completed" | "failed",
    returnvalue: unknown,
    failedReason: string | null,
  ): Promise<boolean> {
    const ks = this.ks;
    const ok = await this.db.doTn(async tn => {
      const txc = newTxContext();
      const now = Date.now();
      const st = decodeJson(
        await tn.get(ks.jobStatus(id)),
        jobStatusRecordSchema,
        "nuq-fdb.jobStatus",
      );
      if (!st) {
        return false;
      }
      // idempotency: a commit_unknown_result retry lands here
      if (st.s === outcome && st.l === lock) {
        return true;
      }
      if (st.s !== "active" || st.l !== lock) {
        return false;
      }
      const meta = decodeJson(
        await tn.get(ks.jobMeta(id)),
        jobMetaSchema,
        "nuq-fdb.jobMeta",
      );
      if (!meta) {
        return false;
      }

      const rec: JobStatusRecord = {
        s: outcome,
        l: lock,
        st: st.st,
        fa: now,
      };
      tn.set(ks.jobStatus(id), encodeJson(rec));
      if (st.e !== undefined) {
        tn.clear(ks.lease(timeBucket(id), st.e, id));
      }

      if (outcome === "completed") {
        if (
          returnvalue !== null &&
          this.storeReturnvalueInline() &&
          !(meta.f & F_ZDR)
        ) {
          const buf = Buffer.from(JSON.stringify(returnvalue), "utf8");
          chunkBuffer(buf, DATA_CHUNK_BYTES).forEach((chunk, ci) =>
            tn.set(ks.jobReturnvalue(id, ci), chunk),
          );
        }
      } else {
        tn.set(
          ks.jobFailedReason(id),
          Buffer.from((failedReason ?? "").slice(0, DATA_CHUNK_BYTES), "utf8"),
        );
      }

      // Shed job input data early when results are stored externally, and
      // always for ZDR. Group members keep input data outside ZDR so crawl
      // completion can recover crawl-scoped context via getGroupAnyJob.
      if (meta.f & F_ZDR || (this.storesResultsExternally() && !meta.g)) {
        const r = ks.jobDataRange(id);
        tn.clearRange(r.begin, r.end);
      }

      if (meta.g && meta.f & F_GACC && this.groupOps) {
        await this.groupOps.terminalAccounting(
          tn,
          meta.g,
          id,
          "active",
          outcome,
          !!(meta.f & F_COUNTABLE),
          now,
          txc,
        );
      }

      const entry: QueueEntry = {
        i: id,
        o: meta.o,
        g: meta.g,
        k: meta.k,
        p: meta.p,
        f: meta.f,
        c: meta.c,
        to: meta.to,
      };
      await releaseSlotsAndPromote(
        tn,
        ks,
        entry,
        { team: true, key: true, crawl: true },
        now,
        txc,
      );

      if (!meta.g) {
        const retention =
          outcome === "completed"
            ? COMPLETED_STANDALONE_RETENTION_MS
            : FAILED_STANDALONE_RETENTION_MS;
        tn.set(ks.jobExpiry(timeBucket(id), now + retention, id), EMPTY);
      }
      return true;
    });
    if (ok) {
      this.leaseExps.delete(id);
    }
    return ok;
  }

  // === Reads

  private async readJob(
    tn: Transaction,
    id: string,
  ): Promise<NuQFdbJob<JobData | null, JobReturnValue> | null> {
    const ks = this.ks;
    const snap = tn.snapshot();
    const [metaBuf, stBuf] = await Promise.all([
      snap.get(ks.jobMeta(id)),
      snap.get(ks.jobStatus(id)),
    ]);
    const meta = decodeJson(metaBuf, jobMetaSchema, "nuq-fdb.jobMeta");
    const st = decodeJson(stBuf, jobStatusRecordSchema, "nuq-fdb.jobStatus");
    if (!meta || !st) {
      return null;
    }
    const status = externalStatus(st.s);
    if (status === null) {
      return null;
    }

    const dataRange = ks.jobDataRange(id);
    const dataParts = await snap.getRangeAll(dataRange.begin, dataRange.end);
    const zeroDataRetention = Boolean(meta.f & F_ZDR);
    const data = decodeNullableJsonChunks(dataParts, this.options.decodeData, {
      queueName: this.queueName,
      jobId: id,
      field: "data",
      zeroDataRetention,
    });

    let returnvalue: JobReturnValue | undefined = undefined;
    if (st.s === "completed") {
      const rvRange = ks.jobReturnvalueRange(id);
      const rvParts = await snap.getRangeAll(rvRange.begin, rvRange.end);
      returnvalue = decodeOptionalJsonChunks(
        rvParts,
        this.options.decodeReturnvalue,
        {
          queueName: this.queueName,
          jobId: id,
          field: "returnvalue",
          zeroDataRetention,
        },
      );
    }
    let failedReason: string | undefined = undefined;
    if (st.s === "failed") {
      const frBuf = await snap.get(ks.jobFailedReason(id));
      failedReason = frBuf ? frBuf.toString("utf8") : undefined;
    }

    return {
      id,
      status,
      createdAt: new Date(meta.c),
      priority: meta.p,
      data,
      finishedAt: st.fa !== undefined ? new Date(st.fa) : undefined,
      returnvalue,
      failedReason,
      lock: st.s === "active" ? st.l : undefined,
      ownerId: meta.o || undefined,
      groupId: meta.g,
    };
  }

  public async getJob(
    id: string,
    logger: Logger = _logger,
  ): Promise<NuQFdbJob<JobData | null, JobReturnValue> | null> {
    return await this.db.doTn(async tn => this.readJob(tn, id));
  }

  // cheap existence probe used by the dual-backend router
  public async hasJob(id: string): Promise<boolean> {
    return await this.db.doTn(async tn => {
      const st = await tn.snapshot().get(this.ks.jobStatus(id));
      return st !== undefined && st !== null;
    });
  }

  public async getJobs(
    ids: Array<string>,
    logger: Logger = _logger,
  ): Promise<Array<NuQFdbJob<JobData | null, JobReturnValue>>> {
    if (ids.length === 0) {
      return [];
    }
    const out: Array<NuQFdbJob<JobData | null, JobReturnValue>> = [];
    const BATCH = 100;
    for (let i = 0; i < ids.length; i += BATCH) {
      const batch = ids.slice(i, i + BATCH);
      const jobs = await this.db.doTn(async tn =>
        Promise.all(batch.map(id => this.readJob(tn, id))),
      );
      out.push(
        ...jobs.filter(
          (j): j is NuQFdbJob<JobData | null, JobReturnValue> => j !== null,
        ),
      );
    }
    return out;
  }

  public async getJobsWithStatus(
    ids: Array<string>,
    status: NuQJobStatusCompat,
    logger: Logger = _logger,
  ): Promise<Array<NuQFdbJob<JobData | null, JobReturnValue>>> {
    return (await this.getJobs(ids, logger)).filter(j => j.status === status);
  }

  public async getJobsWithStatuses(
    ids: Array<string>,
    statuses: Array<NuQJobStatusCompat>,
    logger: Logger = _logger,
  ): Promise<Array<NuQFdbJob<JobData | null, JobReturnValue>>> {
    const set = new Set(statuses);
    return (await this.getJobs(ids, logger)).filter(j => set.has(j.status));
  }

  // === Remove

  public async removeJob(
    id: string,
    logger: Logger = _logger,
  ): Promise<boolean> {
    const ks = this.ks;
    return await this.db.doTn(async tn => {
      const txc = newTxContext();
      const now = Date.now();
      const st = decodeJson(
        await tn.get(ks.jobStatus(id)),
        jobStatusRecordSchema,
        "nuq-fdb.jobStatus",
      );
      if (!st || st.s === "cancelled") {
        return false;
      }
      const meta = decodeJson(
        await tn.get(ks.jobMeta(id)),
        jobMetaSchema,
        "nuq-fdb.jobMeta",
      );
      if (!meta) {
        return false;
      }
      const entry: QueueEntry = {
        i: id,
        o: meta.o,
        g: meta.g,
        k: meta.k,
        p: meta.p,
        f: meta.f,
        c: meta.c,
        to: meta.to,
      };
      const countable = !!(meta.f & F_COUNTABLE);
      const accountedGroupId =
        meta.f & F_GACC && this.groupOps ? meta.g : undefined;

      if (st.s === "pending") {
        const loc = st.loc;
        if (loc) {
          clearPendingPlacement(
            tn,
            ks,
            id,
            meta.o,
            meta.g,
            meta.k,
            loc,
            meta.to,
          );
          // key-pending and delayed jobs hold a crawl slot; team-pending jobs
          // hold a key slot on top
          if (loc.k !== "gq") {
            await releaseSlotsAndPromote(
              tn,
              ks,
              entry,
              { team: false, key: loc.k === "tq", crawl: true },
              now,
              txc,
            );
          }
        }
        if (accountedGroupId) {
          tn.clear(ks.groupJob(accountedGroupId, id));
          tn.add(ks.groupRemaining(accountedGroupId), MINUS_ONE);
          if (countable) {
            bumpGroupStatusCount(tn, ks, accountedGroupId, "pending", -1);
          }
          tn.set(ks.taskGroupFinish(accountedGroupId), EMPTY);
        }
        deleteJobRecords(tn, ks, id);
      } else if (st.s === "queued" || st.s === "active") {
        tn.set(
          ks.jobStatus(id),
          encodeJson({ s: "cancelled", st: st.st } satisfies JobStatusRecord),
        );
        if (st.s === "active" && st.e !== undefined) {
          tn.clear(ks.lease(timeBucket(id), st.e, id));
        }
        await releaseSlotsAndPromote(
          tn,
          ks,
          entry,
          { team: true, key: true, crawl: true },
          now,
          txc,
        );
        if (accountedGroupId) {
          tn.clear(ks.groupJob(accountedGroupId, id));
          tn.add(ks.groupRemaining(accountedGroupId), MINUS_ONE);
          if (countable) {
            bumpGroupStatusCount(tn, ks, accountedGroupId, st.s, -1);
          }
          tn.set(ks.taskGroupFinish(accountedGroupId), EMPTY);
        }
        // status tombstone stays for take-side dedupe; sweeper GCs the records
        tn.set(
          ks.jobExpiry(
            timeBucket(id),
            now + COMPLETED_STANDALONE_RETENTION_MS,
            id,
          ),
          EMPTY,
        );
      } else {
        // terminal: drop the records, like the PG row delete
        if (accountedGroupId) {
          tn.clear(ks.groupJob(accountedGroupId, id));
          if (countable) {
            bumpGroupStatusCount(tn, ks, accountedGroupId, st.s, -1);
          }
        }
        deleteJobRecords(tn, ks, id);
      }
      return true;
    });
  }

  public async removeJobs(
    ids: Array<string>,
    logger: Logger = _logger,
  ): Promise<void> {
    for (const id of ids) {
      await this.removeJob(id, logger);
    }
  }

  // === waitForJob

  public async waitForJob(
    id: string,
    timeout: number | null,
    logger: Logger = _logger,
  ): Promise<JobReturnValue | null> {
    const ks = this.ks;
    const deadline = timeout !== null ? Date.now() + timeout : null;
    while (true) {
      const { st, watch } = await this.db.doTn(async tn => {
        const stBuf = await tn.get(ks.jobStatus(id));
        const st = decodeJson(
          stBuf,
          jobStatusRecordSchema,
          "nuq-fdb.jobStatus",
        );
        if (
          st &&
          (st.s === "completed" || st.s === "failed" || st.s === "cancelled")
        ) {
          return { st, watch: null };
        }
        return { st, watch: tn.watch(ks.jobStatus(id)) };
      });

      if (!st) {
        if (watch) {
          watch.cancel();
        }
        throw new Error("Job raced out while waiting for it");
      }

      if (st.s === "completed") {
        if (watch) {
          watch.cancel();
        }
        const job = await this.getJob(id, logger);
        if (!job) {
          throw new Error("Job raced out while waiting for it");
        }
        return job.returnvalue ?? null;
      }
      if (st.s === "failed") {
        if (watch) {
          watch.cancel();
        }
        const job = await this.getJob(id, logger);
        throw new Error(job?.failedReason ?? "Job failed");
      }
      if (st.s === "cancelled") {
        if (watch) {
          watch.cancel();
        }
        throw new Error("Job raced out while waiting for it");
      }

      if (!watch) {
        continue;
      }

      const remaining = deadline !== null ? deadline - Date.now() : null;
      if (remaining !== null && remaining <= 0) {
        watch.cancel();
        throw new Error("Timed out");
      }

      const fired = await Promise.race([
        watch.promise.then(() => true),
        new Promise<false>(resolve => {
          setTimeout(
            () => resolve(false),
            remaining !== null ? Math.min(remaining, 30_000) : 30_000,
          );
        }),
      ]);
      if (!fired) {
        watch.cancel();
        if (deadline !== null && Date.now() >= deadline) {
          throw new Error("Timed out");
        }
      }
    }
  }

  // === Group-scoped reads

  public async getGroupNumericStats(
    groupId: string,
    logger: Logger = _logger,
  ): Promise<Record<NuQJobStatusCompat, number>> {
    const ks = this.ks;
    return await this.db.doTn(async tn => {
      const r = ks.groupStatusCountRange(groupId);
      const counts = await tn.snapshot().getRangeAll(r.begin, r.end);
      const out: Record<NuQJobStatusCompat, number> = {
        queued: 0,
        active: 0,
        completed: 0,
        failed: 0,
        backlog: 0,
      };
      for (const [key, value] of counts) {
        const status = ks.unpackId(key);
        const n = Math.max(0, decodeI64(value));
        if (status === "pending") {
          out.backlog += n;
        } else if (status !== "cancelled") {
          const parsedStatus = safeParseLogged(
            nuqJobStatusCompatSchema,
            status,
            "nuq-fdb.groupStatusCount",
          );
          if (parsedStatus.success) {
            out[parsedStatus.data] += n;
          }
        }
      }
      return out;
    });
  }

  public async getGroupAnyJob(
    groupId: string,
    ownerId: string,
    logger: Logger = _logger,
  ): Promise<NuQFdbJob<JobData | null, JobReturnValue> | null> {
    const ks = this.ks;
    const owner = normalizeOwnerId(ownerId);
    const candidateId = await this.db.doTn(async tn => {
      const r = ks.groupJobRange(groupId);
      let begin: Buffer | KeySelector<Buffer> = r.begin;
      // scan for the first countable (single_urls) member
      for (let scanned = 0; scanned < 2000;) {
        const batch = await tn
          .snapshot()
          .getRangeAll(begin, r.end, { limit: 200 });
        if (batch.length === 0) {
          return null;
        }
        for (const [key, value] of batch) {
          const gj = decodeJson(
            value,
            groupJobIndexValueSchema,
            "nuq-fdb.groupJobIndex",
          );
          if (gj?.m === 1) {
            return ks.unpackId(key);
          }
        }
        scanned += batch.length;
        const lastEntry = batch.at(-1);
        if (!lastEntry) {
          return null;
        }
        const lastKey = lastEntry[0];
        begin = {
          key: lastKey,
          orEqual: true,
          offset: 1,
          _isKeySelector: true,
        };
      }
      return null;
    });
    if (!candidateId) {
      return null;
    }
    const job = await this.getJob(candidateId, logger);
    if (!job) {
      return null;
    }
    if (owner !== null && job.ownerId !== owner) {
      return null;
    }
    return job;
  }

  public async getGroupJobs(
    groupId: string,
    status: "completed" | "failed",
    limit?: number,
    offset = 0,
    logger: Logger = _logger,
  ): Promise<Array<NuQFdbJob<JobData | null, JobReturnValue>>> {
    const ks = this.ks;
    if (status === "failed") {
      const r = ks.groupJobRange(groupId);
      const ids: Array<string> = [];
      const target = limit === undefined ? Infinity : offset + limit;
      let begin: Buffer | KeySelector<Buffer> = r.begin;

      while (ids.length < target) {
        const rows = await this.db.doTn(async tn =>
          tn.snapshot().getRangeAll(begin, r.end, { limit: 500 }),
        );
        for (const [key, value] of rows) {
          const groupJob = decodeJson(
            value,
            groupJobIndexValueSchema,
            "nuq-fdb.groupJobIndex",
          );
          if (groupJob?.m === 1 && groupJob.s === "failed") {
            ids.push(ks.unpackId(key));
            if (ids.length === target) {
              break;
            }
          }
        }
        if (rows.length < 500 || ids.length === target) {
          break;
        }
        const lastRow = rows.at(-1);
        if (!lastRow) {
          break;
        }
        begin = {
          key: lastRow[0],
          orEqual: true,
          offset: 1,
          _isKeySelector: true,
        };
      }

      return (await this.getJobs(ids.slice(offset), logger)).filter(
        job => job.status === "failed",
      );
    }

    const ids = await this.db.doTn(async tn => {
      const r = ks.groupDoneRange(groupId);
      const rows =
        limit === undefined
          ? await tn.snapshot().getRangeAll(r.begin, r.end)
          : await tn
              .snapshot()
              .getRangeAll(r.begin, r.end, { limit: offset + limit });
      return rows
        .slice(offset, limit === undefined ? undefined : offset + limit)
        .map(([, value]) => value.toString("utf8"));
    });
    const jobs = await this.getJobs(ids, logger);
    const byId = new Map(jobs.map(j => [j.id, j]));
    return ids
      .map(id => byId.get(id))
      .filter(
        (j): j is NuQFdbJob<JobData | null, JobReturnValue> =>
          !!j && j.status === "completed",
      );
  }

  // === Introspection used by status/admin endpoints

  public async getTeamActiveCount(teamId: string): Promise<number> {
    const owner = normalizeOwnerId(teamId);
    if (owner === null) {
      return 0;
    }
    return await this.db.doTn(async tn =>
      Math.max(
        0,
        decodeI64(await tn.snapshot().get(this.ks.teamActive(owner))),
      ),
    );
  }

  public async getTeamActiveCounts(): Promise<Map<string, number>> {
    const ks = this.ks;
    return await this.db.doTn(async tn => {
      const r = ks.teamActiveIndexRange();
      const rows = await tn.snapshot().getRangeAll(r.begin, r.end);
      const counts = new Map<string, number>();
      for (const [key, value] of rows) {
        const parts = ks.unpack(key);
        const teamId = parts[3];
        if (typeof teamId !== "string") {
          continue;
        }
        const count = Math.max(0, decodeI64(value));
        if (count > 0) {
          counts.set(teamId, count);
        }
      }
      return counts;
    });
  }

  public async getTeamPendingCount(teamId: string): Promise<number> {
    const owner = normalizeOwnerId(teamId);
    if (owner === null) {
      return 0;
    }
    return await this.db.doTn(async tn =>
      Math.max(
        0,
        decodeI64(await tn.snapshot().get(this.ks.teamPendingCount(owner))),
      ),
    );
  }

  public async getWorkerLoadCount(): Promise<number> {
    const ks = this.ks;
    return await this.db.doTn(async tn => {
      const [readyRows, activeRows] = await Promise.all([
        tn
          .snapshot()
          .getRangeAll(
            ks.readyShardCountRange().begin,
            ks.readyShardCountRange().end,
          ),
        tn.snapshot().getRangeAll(ks.leaseRange().begin, ks.leaseRange().end),
      ]);
      const queued = readyRows.reduce(
        (sum, [, value]) => sum + Math.max(0, decodeI64(value)),
        0,
      );
      return queued + activeRows.length;
    });
  }

  private async getMetricCounts(): Promise<Record<NuQJobStatusCompat, number>> {
    const ks = this.ks;
    return await this.db.doTn(async tn => {
      const [readyRows, activeRows, teamRows] = await Promise.all([
        tn
          .snapshot()
          .getRangeAll(
            ks.readyShardCountRange().begin,
            ks.readyShardCountRange().end,
          ),
        tn.snapshot().getRangeAll(ks.leaseRange().begin, ks.leaseRange().end),
        tn.snapshot().getRangeAll(ks.teamRange().begin, ks.teamRange().end),
      ]);

      const queued = readyRows.reduce(
        (sum, [, value]) => sum + Math.max(0, decodeI64(value)),
        0,
      );

      let backlog = 0;
      for (const [key, value] of teamRows) {
        const parts = ks.unpack(key);
        if (parts[4] !== "pend") {
          continue;
        }
        backlog += Math.max(0, decodeI64(value));
      }

      return {
        queued,
        active: activeRows.length,
        completed: 0,
        failed: 0,
        backlog,
      };
    });
  }

  public async getMetrics(): Promise<string> {
    const metricName = `nuq_fdb_queue_${this.queueName.replaceAll(/[^a-zA-Z0-9_]/g, "_")}_job_count`;
    const statusCounts = await this.getMetricCounts();
    return `# HELP ${metricName} Number of FDB jobs in each status\n# TYPE ${metricName} gauge\n${(
      [
        "queued",
        "active",
        "completed",
        "failed",
        "backlog",
      ] satisfies Array<NuQJobStatusCompat>
    )
      .map(
        status => `${metricName}{status="${status}"} ${statusCounts[status]}`,
      )
      .join("\n")}\n`;
  }
}

export class NuQFdbQueue extends TypedNuQFdbQueue<
  NuQFdbDefaultJobData,
  NuQFdbDefaultReturnValue,
  JsonObject
> {
  constructor(queueName: string, options: NuQFdbBaseQueueOptions) {
    super(queueName, {
      ...options,
      decodeData: decodeDefaultJobData,
      decodeReturnvalue: decodeDefaultReturnValue,
    });
  }
}

class LockLostError extends Error {}
