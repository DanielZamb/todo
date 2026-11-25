import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "./index.css";
import App from "./App.tsx";
import { initSystemAppearance } from "./shell/appearance-init.ts";

initSystemAppearance();

const root = document.getElementById("root");
if (!root) throw new Error("Todo renderer root is missing.");

createRoot(root).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
