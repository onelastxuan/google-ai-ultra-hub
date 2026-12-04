import { createPipeline, logQuota } from "../mcp-server/lib/store.mjs";

const raw = process.argv[2];
if (!raw) {
  console.error("Missing worker payload");
  process.exit(1);
}

const { stateDir, batchId, indices } = JSON.parse(raw);
const metrics = { eexistRetries: 0 };
const errors = [];
let succeeded = 0;
let quotaWrites = 0;

const tasks = indices.map(async (idx) => {
  const id = `${batchId}_${idx}`;
  try {
    await createPipeline(
      {
        id,
        workflow: idx % 2 === 0 ? "flow_batch" : "whisk_to_flow",
        title: `Stress Worker #${idx} (PID ${process.pid})`,
        metadata: { batchId, idx, writer: `worker-${process.pid}` },
      },
      { dataDir: stateDir, metrics }
    );
    if (idx % 2 === 0) {
      await logQuota(
        {
          kind: "flow_credits",
          remaining: Math.max(0, 2000 - idx * 5),
          total: 2000,
          note: `${batchId}:quota:${idx}`,
          source: `stress-worker-${process.pid}`,
        },
        { dataDir: stateDir, metrics }
      );
      quotaWrites += 1;
    }
    succeeded += 1;
  } catch (err) {
    errors.push(err instanceof Error ? err.message : String(err));
  }
});

await Promise.all(tasks);
process.stdout.write(
  JSON.stringify({
    pid: process.pid,
    succeeded,
    quotaWrites,
    eexistRetries: metrics.eexistRetries,
    errors,
  }) + "\n"
);
