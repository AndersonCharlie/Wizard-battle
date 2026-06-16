import "./sync.js"; // local-first storage + account sync — must load before App mounts
import React from "react";
import { createRoot } from "react-dom/client";
import App from "./App.jsx";
import OAuthConsent from "./OAuthConsent.jsx";

// The OAuth consent page (for the Cowork MCP connector) is a distinct view at
// /oauth/consent — render it instead of the full app on that path.
const path = (typeof window !== "undefined" ? window.location.pathname : "/").replace(/\/+$/, "");
const isConsent = path === "/oauth/consent";

createRoot(document.getElementById("root")).render(isConsent ? <OAuthConsent /> : <App />);

// PWA: register the service worker in production builds only (don't cache the dev server)
if (import.meta.env.PROD && "serviceWorker" in navigator) {
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("/sw.js").catch(() => {});
  });
}
