import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "@fontsource-variable/inter";
import "@fontsource-variable/noto-sans-sc";
import "@fontsource-variable/noto-serif-sc";
import "./index.css";
import "./feel.css";
import "./controls.css";
import AccessGate from "./AccessGate";
import App from "./App";
import { applyPrefs, browserBox, readPrefs } from "./lib/prefs";
import { AppProvider } from "./store";

applyPrefs(readPrefs(browserBox), document.documentElement);

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <AccessGate><AppProvider><App /></AppProvider></AccessGate>
  </StrictMode>,
);
