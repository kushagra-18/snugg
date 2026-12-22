import "./styles.css";
import "@fontsource-variable/gabarito";

import { StrictMode } from "react";
import { createRoot } from "react-dom/client";

import { App } from "./App";

// The webview's own menu offers things like "Reload", which mean nothing here.
window.addEventListener("contextmenu", (e) => {
  if (!(e.target as HTMLElement).closest("input, textarea, .selectable")) e.preventDefault();
});

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
