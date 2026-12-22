import { act, cleanup, configure, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, expect, test, vi } from "vitest";

import { App } from "./App";
import { backend } from "./lib/api";
import { useStore } from "./lib/store";
import { Nib } from "./brand/Nib";
import { RecoveryKeyStep } from "./screens/Setup";
import { Markdown } from "./ui/Markdown";

const call = vi.spyOn(backend, "call");
const calls = (command: string) => call.mock.calls.filter(([c]) => c === command).map(([, args]) => args);
const button = (name: string | RegExp) => screen.findByRole("button", { name });
const press = (key: string, more = {}) => fireEvent.keyDown(document.activeElement ?? document.body, { key, ...more });
const type = (field: HTMLElement, value: string) => fireEvent.change(field, { target: { value } });
/** The first row or tile with this name. */
const item = async (name: string) => (await screen.findAllByText(name))[0]!;

// Shared build machines can be several times slower than a laptop.
configure({ asyncUtilTimeout: 4000 });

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

test("a mistyped search still finds it, marks it, and Enter opens it", async () => {
  await open();
  const box = screen.getByLabelText("Search");
  type(box, "packng lsit");
  await screen.findByText("Close matches");
  const found = screen.getAllByRole("option");
  expect(found.map((o) => o.getAttribute("aria-label"))).toEqual(["Packing list"]);
  expect([...found[0]!.querySelectorAll("mark")].map((m) => m.textContent)).toEqual(["Packing", "list"]);
  fireEvent.keyDown(box, { key: "Enter" });
  expect(((await screen.findByLabelText("Title")) as HTMLInputElement).value).toBe("Packing list");
});

test("Nib looks up when clicked, then goes back to sleep", async () => {
  vi.useFakeTimers();
  try {
    const { container } = render(<Nib size={100} />);
    const asleep = container.innerHTML;
    fireEvent.click(screen.getByRole("button", { name: "Wake Nib" }));
    expect(container.innerHTML).not.toBe(asleep);
    act(() => void vi.advanceTimersByTime(1000));
    expect(container.innerHTML).not.toBe(asleep);
    act(() => void vi.advanceTimersByTime(1000));
    expect(container.innerHTML).toBe(asleep);
  } finally {
    vi.useRealTimers();
  }
});

test("a recovery key can be downloaded", async () => {
  const saved = vi.fn();
  render(<RecoveryKeyStep value="AAAAA-BBBBB" onDone={saved} />);
  call.mockImplementationOnce(async () => Promise.reject({ code: "cancelled", message: "Cancelled." }));
  fireEvent.click(await button("Download"));
  await act(async () => {});
  expect(screen.queryByRole("alert")).toBeNull();
  call.mockImplementationOnce(async () => Promise.reject({ code: "other", message: "The disk is full." }));
  fireEvent.click(await button("Download"));
  expect((await screen.findByRole("alert")).textContent).toBe("The disk is full.");
  fireEvent.click(await button("Download"));
  await button("Downloaded");
  expect(calls("save_recovery_key").at(-1)).toEqual({ key: "AAAAA-BBBBB" });
  expect(screen.getByText(/delete it from this computer/)).toBeTruthy();
  expect(saved).not.toHaveBeenCalled();
});

test("a search that finds nothing here can look everywhere", async () => {
  await open();
  fireEvent.click(await button(/^Secrets/));
  await item("Travel card");
  type(screen.getByLabelText("Search"), "passport");
  fireEvent.click(await button("Search everything"));
  await waitFor(() => expect(screen.getByRole("option", { name: "Passport scan.pdf" })).toBeTruthy());
  expect((screen.getByLabelText("Search") as HTMLInputElement).value).toBe("passport");
});

test("the sidebar hides and comes back", async () => {
  await open();
  fireEvent.click(await button("Hide sidebar"));
  expect(screen.queryByRole("navigation", { name: "Vault" })).toBeNull();
  press("\\", { ctrlKey: true });
  await screen.findByRole("navigation", { name: "Vault" });
});

test("several things at once can go to the Trash from the bar", async () => {
  await open();
  fireEvent.mouseDown(screen.getByRole("option", { name: "Gift ideas" }));
  expect(screen.queryByRole("toolbar")).toBeNull();
  fireEvent.mouseDown(screen.getByRole("option", { name: "Blossom.png" }), { ctrlKey: true });
  fireEvent.click(within(screen.getByRole("toolbar")).getByRole("button", { name: "Move to Trash" }));
  await waitFor(() => expect((calls("trash_items")[0]?.ids as string[]).length).toBe(2));
  await waitFor(() => expect(screen.queryByRole("option", { name: "Gift ideas" })).toBeNull());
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

test("Google Drive comes first in the sidebar and opens its own window", async () => {
  await open();
  const sidebar = screen.getByRole("navigation", { name: "Vault" });
  const card = within(sidebar).getByRole("button", { name: /^Google Drive/ });
  const all = within(sidebar).getByRole("button", { name: /^All Items/ });
  expect(card.compareDocumentPosition(all) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  fireEvent.click(card);
  const sheet = await screen.findByRole("dialog", { name: "Google Drive" });
  expect(within(sheet).getByText("Add another computer")).toBeTruthy();
  for (const role of ["button", "switch", "combobox"])
    for (const control of within(sheet).queryAllByRole(role))
      expect(within(sheet).queryAllByRole(role, { name: /\S/ }), control.outerHTML).toContain(control);
});

test("a vault kept on one computer is offered Drive", async () => {
  await open();
  act(() => useStore.setState({ sync: { ...useStore.getState().sync, state: "off" } }));
  expect(await button(/^Google Drive.*Connect$/)).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Sync now" })).toBeNull();
});

test("every control in every settings tab has a name", async () => {
  await open();
  for (const tab of ["general", "security", "storage", "about"]) {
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
