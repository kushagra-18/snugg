import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, expect, test, vi } from "vitest";

import { App } from "./App";
import { backend } from "./lib/api";
import { useStore } from "./lib/store";
import { Markdown } from "./ui/Markdown";

const call = vi.spyOn(backend, "call");
const calls = (command: string) => call.mock.calls.filter(([c]) => c === command).map(([, args]) => args);
const button = (name: string | RegExp) => screen.findByRole("button", { name });
const press = (key: string, more = {}) => fireEvent.keyDown(document.activeElement ?? document.body, { key, ...more });
const type = (field: HTMLElement, value: string) => fireEvent.change(field, { target: { value } });
/** The first row or tile with this name. */
const item = async (name: string) => (await screen.findAllByText(name))[0]!;

beforeAll(() => {
  // jsdom has no layout. Give everything a size so rows are drawn.
  vi.stubGlobal("ResizeObserver", class {
    constructor(private seen: ResizeObserverCallback) {}
    observe(target: Element) {
      this.seen([{ target, contentRect: { width: 900, height: 700 } } as never], this as never);
    }
    unobserve() {}
    disconnect() {}
  });
  vi.stubGlobal("matchMedia", (query: string) => ({ matches: query.includes("reduced"), addEventListener() {}, removeEventListener() {} }));
  for (const side of ["clientHeight", "clientWidth"]) Object.defineProperty(HTMLElement.prototype, side, { configurable: true, value: 700 });
  Element.prototype.scrollTo = () => {};
  Element.prototype.hasPointerCapture = () => false;
  Element.prototype.scrollIntoView = () => {};
});

const fresh = useStore.getState();
beforeEach(() => {
  useStore.setState(fresh, true);
  call.mockClear();
});
afterEach(async () => {
  cleanup();
  await act(() => new Promise((done) => setTimeout(done)));
});

async function open() {
  render(<App />);
  await screen.findByRole("navigation", { name: "Vault" });
  await item("Lake house, morning.jpg");
}

test("the first start explains Snugg, then offers a vault", async () => {
  const launch = await backend.call("launch");
  call.mockImplementationOnce(async () => ({ ...(launch as object), vaults: [], open: null, preferences: { ...(launch as any).preferences, seen_tour: false } }) as never);
  render(<App />);
  const tour = await screen.findByRole("dialog", { name: "How Snugg works" });
  for (let n = 0; n < 4; n++) fireEvent.click(within(tour).getByRole("button", { name: "Next" }));
  fireEvent.click(within(tour).getByRole("button", { name: "Get started" }));
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(calls("save_preferences")[0]).toMatchObject({ preferences: { seen_tour: true } });
  fireEvent.click(await button("Create a new vault"));
  expect(await screen.findByLabelText(/name/i)).toBeTruthy();
});

test("locking hides everything, and the password opens it again", async () => {
  await open();
  fireEvent.click(await button("Lock vault"));
  const password = await screen.findByLabelText("Password");
  expect(screen.queryByText("Lake house, morning.jpg")).toBeNull();
  type(password, "a long enough password");
  fireEvent.submit(password.closest("form")!);
  await item("Lake house, morning.jpg");
});

test("places, filters and search each narrow the list", async () => {
  await open();
  fireEvent.click(await button(/^Secrets/));
  await waitFor(() => expect(screen.queryByText("Lake house, morning.jpg")).toBeNull());
  await item("Travel card");
  type(screen.getByLabelText("Search"), "nothing like this");
  await screen.findByText(/Nothing matches/);
  fireEvent.click(screen.getAllByRole("button", { name: "Clear search" }).at(-1)!);
  await item("Travel card");
});

test("the import shortcut and button both add files", async () => {
  await open();
  press("o", { metaKey: true });
  await waitFor(() => expect(calls("import_files")).toHaveLength(1));
  fireEvent.click(await button("Add files"));
  await waitFor(() => expect(calls("import_files")).toHaveLength(2));
});

