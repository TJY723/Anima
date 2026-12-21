import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "@fontsource-variable/inter";
import "./index.css";
import AccessGate from "./AccessGate";
import App from "./App";
import { AppProvider } from "./store";

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <AccessGate><AppProvider><App /></AppProvider></AccessGate>
  </StrictMode>,
);
