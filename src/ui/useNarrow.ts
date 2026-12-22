import { useSyncExternalStore } from "react";

import { tooNarrow } from "../lib/store";

/** Whether the window is too narrow to keep the sidebar beside the page. */
export const useNarrow = () =>
  useSyncExternalStore(
    (changed) => {
      const query = matchMedia(tooNarrow);
      query.addEventListener("change", changed);
      return () => query.removeEventListener("change", changed);
    },
    () => matchMedia(tooNarrow).matches,
  );
