import { createRoot } from "react-dom/client";
import { App } from "./App";
import { unlockAudio } from "./lib/alarm";
import "./index.css";
import "./dashboard-theme.css";

// Browsers only allow audio after a user gesture.  Warm the context once so a
// later SOS alarm is not blocked by autoplay policy.
window.addEventListener("pointerdown", () => unlockAudio(), { once: true });

const container = document.getElementById("root");
if (container) {
  createRoot(container).render(<App />);
}
