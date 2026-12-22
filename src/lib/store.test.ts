import { beforeEach, expect, test, vi } from "vitest";

import { backend } from "./api";
import { attempt, enter, go, listenToBackend, places, refresh, select, start, useStore } from "./store";

const get = useStore.getState;
let stop = () => {};

beforeEach(async () => {
  stop();
  stop = listenToBackend();
  await start();
  await enter("v");
});

test("locking clears everything that was decrypted", async () => {
  select(get().items[0]!.id);
  expect(get().items.length).toBeGreaterThan(0);
  await backend.call("lock_vault");
  const s = get();
  expect(s.phase).toBe("locked");
  expect([s.items, s.overview, s.open, s.search, s.selection.ids.size]).toEqual([[], null, null, "", 0]);
  await backend.call("unlock", { credential: { password: "x" } });
});

test("a slow answer can't refill a locked vault or replace a newer one", async () => {
  const call = backend.call.bind(backend);
  let release = () => {};
  const held = new Promise<void>((done) => (release = done));
  const spy = vi.spyOn(backend, "call").mockImplementation(async (command, args) => {
    if (command === "list_items") await held;
    return call(command, args);
  });
  const slow = refresh();
  useStore.setState({ phase: "locked", items: [] });
  release();
  await slow;
  spy.mockRestore();
  expect(get().items).toEqual([]);
});

test("every place in the sidebar loads", async () => {
  for (const view of Object.keys(places)) {
    go({ view });
    await vi.waitFor(() => expect(get().loaded).toBe(true));
    expect(get().items.length).toBe(get().overview!.counts[view]);
  }
});

test("failures are shown, cancellations are not", async () => {
  const before = get().toasts.length;
  await attempt(Promise.reject({ code: "cancelled", message: "Cancelled." }));
  expect(get().toasts.length).toBe(before);
  await attempt(Promise.reject({ code: "other", message: "Disk full" }));
  expect(get().toasts.at(-1)).toMatchObject({ text: "Disk full", bad: true });
});
