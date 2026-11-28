import assert from "node:assert/strict";
import { Buffer } from "node:buffer";
import { Readable } from "node:stream";
import { test } from "node:test";
import { gzipSync } from "node:zlib";
import { pack, type Header } from "tar-stream";
import {
  ArchiveValidationError,
  readRepositoryArchive,
  resolveArchiveLimits,
  type ArchiveLimits,
} from "../src/archive.js";

type TestEntry = {
  readonly name: string;
  readonly type?: Header["type"];
  readonly body?: string | Buffer;
  readonly linkname?: string;
};

async function makeTar(entries: readonly TestEntry[]): Promise<Buffer> {
  const archive = pack();
  const collecting = (async () => {
    const chunks: Uint8Array[] = [];
    for await (const chunk of archive as AsyncIterable<Uint8Array>) {
      chunks.push(chunk);
    }
    return Buffer.concat(chunks);
  })();

  for (const { body, ...header } of entries) {
    if (header.type && header.type !== "file") archive.entry(header);
    else archive.entry(header, body ?? "export {};");
  }
  archive.finalize();
  return collecting;
}

function read(buffer: Buffer, limits?: Partial<ArchiveLimits>) {
  return readRepositoryArchive(Readable.from([buffer.subarray(0, 7), buffer.subarray(7)]), limits);
}

function hasArchiveError(code: ArchiveValidationError["code"], message: RegExp) {
  return (error: unknown) =>
    error instanceof ArchiveValidationError && error.code === code && message.test(error.message);
}

function withTarEntryType(buffer: Buffer, type: string): Buffer {
  const tagged = Buffer.from(buffer);
  const header = tagged.subarray(0, 512);
  header[156] = type.charCodeAt(0);
  header.fill(32, 148, 156);
  const checksum = header.reduce((sum, byte) => sum + byte, 0);
  header.write(`${checksum.toString(8).padStart(6, "0")}\0 `, 148, "ascii");
  return tagged;
}

test("reads a single-root gzip archive and retains sorted UTF-8 source without rewriting offsets", async () => {
  const source = "\uFEFFexport const greeting = '👋';\r\n";
  const tar = await makeTar([
    { name: "fixture-z/", type: "directory" },
    { name: "fixture-z/z.ts", body: source },
    { name: "fixture-z/app/", type: "directory" },
    { name: "fixture-z/app/page.tsx", body: "" },
    { name: "fixture-z/node_modules/dependency/index.ts" },
    { name: "fixture-z/dist/index.js" },
    { name: "fixture-z/assets/image.png", body: Buffer.from([0, 0x8f, 0x88]) },
    { name: "fixture-z/binary.ts", body: Buffer.from([0x80]) },
    { name: "fixture-z/embedded-nul.ts", body: Buffer.from([0]) },
  ]);
  const compressed = gzipSync(tar);
  const result = await read(compressed);

  assert.deepEqual(result.files, [
    { path: "app/page.tsx", text: "", byteLength: 0 },
    { path: "z.ts", text: source, byteLength: Buffer.byteLength(source) },
  ]);
  assert.deepEqual(result.metrics, {
    compressedBytes: compressed.byteLength,
    expandedBytes: tar.byteLength,
    entryCount: 9,
    retainedFileCount: 2,
    skippedFileCount: 5,
  });
});

test("retains Java and other source languages for repository inventory without executing them", async () => {
  const tar = await makeTar([
    { name: "multi-language/src/Main.java", body: "class Main {}\n" },
    { name: "multi-language/app/main.py", body: "def main(): pass\n" },
    { name: "multi-language/cmd/app.go", body: "package main\n" },
    { name: "multi-language/src/lib.rs", body: "pub fn run() {}\n" },
    { name: "multi-language/src/main.ts", body: "export {};\n" },
    { name: "multi-language/target/generated/Skip.java", body: "class Skip {}\n" },
  ]);
  const archive = await read(gzipSync(tar));

  assert.deepEqual(archive.files.map(({ path }) => path), [
    "app/main.py",
    "cmd/app.go",
    "src/Main.java",
    "src/lib.rs",
    "src/main.ts",
  ]);
  assert.equal(archive.metrics.retainedFileCount, 5);
  assert.equal(archive.metrics.skippedFileCount, 1);
});

test("supports long PAX paths and an archive with an implicit root directory", async () => {
  const path = `src/${"a".repeat(110)}.ts`;
  const tar = await makeTar([{ name: `root/${path}` }]);
  const archive = await read(gzipSync(tar));
  assert.deepEqual(archive.files.map((file) => file.path), [path]);
});

test("accepts Git-style global PAX comments and counts their entry headers", async () => {
  const tar = await makeTar([
    { name: "pax_global_header", body: `52 comment=${"a".repeat(40)}\n` },
    { name: "root/a.ts" },
  ]);
  const compressed = gzipSync(withTarEntryType(tar, "g"));
  const archive = await read(compressed);
  assert.equal(archive.metrics.entryCount, 2);
  assert.deepEqual(archive.files.map((file) => file.path), ["a.ts"]);
  await assert.rejects(read(compressed, { maxEntries: 1 }), hasArchiveError("LIMIT_EXCEEDED", /entry limit/));
});

