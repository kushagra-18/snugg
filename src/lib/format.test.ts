import { expect, test } from "vitest";

import { ago, bytes, count, day, extension, kindOf } from "./format";

test("sizes read naturally", () => {
  expect(bytes(0)).toBe("0 bytes");
  expect(bytes(1)).toBe("1 byte");
  expect(bytes(1500)).toBe("1.5 KB");
  expect(bytes(999_999)).toBe("1 MB");
  expect(bytes(48_200_000)).toBe("48 MB");
  expect(bytes(3_210_000_000)).toBe("3.2 GB");
});

test("days are calendar days, not 24-hour periods", () => {
  const morning = new Date(2026, 5, 10, 0, 30).getTime();
  expect(day(morning - 3_600_000, morning)).toBe("Yesterday");
  expect(day(morning + 3_600_000, morning)).toBe("Today");
  expect(day(new Date(2024, 0, 5).getTime(), morning)).toContain("2024");
  expect(ago(morning - 90_000, morning)).toBe("1 min ago");
});

test("names and kinds", () => {
  expect(extension("archive.tar.GZ")).toBe("gz");
  expect(extension(".env")).toBe("");
  expect(count(1, "item")).toBe("1 item");
  const base = { kind: "file" as const, excerpt: "" };
  expect(kindOf({ ...base, mime: "image/jpeg", name: "a.jpg" })).toBe("JPG image");
  expect(kindOf({ ...base, mime: "application/octet-stream", name: "README" })).toBe("File");
  expect(kindOf({ kind: "secret", excerpt: "api-key", mime: "", name: "x" })).toBe("API key");
});
