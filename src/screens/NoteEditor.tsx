import { ArrowLeft, BookOpen, Heart, ListChecks, Pencil, Trash2 } from "lucide-react";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";

import { api, type ItemDetail } from "../lib/api";
import { count, moment } from "../lib/format";
import { continueList, type Edit, hasMarkup, switchTask, toggleTask } from "../lib/markdown";
import { attempt, favorite, refresh, show, trash, useStore } from "../lib/store";
import { cx, IconButton } from "../ui/controls";
import { Markdown } from "../ui/Markdown";
import { SidebarButton } from "../ui/SidebarButton";
import { ConflictNotice } from "./Conflict";
import { useDetail } from "./Inspector";

function Editor({ detail }: { detail: ItemDetail }) {
  const [name, setName] = useState(detail.name === "Untitled" ? "" : detail.name);
  const [body, setBody] = useState(detail.body ?? "");
  const [saved, setSaved] = useState(true);
  const [reading, setReading] = useState(() => hasMarkup(detail.body ?? ""));
  /** The version being edited, so an edit made elsewhere meanwhile is noticed. */
  const base = useRef(detail.version ?? "");
  const draft = useRef({ name, body, dirty: false });
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const text = useRef<HTMLTextAreaElement>(null);

  const save = useCallback(async () => {
    clearTimeout(timer.current);
    if (!draft.current.dirty) return;
    draft.current.dirty = false;
    const { name, body } = draft.current;
    const version = await attempt(api.saveNote(detail.id, name.trim() || "Untitled", body, base.current));
    if (version === undefined) draft.current.dirty = true;
    else {
      base.current = version;
      if (!draft.current.dirty) setSaved(true);
    }
  }, [detail.id]);

  const edit = (next: { name?: string; body?: string }) => {
    Object.assign(draft.current, next, { dirty: true });
    setSaved(false);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => void save(), 700);
  };

  // An edit from another device replaces the text only if nothing is unsaved.
  useEffect(() => {
    if (draft.current.dirty || detail.body === null) return;
    base.current = detail.version ?? base.current;
    if (detail.body === draft.current.body) return;
    draft.current.body = detail.body;
    setBody(detail.body);
  }, [detail.body, detail.version]);

  // React moves the cursor to the end when it sets the text, so put it back.
  const cursor = useRef<number | null>(null);
  useLayoutEffect(() => {
    if (cursor.current === null) return;
    text.current?.setSelectionRange(cursor.current, cursor.current);
    cursor.current = null;
  }, [body]);
  const apply = ({ text, at }: Edit) => {
    cursor.current = at;
    setBody(text);
    edit({ body: text });
  };
  const write = (next: string) => (setBody(next), edit({ body: next }));

  useEffect(() => {
    const flush = () => void save();
    window.addEventListener("blur", flush);
    return () => {
      window.removeEventListener("blur", flush);
      void save().then(refresh);
    };
  }, [save]);

  const words = body.trim() ? body.trim().split(/\s+/).length : 0;
  return (
    <div className="fade flex min-h-0 flex-1 flex-col">
      <header data-tauri-drag-region className="flex h-[52px] shrink-0 items-center gap-1 px-3">
        <SidebarButton />
        <IconButton label="Back" hint="Esc" onClick={() => show(null)}>
          <ArrowLeft size={16} />
        </IconButton>
        <span className="pointer-events-none flex-1 text-center text-sm text-soft">
          {saved ? `Edited ${moment(detail.modified_at).replace(/^[TY]/, (c) => c.toLowerCase())}` : "Saving…"}
        </span>
        {!reading && (
          <IconButton
            label="Checklist"
            onClick={() => {
              const box = text.current;
              if (!box) return;
              apply(switchTask(body, box.selectionStart));
              box.focus();
            }}
          >
            <ListChecks size={16} />
          </IconButton>
        )}
        <IconButton label={reading ? "Edit" : "Read"} onClick={() => setReading(!reading)}>
          {reading ? <Pencil size={15} /> : <BookOpen size={15} />}
        </IconButton>
        <IconButton label={detail.favorite ? "Remove from Favorites" : "Add to Favorites"} onClick={() => void favorite([detail])}>
          <Heart size={15} fill={detail.favorite ? "currentColor" : "none"} className={cx(detail.favorite && "text-rose")} />
        </IconButton>
        <IconButton
          label="Move to Trash"
          onClick={async () => {
            await save();
            show(null);
            await trash([detail.id]);
          }}
        >
          <Trash2 size={15} />
        </IconButton>
      </header>
      <ConflictNotice item={detail} className="mx-auto w-full max-w-[556px]" />
      <div className="min-h-0 flex-1 overflow-y-auto" onClick={() => text.current?.focus()}>
        <div className="mx-auto flex min-h-full max-w-[620px] flex-col px-8 pt-7 pb-10 max-sm:px-5" onClick={(e) => e.stopPropagation()}>
          <input
            autoFocus={!name}
            value={name}
            placeholder="Untitled"
            aria-label="Title"
            maxLength={255}
            onChange={(e) => (setName(e.target.value), edit({ name: e.target.value }))}
            onKeyDown={(e) => {
              if (e.key === "Enter" || e.key === "ArrowDown") {
                e.preventDefault();
                text.current?.focus();
              }
            }}
            className="w-full bg-transparent font-display text-[28px] leading-9 font-semibold outline-none"
          />
          {reading ? (
            <div className="mt-2 flex-1" onDoubleClick={(e) => !(e.target as HTMLElement).closest("button") && setReading(false)}>
              <Markdown text={body} onToggle={(nth) => write(toggleTask(body, nth))} />
            </div>
          ) : (
          <textarea
            ref={text}
            autoFocus={!!name}
            value={body}
            placeholder="Start writing"
            aria-label="Note"
            onChange={(e) => write(e.target.value)}
            onKeyDown={(e) => {
              if (e.key !== "Enter" || e.shiftKey || e.nativeEvent.isComposing) return;
              const { selectionStart: at, selectionEnd: end } = e.currentTarget;
              const next = at === end && continueList(body, at);
              if (!next) return;
              e.preventDefault();
              apply(next);
            }}
            className="field-sizing-content mt-3 min-h-48 w-full flex-1 resize-none bg-transparent text-[15px] leading-[1.65] outline-none"
          />
          )}
        </div>
      </div>
      <footer className="flex h-7 shrink-0 items-center justify-center text-sm text-faint">
        {count(words, "word")}
      </footer>
    </div>
  );
}

export function NoteEditor({ id }: { id: string }) {
  const detail = useDetail(id);
  const gone = useStore((s) => s.loaded && !s.overview);
  if (!detail || gone) return <div className="flex-1" />;
  return <Editor key={id} detail={detail} />;
}
