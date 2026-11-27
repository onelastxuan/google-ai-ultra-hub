import crypto from "node:crypto";
import fs from "node:fs";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";

export const DEFAULT_MAX_BYTES = 50 * 1024 * 1024; // 50 MB

const IMAGE_EXTENSIONS = new Set([".png", ".jpg", ".jpeg", ".webp", ".gif"]);
const DOCUMENT_EXTENSIONS = new Set([".pdf", ".md", ".txt", ".csv"]);
const ANY_EXTENSIONS = new Set([...IMAGE_EXTENSIONS, ...DOCUMENT_EXTENSIONS]);

const ALLOWED_EXTENSION_MAP = {
  image: IMAGE_EXTENSIONS,
  document: DOCUMENT_EXTENSIONS,
  any: ANY_EXTENSIONS,
};

export function resolveStagingDir(options = {}) {
  const dir =
    options.stagingDir ||
    process.env.ULTRA_HUB_STAGING_DIR ||
    path.join(os.homedir(), ".chrome-live-antigravity", "uploads");
  return path.resolve(dir);
}

function sanitizeBaseName(baseName) {
  const cleaned = baseName
    .replace(/[^a-zA-Z0-9._-]+/g, "_")
    .replace(/^_+|_+$/g, "");
  return cleaned || "asset";
}

function computeFileSha256(filePath) {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash("sha256");
    const stream = fs.createReadStream(filePath);
    stream.on("error", reject);
    stream.on("data", (chunk) => hash.update(chunk));
    stream.on("end", () => resolve(hash.digest("hex")));
  });
}

/**
 * Validate, hash, and stage a local file into ULTRA_HUB_STAGING_DIR.
 */
export async function stageAsset({
  sourcePath,
  target = null,
  allowedKind = "any",
  maxBytes = DEFAULT_MAX_BYTES,
  stagingDir,
} = {}) {
  if (!sourcePath || typeof sourcePath !== "string" || !sourcePath.trim()) {
    throw new Error("sourcePath is required and must be a non-empty string");
  }
  if (!Object.prototype.hasOwnProperty.call(ALLOWED_EXTENSION_MAP, allowedKind)) {
    throw new Error(
      `Invalid allowedKind "${allowedKind}". Expected one of: image, document, any`
    );
  }
  if (typeof maxBytes !== "number" || !Number.isFinite(maxBytes) || maxBytes <= 0) {
    throw new Error("maxBytes must be a positive number");
  }

  const resolvedSource = path.resolve(sourcePath);
  let stat;
  try {
    stat = await fsp.stat(resolvedSource);
  } catch (err) {
    if (err && err.code === "ENOENT") {
      throw new Error(`Source file does not exist: ${resolvedSource}`);
    }
    throw err;
  }

  if (!stat.isFile()) {
    throw new Error(`Source path is not a regular file: ${resolvedSource}`);
  }

  if (stat.size > maxBytes) {
    throw new Error(
      `File size (${stat.size} bytes) exceeds maximum allowed limit (${maxBytes} bytes)`
    );
  }

  const ext = path.extname(resolvedSource).toLowerCase();
  const allowedSet = ALLOWED_EXTENSION_MAP[allowedKind];
  if (!ext || !allowedSet.has(ext)) {
    throw new Error(
      `Disallowed file extension "${ext || "(none)"}" for kind "${allowedKind}". Allowed: ${Array.from(allowedSet).join(", ")}`
    );
  }

  const sha256 = await computeFileSha256(resolvedSource);
  const hash8 = sha256.slice(0, 8);
  const rawBase = path.basename(resolvedSource, path.extname(resolvedSource));
  const safeBase = sanitizeBaseName(rawBase);
  const fileName = `${safeBase}-${hash8}${ext}`;

  const resolvedStagingDir = resolveStagingDir({ stagingDir });
  await fsp.mkdir(resolvedStagingDir, { recursive: true });

  const stagedPath = path.join(resolvedStagingDir, fileName);
  const tempPath = path.join(
    resolvedStagingDir,
    `.${fileName}.tmp-${process.pid}-${crypto.randomBytes(4).toString("hex")}`
  );

  await fsp.copyFile(resolvedSource, tempPath);
  try {
    await fsp.rename(tempPath, stagedPath);
  } catch (err) {
    await fsp.rm(tempPath, { force: true }).catch(() => {});
    throw err;
  }

  return {
    stagedPath,
    fileName,
    bytes: stat.size,
    sha256,
    allowedKind,
    target,
  };
}
