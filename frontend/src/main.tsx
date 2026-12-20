import "@fontsource-variable/open-sans/wdth.css";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import App from "./App";
import { startTheme } from "./lib/theme";
import "./styles.css";
import "./print.css";

startTheme();
createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