test("rejects unsafe effective paths in included and ignored entries", async () => {
  for (const name of [
    "../escape.ts",
    "/root/absolute.ts",
    "C:/root/absolute.ts",
    "root/../escape.ts",
    "root/a/./index.ts",
    "root/a\\escape.ts",
    "root//escape.ts",
    "root/NUL.ts",
    `root/dist/${"a".repeat(110)}/../ignored.bin`,
  ]) {
    const tar = await makeTar([{ name }]);
    await assert.rejects(read(gzipSync(tar)), hasArchiveError("UNSAFE_ENTRY", /unsafe path/), name);
  }
});

test("rejects symlinks, hard links, and special files even in excluded directories", async () => {
  for (const type of ["symlink", "link", "fifo", "block-device", "character-device"] as const) {
    const tar = await makeTar([
      { name: "root/src/index.ts" },
      { name: "root/dist/special", type, linkname: "root/src/index.ts" },
    ]);
    await assert.rejects(read(gzipSync(tar)), hasArchiveError("UNSAFE_ENTRY", /entry type/), type);
  }
});

test("rejects multiple roots, duplicate names, and file/directory or path-alias conflicts", async () => {
  for (const names of [
    ["root/a.ts", "different-root/b.ts"],
    ["root/a.ts", "root/a.ts"],
    ["root/a", "root/a/b.ts"],
    ["root/a/b.ts", "root/a"],
    ["root/Src/a.ts", "root/src/b.ts"],
    ["root/Café/a.ts", "root/Cafe\u0301/b.ts"],
  ]) {
    const tar = await makeTar(names.map((name) => ({ name })));
    await assert.rejects(read(gzipSync(tar)), hasArchiveError("UNSAFE_ENTRY", /root|duplicate paths/));
  }
});

test("enforces streamed compressed, expanded, entry, retained, and per-file limits", async () => {
  const tar = await makeTar([
    { name: "root/", type: "directory" },
    { name: "root/a.ts" },
    { name: "root/b.ts" },
    { name: "root/oversized.ts", body: "a".repeat(256 * 1024) },
    { name: "root/assets/demo.mp4", body: Buffer.alloc(4096) },
  ]);
  const compressed = gzipSync(tar);
  for (const [limits, message] of [
    [{ maxCompressedBytes: compressed.byteLength - 1 }, /Compressed archive/],
    [{ maxExpandedBytes: tar.byteLength - 1 }, /Expanded archive/],
    [{ maxEntries: 3 }, /entry limit/],
    [{ maxFiles: 1 }, /retained file limit/],
    [{ maxFileBytes: 100 }, /per-file byte limit/],
  ] as const) {
    await assert.rejects(read(compressed, limits), hasArchiveError("LIMIT_EXCEEDED", message));
  }

  // Non-source binary assets larger than maxFileBytes are skipped cleanly without triggering per-file source limit.
  const mediaTar = await makeTar([
    { name: "root/a.ts" },
    { name: "root/media/demo.mp4", body: Buffer.alloc(1024) },
  ]);
  const mediaArchive = await read(gzipSync(mediaTar), { maxFileBytes: 100 });
  assert.equal(mediaArchive.files.length, 1);
  assert.equal(mediaArchive.metrics.skippedFileCount, 1);
});

test("cancels the input stream when validation fails while download is still open", { timeout: 2_000 }, async () => {
  const compressed = gzipSync(await makeTar([{ name: "root/../outside.ts" }]));
  let emitted = false;
  const input = new Readable({
    read() {
      if (!emitted) {
        emitted = true;
        this.push(compressed);
      }
    },
  });

  await assert.rejects(
    readRepositoryArchive(input),
    hasArchiveError("UNSAFE_ENTRY", /unsafe path/),
  );
  assert.equal(input.destroyed, true);
});

test("rejects corrupt streams and fails closed when a tar has no repository root", async () => {
  const tar = await makeTar([{ name: "root/a.ts" }]);
  const compressed = gzipSync(tar);
  const badChecksum = Buffer.from(tar);
  badChecksum[0] = 0x61;

  for (const input of [
    Buffer.from("not gzip"),
    compressed.subarray(0, compressed.byteLength - 8),
    gzipSync(tar.subarray(0, 515)),
    gzipSync(tar.subarray(0, tar.byteLength - 512)),
    gzipSync(badChecksum),
    gzipSync(await makeTar([])),
  ]) {
    await assert.rejects(read(input), hasArchiveError("INVALID_ARCHIVE", /Archive/));
  }
  assert.throws(() => resolveArchiveLimits({ maxFiles: -1 }), /positive safe integer/);
  assert.throws(() => resolveArchiveLimits({ maxExpandedBytes: Infinity }), /positive safe integer/);
});

test("rejects invalid PAX record lengths before parsing archive entries", async () => {
  const tar = await makeTar([
    { name: "pax_global_header", body: "32 comment=incomplete\n" },
    { name: "root/a.ts" },
  ]);
  await assert.rejects(
    read(gzipSync(withTarEntryType(tar, "g"))),
    hasArchiveError("INVALID_ARCHIVE", /framing or metadata/),
  );
});
