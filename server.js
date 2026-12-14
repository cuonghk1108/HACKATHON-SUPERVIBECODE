#!/usr/bin/env node
/**
 * Standard root Node.js entry point (`node server.js` / `npm start`) for VPS & Hosting Panels.
 * Delegates to scripts/start-panel.mjs to launch FastAPI + Next.js cleanly on process.env.PORT.
 */
import "./scripts/start-panel.mjs";