test("a note saves by itself, on top of the version it was opened from", async () => {
  await open();
  fireEvent.doubleClick(await item("Spare key instructions"));
  type(await screen.findByLabelText("Note"), "Under the blue pot.");
  await waitFor(() => expect(calls("save_note")).toHaveLength(1), { timeout: 2000 });
  expect(calls("save_note")[0]).toMatchObject({ body: "Under the blue pot.", base: "v2" });
});

test("a conflict is shown and settled by choice", async () => {
  await open();
  fireEvent.doubleClick(await item("Spare key instructions"));
  fireEvent.click(await button("Compare"));
  const sheet = await screen.findByRole("dialog");
  expect(sheet.textContent).toContain("Ask Tomas instead");
  fireEvent.click(within(sheet).getAllByRole("button", { name: "Keep this one" })[1]!);
  await waitFor(() => expect(calls("settle")[0]).toMatchObject({ version: "v3", how: "theirs" }));
  await waitFor(() => expect(screen.queryByText("Edited in two places")).toBeNull());
});

test("secrets stay hidden until asked, and hide again", async () => {
  await open();
  fireEvent.doubleClick(await item("Home Wi-Fi"));
  const card = await screen.findByRole("dialog", { name: "Home Wi-Fi" });
  expect(card.textContent).not.toContain("acorn-thistle-29");
  fireEvent.click(within(card).getByRole("button", { name: "Show Password" }));
  await waitFor(() => expect(card.textContent).toContain("acorn-thistle-29"));
  fireEvent.click(within(card).getByRole("button", { name: "Hide Password" }));
  await waitFor(() => expect(card.textContent).not.toContain("acorn-thistle-29"));
});

test("a made-up password lands in the field", async () => {
  await open();
  act(() => useStore.setState({ open: { type: "secret-editor", id: null } }));
  fireEvent.click(await button("Make one"));
  const made = await screen.findByLabelText("New password");
  await waitFor(() => expect(made.textContent).toHaveLength(20));
  const value = made.textContent;
  fireEvent.click(await button("Use"));
  expect((screen.getByLabelText("Password") as HTMLInputElement).value).toBe(value);
});

test("sync says what's happening in words", async () => {
  await open();
  const base = useStore.getState().sync;
  const words = {
    paused: "Sync paused",
    offline: "Offline. Changes saved here",
    full: "Google Drive is full",
    "not-connected": "Reconnect Google Drive",
  } as const;
  for (const [state, text] of Object.entries(words)) {
    act(() => useStore.setState({ sync: { ...base, state: state as never } }));
    expect(screen.getByText(text)).toBeTruthy();
  }
  act(() => useStore.setState({ sync: { ...base, state: "idle", waiting: 0, last_synced: 1 } }));
  expect(screen.getByText("Everything is synced")).toBeTruthy();
});

test("every control in every settings tab has a name", async () => {
  await open();
  for (const tab of ["general", "security", "storage", "cloud", "about"]) {
    act(() => useStore.setState({ open: { type: "settings", tab } }));
    await act(() => new Promise((done) => setTimeout(done, 20)));
    for (const role of ["button", "switch", "combobox", "textbox", "radio", "tab"])
      for (const control of screen.queryAllByRole(role))
        expect(screen.queryAllByRole(role, { name: /\S/ }), control.outerHTML).toContain(control);
  }
});

test("a note can't smuggle in markup, pictures or links that run", async () => {
  const toggled = vi.fn();
  const { container } = render(
    <Markdown
      onToggle={toggled}
      text={'<img src=x onerror=alert(1)><script>bad()</script>\n\n![cat](https://example.com/cat.png)\n\n[go](javascript:alert(1))\n\n- [ ] a\n- [x] b'}
    />,
  );
  expect(container.querySelector("img, script, a, iframe")).toBeNull();
  expect(container.textContent).toContain("<script>bad()</script>");
  expect(container.textContent).toContain("[Picture: cat]");
  fireEvent.click(screen.getAllByRole("checkbox")[1]!);
  expect(toggled).toHaveBeenCalledWith(1);
});
