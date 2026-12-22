import { Check, ChevronDown, Eye, EyeOff, LoaderCircle, X } from "lucide-react";
import { ContextMenu, Dialog, DropdownMenu, Select, Switch } from "radix-ui";
import {
  type ButtonHTMLAttributes,
  type ComponentProps,
  type InputHTMLAttributes,
  type ReactNode,
  useState,
} from "react";

export const cx = (...names: (string | false | null | undefined)[]) =>
  names.filter(Boolean).join(" ");

const looks = {
  primary:
    "bg-accent text-on-accent font-medium hover:brightness-[1.09] active:brightness-95 shadow-[0_1px_2px_#00000029,inset_0_1px_0_#ffffff24]",
  plain: "bg-raised border border-line-strong shadow-[0_1px_1px_#0000000a] hover:border-accent/50 hover:bg-tint/50 active:bg-tint",
  quiet: "text-soft hover:text-ink hover:bg-hover active:bg-tint",
  danger: "bg-danger text-on-accent font-medium hover:brightness-[1.07] active:brightness-95",
};

export function Button({
  look = "plain",
  busy = false,
  large = false,
  className,
  children,
  disabled,
  ...rest
}: ComponentProps<"button"> & {
  look?: keyof typeof looks;
  busy?: boolean;
  large?: boolean;
}) {
  return (
    <button
      type="button"
      disabled={disabled || busy}
      className={cx(
        "relative inline-flex shrink-0 items-center justify-center gap-1.5 rounded-md whitespace-nowrap transition-[background,filter,color] duration-100",
        "disabled:opacity-45 disabled:pointer-events-none",
        large ? "h-10 px-4 font-medium" : "h-[30px] px-3",
        looks[look],
        className,
      )}
      {...rest}
    >
      <span className={cx("inline-flex items-center gap-1.5", busy && "opacity-0")}>{children}</span>
      {busy && <LoaderCircle size={15} className="absolute animate-spin" />}
    </button>
  );
}

