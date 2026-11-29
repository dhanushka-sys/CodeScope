import { Buffer } from "node:buffer";
import { Transform, type Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { createGunzip } from "node:zlib";
import { extract } from "tar-stream";

export interface ArchiveLimits {
  readonly maxCompressedBytes: number;
  readonly maxExpandedBytes: number;
  readonly maxEntries: number;
  readonly maxFiles: number;
  readonly maxFileBytes: number;
}

export const DEFAULT_ARCHIVE_LIMITS: Readonly<ArchiveLimits> = Object.freeze({
  maxCompressedBytes: 20 * 1024 * 1024,
  maxExpandedBytes: 100 * 1024 * 1024,
  maxEntries: 10_000,
  maxFiles: 1_000,
  maxFileBytes: 2 * 1024 * 1024,
});

export interface ArchiveFile {
  readonly path: string;
  readonly text: string;
  readonly byteLength: number;
}

export interface ArchiveMetrics {
  readonly source?: "git-tree";
  readonly compressedBytes: number;
  readonly expandedBytes: number;
  readonly entryCount: number;
  readonly retainedFileCount: number;
  readonly skippedFileCount: number;
}

export interface RepositoryArchive {
  readonly files: readonly ArchiveFile[];
  readonly metrics: ArchiveMetrics;
}

export class ArchiveValidationError extends Error {
  constructor(
    readonly code: "INVALID_ARCHIVE" | "UNSAFE_ENTRY" | "LIMIT_EXCEEDED",
    message: string,
    options?: ErrorOptions,
  ) {
    super(message, options);
    this.name = "ArchiveValidationError";
  }
}

const excludedDirectories = new Set([
  ".git",
  ".gradle",
  ".next",
  ".turbo",
  "build",
  "coverage",
  "dist",
  "node_modules",
  "out",
  "target",
]);
// oxlint-disable-next-line no-control-regex -- reject control characters in repository paths
const unsafeNameCharacters = /[\u0000-\u001f\u007f\ufffd<>:"|?*\\]/u;
const windowsDeviceName = /^(?:AUX|CON|NUL|PRN|COM[1-9¹²³]|LPT[1-9¹²³])(?:\.|$)/iu;
const tarBlockBytes = 512;
const maxPaxBytes = 16 * 1024;
const supportedPaxKeys = new Set([
  "atime", "charset", "comment", "ctime", "gid", "gname", "mtime", "path", "size", "uid", "uname",
]);

interface RegisteredPath {
  readonly segment: string;
  readonly kind: "file" | "directory";
  listed: boolean;
  children?: Map<string, RegisteredPath>;
}

export function resolveArchiveLimits(overrides: Partial<ArchiveLimits> = {}): ArchiveLimits {
  const limits = { ...DEFAULT_ARCHIVE_LIMITS, ...overrides };

  for (const [key, value] of Object.entries(limits)) {
    if (!Number.isSafeInteger(value) || value < 1) {
      throw new RangeError(`${key} must be a positive safe integer.`);
    }
  }

  return limits;
}

export async function readRepositoryArchive(
  input: Readable,
  limitOverrides?: Partial<ArchiveLimits>,
  skipOversizedFiles = false,
): Promise<RepositoryArchive> {
  const limits = resolveArchiveLimits(limitOverrides);
  const compressed = countBytes(limits.maxCompressedBytes, "Compressed archive");
  const expanded = countBytes(limits.maxExpandedBytes, "Expanded archive");
  const framing = validateTarFraming(limits.maxEntries);
  const archive = extract();
  const paths = new Map<string, RegisteredPath>();
  const files: ArchiveFile[] = [];
  const decoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
  let root: string | undefined;
  let skippedFileCount = 0;

  async function collectEntries(): Promise<void> {
    for await (const entry of archive) {
      const { name, type, size, linkname } = entry.header;
      if ((type !== "file" && type !== "directory") || linkname) {
        throw new ArchiveValidationError(
          "UNSAFE_ENTRY",
          "Archive contains an unsupported entry type such as a symbolic link, hard link, or special file. Only regular files and directories are accepted.",
        );
      }

      if (!Number.isSafeInteger(size) || size < 0 || (type === "directory" && size !== 0)) {
        throw new ArchiveValidationError("INVALID_ARCHIVE", "Archive contains an invalid entry size.");
      }

      const segments = readPathSegments(name, type === "directory");
      const entryRoot = segments[0];
      if ((root !== undefined && root !== entryRoot) || (segments.length === 1 && type === "file")) {
        throw new ArchiveValidationError("UNSAFE_ENTRY", "Archive entries must share one directory root.");
      }
      root = entryRoot;
      registerPath(paths, segments, type);

      if (type === "directory") continue;

      const path = segments.slice(1).join("/");
      const sourceFile = isSourceFile(path);
      if (sourceFile && size > limits.maxFileBytes && !skipOversizedFiles) {
        throw new ArchiveValidationError("LIMIT_EXCEEDED", `Archive entry exceeds the per-file byte limit of ${limits.maxFileBytes} bytes.`);
      }
      const retain = sourceFile && size <= limits.maxFileBytes;

      const chunks: Uint8Array[] = [];
      let byteLength = 0;

      for await (const chunk of entry as AsyncIterable<Uint8Array>) {
        byteLength += chunk.byteLength;
        if (byteLength > size) {
          throw new ArchiveValidationError("INVALID_ARCHIVE", "Archive entry exceeds its declared size.");
        }
        if (retain) chunks.push(chunk);
      }

      if (byteLength !== size) {
        throw new ArchiveValidationError("INVALID_ARCHIVE", "Archive entry ended before its declared size.");
      }

      const text = retain ? decodeSource(decoder, chunks, byteLength) : undefined;
      if (text === undefined) {
        skippedFileCount += 1;
        continue;
      }

      if (files.length === limits.maxFiles) {
        throw new ArchiveValidationError("LIMIT_EXCEEDED", `Archive exceeds the retained file limit of ${limits.maxFiles} source files.`);
      }
      files.push({ path, text, byteLength });
    }
  }

  // tar-stream's streamx writer implements the Node pipeline protocol.
  const writing = pipeline(
    input,
    compressed.stream,
    createGunzip(),
    expanded.stream,
    framing.stream,
    archive as unknown as NodeJS.WritableStream,
  );
  const outcomes = await Promise.allSettled([writing, collectEntries()]);
  for (const outcome of outcomes) {
    if (outcome.status === "rejected" && outcome.reason instanceof ArchiveValidationError) {
      throw outcome.reason;
    }
  }
  for (const outcome of outcomes) {
    if (outcome.status === "rejected") {
      throw new ArchiveValidationError("INVALID_ARCHIVE", "Archive is not a valid gzip-compressed tar.", {
        cause: outcome.reason,
      });
    }
  }
  if (root === undefined) {
    throw new ArchiveValidationError("INVALID_ARCHIVE", "Archive has no repository root.");
  }

  files.sort((left, right) => (left.path < right.path ? -1 : Number(left.path > right.path)));
  return {
    files,
    metrics: {
      compressedBytes: compressed.bytes(),
      expandedBytes: expanded.bytes(),
      entryCount: framing.entryCount(),
      retainedFileCount: files.length,
      skippedFileCount,
    },
  };
}

function countBytes(limit: number, label: string): { stream: Transform; bytes: () => number } {
  let count = 0;
  const stream = new Transform({
    transform(chunk: Buffer, _encoding, callback) {
      count += chunk.byteLength;
      if (count > limit) {
        callback(new ArchiveValidationError("LIMIT_EXCEEDED", `${label} exceeds its byte limit.`));
        return;
      }
      callback(null, chunk);
    },
  });
  return { stream, bytes: () => count };
}

function validateTarFraming(maxEntries: number): { stream: Transform; entryCount: () => number } {
  const header = Buffer.alloc(tarBlockBytes);
  let headerBytes = 0;
  let remainingBody = 0;
  let remainingPadding = 0;
  let paxBody: Buffer | undefined;
  let globalPax = false;
  let nextEntryPax: { size?: number } | undefined;
  let entries = 0;
  let zeroBlocks = 0;

  function acceptHeader(): void {
    if (header.every((byte) => byte === 0)) {
      if (nextEntryPax !== undefined) throw malformedFraming();
      zeroBlocks += 1;
      return;
    }
    if (zeroBlocks > 0) throw malformedFraming();
    entries += 1;
    if (entries > maxEntries) {
      throw new ArchiveValidationError("LIMIT_EXCEEDED", "Archive exceeds the entry limit.");
    }

    const sizeField = header.toString("latin1", 124, 136).replace(/^ +|[\0 ]+$/gu, "");
    if (!/^[0-7]+$/u.test(sizeField)) throw malformedFraming();
    const rawSize = Number.parseInt(sizeField, 8);
    const type = header[156];
    globalPax = type === 103; // g
    const localPax = type === 120; // x
    if (type === 75 || type === 76 || type === 78) {
      throw new ArchiveValidationError("INVALID_ARCHIVE", "GNU long names are unsupported. Use USTAR/PAX.");
    }

    if (globalPax || localPax) {
      if (nextEntryPax !== undefined || rawSize === 0 || rawSize > maxPaxBytes) {
        throw malformedFraming();
      }
      paxBody = Buffer.alloc(rawSize);
      remainingBody = rawSize;
    } else {
      remainingBody = nextEntryPax?.size ?? rawSize;
      nextEntryPax = undefined;
    }
    remainingPadding = (tarBlockBytes - remainingBody % tarBlockBytes) % tarBlockBytes;
  }

  // Validate metadata before passing its final bytes to the tar parser.
  const stream = new Transform({
    transform(chunk: Buffer, _encoding, callback) {
      try {
        let offset = 0;
        while (offset < chunk.byteLength) {
          if (remainingBody > 0) {
            const read = Math.min(remainingBody, chunk.byteLength - offset);
            if (paxBody) chunk.copy(paxBody, paxBody.byteLength - remainingBody, offset, offset + read);
            offset += read;
            remainingBody -= read;
            if (remainingBody === 0 && paxBody) {
              const pax = readPaxMetadata(paxBody, globalPax);
              if (!globalPax) nextEntryPax = pax;
              paxBody = undefined;
            }
          } else if (remainingPadding > 0) {
            const read = Math.min(remainingPadding, chunk.byteLength - offset);
            offset += read;
            remainingPadding -= read;
          } else {
            const read = Math.min(tarBlockBytes - headerBytes, chunk.byteLength - offset);
            chunk.copy(header, headerBytes, offset, offset + read);
            offset += read;
            headerBytes += read;
            if (headerBytes === tarBlockBytes) {
              acceptHeader();
              headerBytes = 0;
            }
          }
        }
        callback(null, chunk);
      } catch (error) {
        callback(error as Error);
      }
    },
    flush(callback) {
      callback(zeroBlocks >= 2 && headerBytes === 0 ? null : malformedFraming());
    },
  });
  return { stream, entryCount: () => entries };
}

function readPaxMetadata(body: Buffer, global: boolean): { size?: number } {
  const seen = new Set<string>();
  const decoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
  let size: number | undefined;
  let start = 0;
  while (start < body.byteLength) {
    const separator = body.indexOf(32, start);
    if (separator === -1) throw malformedFraming();
    const lengthField = body.toString("latin1", start, separator);
    if (!/^[1-9][0-9]{0,4}$/u.test(lengthField)) throw malformedFraming();
    const end = start + Number(lengthField);
    if (end < separator + 4 || end > body.byteLength || body[end - 1] !== 10) {
      throw malformedFraming();
    }
    const record = decoder.decode(body.subarray(separator + 1, end - 1));
    const equal = record.indexOf("=");
    const key = record.slice(0, equal);
    const value = record.slice(equal + 1);
    if (key === "linkpath") {
      throw new ArchiveValidationError("UNSAFE_ENTRY", "Archive contains a link target.");
    }
    if (
      equal < 1 || !supportedPaxKeys.has(key) || seen.has(key) ||
      value.includes("\0") || (global && (key === "path" || key === "size"))
    ) {
      throw malformedFraming();
    }
    seen.add(key);
    if (key === "size") {
      size = Number(value);
      if (!/^(?:0|[1-9][0-9]*)$/u.test(value) || !Number.isSafeInteger(size)) {
        throw malformedFraming();
      }
    }
    start = end;
  }
  return size === undefined ? {} : { size };
}

function malformedFraming(): ArchiveValidationError {
  return new ArchiveValidationError("INVALID_ARCHIVE", "Archive contains invalid tar framing or metadata.");
}

function readPathSegments(name: string, directory: boolean): [string, ...string[]] {
  const path = directory && name.endsWith("/") ? name.slice(0, -1) : name;
  if (path.length > 4_096 || unsafeNameCharacters.test(path)) {
    throw new ArchiveValidationError("UNSAFE_ENTRY", "Archive contains an unsafe path.");
  }

  const [first, ...rest] = path.split("/");
  const segments = [first ?? "", ...rest] as [string, ...string[]];
  if (segments.length > 64 || segments.some(isUnsafeSegment)) {
    throw new ArchiveValidationError("UNSAFE_ENTRY", "Archive contains an unsafe path.");
  }
  return segments;
}

function isUnsafeSegment(segment: string): boolean {
  return (
    segment.length === 0 ||
    segment === "." ||
    segment === ".." ||
    segment.endsWith(".") ||
    segment.endsWith(" ") ||
    windowsDeviceName.test(segment)
  );
}

function registerPath(
  root: Map<string, RegisteredPath>,
  segments: readonly string[],
  type: "file" | "directory",
): void {
  let siblings = root;
  for (const [index, segment] of segments.entries()) {
    const last = index === segments.length - 1;
    const kind = last ? type : "directory";
    const key = segment.normalize("NFC").toLowerCase();
    const entry: RegisteredPath = siblings.get(key) ?? { segment, kind, listed: false };

    if (entry.segment !== segment || entry.kind !== kind || (last && entry.listed)) {
      throw new ArchiveValidationError("UNSAFE_ENTRY", "Archive contains conflicting or duplicate paths.");
    }
    siblings.set(key, entry);

    if (last) {
      entry.listed = true;
    } else {
      entry.children ??= new Map();
      siblings = entry.children;
    }
  }
}

export function isSourceFile(path: string): boolean {
  const segments = path.toLowerCase().split("/");
  const file = segments.pop() ?? "";
  return (
    !segments.some((segment) => excludedDirectories.has(segment)) &&
    (/\.(?:[cm]?[jt]sx?|prisma|java|py|go|rs|cs|kts?|php|rb|swift|scala|sc|c|h|cc|cpp|cxx|hh|hpp|hxx|sql|graphql|gql|proto)$/u.test(file) ||
      /^(?:package\.json|jsconfig\.json|pom\.xml|build\.gradle(?:\.kts)?|settings\.gradle(?:\.kts)?|go\.mod|cargo\.toml|pyproject\.toml|requirements\.txt|gemfile|composer\.json)$/u.test(file) ||
      /^tsconfig(?:\..+)?\.json$/u.test(file))
  );
}

function decodeSource(
  decoder: TextDecoder,
  chunks: readonly Uint8Array[],
  byteLength: number,
): string | undefined {
  try {
    const text = decoder.decode(Buffer.concat(chunks, byteLength));
    return text.includes("\0") ? undefined : text;
  } catch (error) {
    if (error instanceof TypeError) return undefined;
    throw error;
  }
}
