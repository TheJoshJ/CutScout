import { StrictMode } from "react"
import { createRoot } from "react-dom/client"
import "@fontsource-variable/archivo/wdth.css"
import "./styles.css"
import { App } from "./App.js"

async function bootstrap(): Promise<void> {
  if (!window.vodSearch && import.meta.env.DEV) {
    const { createDevMockApi } = await import("./dev-mock.js")
    window.vodSearch = createDevMockApi()
  }
  createRoot(document.getElementById("root")!).render(
    <StrictMode>
      <App />
    </StrictMode>
  )
}

void bootstrap()