export function IconButton({
  label,
  hint,
  active,
  className,
  children,
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & { label: string; hint?: string; active?: boolean }) {
  return (
    <button
      type="button"
      aria-label={label}
      aria-pressed={active}
      title={hint ? `${label} (${hint})` : label}
      className={cx(
        "grid size-[30px] shrink-0 place-items-center rounded-md transition-colors duration-100 disabled:opacity-40",
        active ? "bg-tint text-ink" : "text-soft hover:bg-hover hover:text-ink",
        className,
      )}
      {...rest}
    >
      {children}
    </button>
  );
}

export const field =
  "w-full rounded-md border border-line-strong bg-raised px-2.5 outline-none transition-shadow focus:border-accent focus:shadow-[0_0_0_3px_color-mix(in_srgb,var(--accent)_18%,transparent)]";

export function Input({ className, ...rest }: InputHTMLAttributes<HTMLInputElement>) {
  return <input className={cx(field, "h-8", className)} spellCheck={false} {...rest} />;
}

export function PasswordInput({
  className,
  large,
  ...rest
}: InputHTMLAttributes<HTMLInputElement> & { large?: boolean }) {
  const [shown, setShown] = useState(false);
  return (
    <div className="relative">
      <input
        type={shown ? "text" : "password"}
        autoComplete="off"
        autoCapitalize="off"
        autoCorrect="off"
        spellCheck={false}
        className={cx(field, large ? "h-9" : "h-8", "pr-9", className)}
        {...rest}
      />
      <button
        type="button"
        tabIndex={-1}
        aria-label={shown ? "Hide password" : "Show password"}
        onClick={() => setShown(!shown)}
        className="absolute inset-y-0 right-0 grid w-9 place-items-center text-faint hover:text-ink"
      >
        {shown ? <EyeOff size={15} /> : <Eye size={15} />}
      </button>
    </div>
  );
}

export function Labelled({
  label,
  hint,
  children,
}: {
  label: string;
  hint?: ReactNode;
  children: ReactNode;
}) {
  return (
    <label className="block">
      <span className="mb-1 block text-sm font-medium text-soft">{label}</span>
      {children}
      {hint && <span className="mt-1.5 block text-sm text-soft">{hint}</span>}
    </label>
  );
}

export function Toggle(props: ComponentProps<typeof Switch.Root>) {
  return (
    <Switch.Root
      {...props}
      className="h-[18px] w-[30px] shrink-0 rounded-full bg-line-strong transition-colors duration-150 data-[state=checked]:bg-accent disabled:opacity-45"
    >
      <Switch.Thumb className="block size-3.5 translate-x-0.5 rounded-full bg-[#fffdf9] shadow-[0_1px_2px_#0003] transition-transform duration-150 data-[state=checked]:translate-x-[14px]" />
    </Switch.Root>
  );
}

const panel = "fade z-50 min-w-44 rounded-lg border border-line bg-raised p-1.5 shadow-lift";
const line =
  "flex h-[30px] items-center gap-2 rounded-sm px-2 outline-none data-[highlighted]:bg-tint data-[disabled]:opacity-40";

export function Choice<T extends string>({
  value,
  onChange,
  options,
  label,
}: {
  value: T;
  onChange: (value: T) => void;
  options: [T, string][];
  label: string;
}) {
  return (
    <Select.Root value={value} onValueChange={(v) => onChange(v as T)}>
      <Select.Trigger
        aria-label={label}
        className="inline-flex h-7 min-w-32 items-center justify-between gap-2 rounded-md border border-line-strong bg-raised px-2.5 hover:bg-hover"
      >
        <Select.Value />
        <ChevronDown size={13} className="text-faint" />
      </Select.Trigger>
      <Select.Portal>
        <Select.Content position="popper" sideOffset={4} className={panel}>
          <Select.Viewport>
            {options.map(([id, text]) => (
              <Select.Item key={id} value={id} className={line}>
                <span className="w-3.5">
                  <Select.ItemIndicator>
                    <Check size={13} />
                  </Select.ItemIndicator>
                </span>
                <Select.ItemText>{text}</Select.ItemText>
              </Select.Item>
            ))}
          </Select.Viewport>
        </Select.Content>
      </Select.Portal>
    </Select.Root>
  );
}

/** One description of a menu, shown as either a dropdown or a context menu. */
export type Entry =
  | "divider"
  | {
      label: string;
      icon?: ReactNode;
      hint?: string;
      danger?: boolean;
      disabled?: boolean;
      checked?: boolean;
      run?: () => void;
      children?: Entry[];
    };

function Entries({ entries, kit }: { entries: Entry[]; kit: "dropdown" | "context" }) {
  const M = (kit === "dropdown" ? DropdownMenu : ContextMenu) as typeof DropdownMenu;
  const marked = entries.some((e) => e !== "divider" && e.checked !== undefined);
  return entries.map((entry, index) => {
    if (entry === "divider") {
      return <M.Separator key={index} className="mx-2 my-1 h-px bg-line" />;
    }
    const inside = (
      <>
        {marked && <span className="w-3.5">{entry.checked && <Check size={13} />}</span>}
        {entry.icon && (
          <span className={cx("grid w-4 place-items-center", !entry.danger && "text-soft")}>
            {entry.icon}
          </span>
        )}
        <span className="flex-1 truncate">{entry.label}</span>
        {entry.hint && <span className="pl-5 text-sm text-faint">{entry.hint}</span>}
      </>
    );
    if (entry.children) {
      return (
        <M.Sub key={index}>
          <M.SubTrigger disabled={entry.disabled} className={cx(line, "data-[state=open]:bg-tint")}>
            {inside}
            <ChevronDown size={13} className="-rotate-90 text-faint" />
          </M.SubTrigger>
          <M.Portal>
            <M.SubContent sideOffset={4} className={cx(panel, "max-h-80 overflow-y-auto")}>
              <Entries entries={entry.children} kit={kit} />
            </M.SubContent>
          </M.Portal>
        </M.Sub>
      );
    }
    return (
      <M.Item
        key={index}
        disabled={entry.disabled}
        onSelect={entry.run}
        className={cx(line, entry.danger && "text-danger")}
      >
        {inside}
      </M.Item>
    );
  });
}

export function Menu({
  entries,
  children,
  align = "start",
  width,
}: {
  entries: Entry[];
  children: ReactNode;
  align?: "start" | "end";
  width?: number;
}) {
  return (
    <DropdownMenu.Root modal={false}>
      <DropdownMenu.Trigger asChild>{children}</DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content
          align={align}
          sideOffset={5}
          collisionPadding={8}
          className={panel}
          style={{ width }}
        >
          <Entries entries={entries} kit="dropdown" />
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}

export function RightClick({ entries, children }: { entries: Entry[]; children: ReactNode }) {
  return (
    <ContextMenu.Root modal={false}>
      <ContextMenu.Trigger asChild>{children}</ContextMenu.Trigger>
      <ContextMenu.Portal>
        <ContextMenu.Content collisionPadding={8} className={panel}>
          <Entries entries={entries} kit="context" />
        </ContextMenu.Content>
      </ContextMenu.Portal>
    </ContextMenu.Root>
  );
}

export function Sheet({
  title,
  description,
  onClose,
  width = 400,
  children,
  bare = false,
}: {
  title: string;
  description?: ReactNode;
  onClose: () => void;
  width?: number;
  children: ReactNode;
  bare?: boolean;
}) {
  return (
    <Dialog.Root open onOpenChange={(open) => !open && onClose()}>
      <Dialog.Portal>
        <Dialog.Overlay className="fade fixed inset-0 z-40 bg-veil" />
        <Dialog.Content
          aria-describedby={undefined}
          style={{ width }}
          className="appear fixed inset-0 z-40 m-auto flex h-fit max-h-[calc(100vh-32px)] max-w-[calc(100vw-32px)] flex-col overflow-hidden rounded-xl border border-line bg-bg shadow-lift outline-none"
        >
          {bare ? (
            <Dialog.Title className="sr-only">{title}</Dialog.Title>
          ) : (
            <header className="flex items-start gap-3 px-5 pt-4 pb-1">
              <div className="min-w-0 flex-1">
                <Dialog.Title className="text-lg leading-5 font-semibold">{title}</Dialog.Title>
                {description && <p className="mt-1 text-soft">{description}</p>}
              </div>
              <IconButton label="Close" onClick={onClose} className="-mt-0.5 -mr-2">
                <X size={15} />
              </IconButton>
            </header>
          )}
          {children}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

/** A yes-or-no question about something that can't be undone. */
export function Confirm({
  title,
  description,
  action,
  onConfirm,
  onClose,
}: {
  title: string;
  description: string;
  action: string;
  onConfirm: () => void;
  onClose: () => void;
}) {
  return (
    <Sheet title={title} description={description} onClose={onClose} width={360}>
      <footer className="flex justify-end gap-2 px-5 pt-4 pb-4">
        <Button onClick={onClose}>Cancel</Button>
        <Button
          look="danger"
          autoFocus
          onClick={() => {
            onConfirm();
            onClose();
          }}
        >
          {action}
        </Button>
      </footer>
    </Sheet>
  );
}
