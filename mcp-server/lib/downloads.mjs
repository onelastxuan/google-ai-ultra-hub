import crypto from "node:crypto";
import fs from "node:fs";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";

const IN_PROGRESS_SUFFIXES = [".crdownload", ".tmp", ".part", ".download"];

/**
 * Detect actual media/archive extension from the first 12 magic bytes.
 * Prevents Chrome extensionless downloads from being mislabeled (e.g. PNG saved as .mp4).
 */
export function detectMagicExtension(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 4) return null;

  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) {
    return ".png";
  }
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return ".jpg";
  }
  if (buf[0] === 0x50 && buf[1] === 0x4b && buf[2] === 0x03 && buf[3] === 0x04) {
    return ".zip";
  }
  if (buf.length >= 6) {
    const head6 = buf.subarray(0, 6).toString("ascii");
    if (head6 === "GIF87a" || head6 === "GIF89a") return ".gif";
  }
  if (buf.length >= 12) {
    const riff = buf.subarray(0, 4).toString("ascii");
    const webp = buf.subarray(8, 12).toString("ascii");
    if (riff === "RIFF" && webp === "WEBP") return ".webp";
    const ftyp = buf.subarray(4, 8).toString("ascii");
    if (ftyp === "ftyp") return ".mp4";
  }
  return null;
}

async function readHeadBytes(filePath, length = 12) {
  const handle = await fsp.open(filePath, "r");
  try {
    const buffer = Buffer.alloc(length);
    const { bytesRead } = await handle.read(buffer, 0, length, 0);
    return buffer.subarray(0, bytesRead);
  } finally {
    await handle.close();
  }
}

function computeSha256(filePath) {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash("sha256");
    const stream = fs.createReadStream(filePath);
    stream.on("error", reject);
    stream.on("data", (chunk) => hash.update(chunk));
    stream.on("end", () => resolve(hash.digest("hex")));
  });
}

function normalizePathKey(filePath) {
  const resolved = path.resolve(filePath);
  return process.platform === "win32" ? resolved.toLowerCase() : resolved;
}

function sanitizeStem(stem) {
  const cleaned = String(stem || "flow-output")
    .replace(/[^a-zA-Z0-9._-]+/g, "_")
    .replace(/^_+|_+$/g, "");
  return cleaned || "flow-output";
}

function isInProgressName(name) {
  const lower = name.toLowerCase();
  if (lower.startsWith(".")) return true;
  return IN_PROGRESS_SUFFIXES.some((suffix) => lower.endsWith(suffix));
}

/**
 * Scan one or more watch directories (default: ~/Downloads), filter out already
 * known files and partial downloads, identify real media types via magic bytes,
 * and copy newly arrived files cleanly into `outputDir`.
 */
export async function collectDownloadedMedia({
  watchDirs,
  outputDir,
  targetStem = "flow-output",
  knownFiles = [],
} = {}) {
  if (!outputDir || typeof outputDir !== "string" || !outputDir.trim()) {
    throw new Error("outputDir is required");
  }

  const dirs =
    Array.isArray(watchDirs) && watchDirs.length > 0
      ? watchDirs.map((d) => path.resolve(d))
      : [path.join(os.homedir(), "Downloads")];
  const knownSet = new Set(knownFiles.map((f) => normalizePathKey(f)));
  const resolvedOut = path.resolve(outputDir);
  await fsp.mkdir(resolvedOut, { recursive: true });

  const collected = [];
  const skipped = [];
  const baseStem = sanitizeStem(targetStem);

  for (const dir of dirs) {
    let entries;
    try {
      entries = await fsp.readdir(dir, { withFileTypes: true });
    } catch (err) {
      if (err && err.code === "ENOENT") continue;
      throw err;
    }

    for (const entry of entries) {
      if (!entry.isFile()) continue;
      const srcPath = path.join(dir, entry.name);
      if (knownSet.has(normalizePathKey(srcPath))) {
        skipped.push({ srcPath, reason: "known" });
        continue;
      }
      if (isInProgressName(entry.name)) {
        skipped.push({ srcPath, reason: "in_progress" });
        continue;
      }

      const head = await readHeadBytes(srcPath, 12);
      const magicExt = detectMagicExtension(head);
      const fallbackExt = path.extname(entry.name).toLowerCase();
      const finalExt = magicExt || fallbackExt || ".bin";

      const suffix = collected.length === 0 ? "" : `-${collected.length + 1}`;
      const destPath = path.join(resolvedOut, `${baseStem}${suffix}${finalExt}`);
      await fsp.copyFile(srcPath, destPath);
      const [stat, sha256] = await Promise.all([fsp.stat(destPath), computeSha256(destPath)]);

      collected.push({
        srcPath,
        destPath,
        bytes: stat.size,
        detectedExt: magicExt,
        finalExt,
        sha256,
      });
    }
  }

  return {
    outputDir: resolvedOut,
    watchDirs: dirs,
    collected,
    skipped,
  };
}
