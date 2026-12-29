import { StrictMode } from "react"
import { createRoot } from "react-dom/client"

import "./index.css"
import { App } from "@/App"

// Lets the interface run in a plain browser while developing.
if (import.meta.env.DEV && !("__TAURI_INTERNALS__" in window))
  await import("@/dev/bridge")

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>
)
