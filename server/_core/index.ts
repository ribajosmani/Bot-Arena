import "dotenv/config";
import express from "express";
import { createServer } from "http";
import net from "net";
import { createExpressMiddleware } from "@trpc/server/adapters/express";
import { registerOAuthRoutes } from "./oauth";
import { appRouter } from "../routers";
import { createContext } from "./context";
import { serveStatic, setupVite } from "./vite";
import { setupWebSocket } from "../websocket";
import { getDefenseEngine } from "../defense/engine";
import { defenseGate, defenseInspect } from "../defense/middleware";
import { setupAuditLog, setupDefenseSocket } from "../defense/socket";

/**
 * TRUST_PROXY controls whether X-Forwarded-For is believed when working out
 * the client IP. Leave unset when the server is directly exposed; set it to
 * the number of proxy hops (e.g. "1") when running behind a load balancer.
 */
function trustProxySetting(): boolean | number | string {
  const raw = process.env.TRUST_PROXY;
  if (!raw || raw === "false") return false;
  if (raw === "true") return true;
  const hops = Number(raw);
  return Number.isInteger(hops) ? hops : raw;
}

function isPortAvailable(port: number): Promise<boolean> {
  return new Promise(resolve => {
    const server = net.createServer();
    server.listen(port, () => {
      server.close(() => resolve(true));
    });
    server.on("error", () => resolve(false));
  });
}

async function findAvailablePort(startPort: number = 3000): Promise<number> {
  for (let port = startPort; port < startPort + 20; port++) {
    if (await isPortAvailable(port)) {
      return port;
    }
  }
  throw new Error(`No available port found starting from ${startPort}`);
}

async function startServer() {
  const app = express();
  const server = createServer(app);
  app.set("trust proxy", trustProxySetting());

  // Shield: reject banned/flooding sources before any other work is done
  const shield = getDefenseEngine();
  setupAuditLog(shield);
  app.use(defenseGate(shield));
  // Configure body parser with larger size limit for file uploads
  app.use(express.json({ limit: "50mb" }));
  app.use(express.urlencoded({ limit: "50mb", extended: true }));
  // Shield: inspect URL, body and headers for attack signatures
  app.use(defenseInspect(shield));
  // Real-time channels (battle feed + defense console)
  const io = setupWebSocket(server);
  setupDefenseSocket(io, shield);
  // OAuth callback under /api/oauth/callback
  registerOAuthRoutes(app);
  // tRPC API
  app.use(
    "/api/trpc",
    createExpressMiddleware({
      router: appRouter,
      createContext,
    })
  );
  // development mode uses Vite, production mode uses static files
  if (process.env.NODE_ENV === "development") {
    await setupVite(app, server);
  } else {
    serveStatic(app);
  }

  const preferredPort = parseInt(process.env.PORT || "3000");
  const port = await findAvailablePort(preferredPort);

  if (port !== preferredPort) {
    console.log(`Port ${preferredPort} is busy, using port ${port} instead`);
  }

  server.listen(port, () => {
    console.log(`Server running on http://localhost:${port}/`);
  });
}

startServer().catch(console.error);
