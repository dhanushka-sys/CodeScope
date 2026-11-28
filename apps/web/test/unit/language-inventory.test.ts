import assert from "node:assert/strict";
import test from "node:test";
import { buildLanguageInventory } from "../../src/explorer/model/language-inventory";

test("classifies supported file types without claiming cross-language tracing support", () => {
  const inventory = buildLanguageInventory([
    "src/Main.java",
    "src/Another.java",
    "app/main.py",
    "cmd/server.go",
    "src/page.tsx",
    "prisma/schema.prisma",
    "pom.xml",
    "build.gradle.kts",
  ]);
  const byLanguage = new Map(inventory.map((entry) => [entry.language, entry]));

  assert.equal(byLanguage.get("Java")?.files.length, 2);
  assert.equal(byLanguage.get("Java")?.mode, "inventory-only");
  assert.equal(byLanguage.get("Python")?.mode, "inventory-only");
  assert.equal(byLanguage.get("Go")?.files.length, 1);
  assert.equal(byLanguage.get("TypeScript / JavaScript")?.mode, "trace-capable");
  assert.equal(byLanguage.get("Prisma")?.mode, "trace-capable");
  assert.equal(byLanguage.get("Project configuration")?.files.length, 2);
  assert.equal(byLanguage.has("Kotlin"), false);
});
