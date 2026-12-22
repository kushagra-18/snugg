import { PanelLeft } from "lucide-react";

import { shortcut } from "../lib/format";
import { toggleSidebar, useStore } from "../lib/store";
import { cx, IconButton } from "./controls";
import { useNarrow } from "./useNarrow";

/** Brings the sidebar back. Sits at the start of whatever header is showing,
 * clear of the Mac's window buttons. */
export function SidebarButton() {
  const { sidebar, platform } = useStore();
  const narrow = useNarrow();
  if (sidebar && !narrow) return null;
  return (
    <IconButton label="Show sidebar" hint={shortcut("\\")} onClick={toggleSidebar} className={cx("mr-1", platform === "macos" && "ml-[66px]")}>
      <PanelLeft size={16} />
    </IconButton>
  );
}
