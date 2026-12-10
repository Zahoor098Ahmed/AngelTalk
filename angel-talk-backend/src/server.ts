import mongoose from "mongoose";
import { execSync } from "child_process";
import { Server } from "http";
import { createApp } from "./app";
import { env } from "./config/env";
import { logger } from "./common/logger";
import { encryptedBackups } from "./modules/backups/backups.service";
import { seedAll } from "../scripts/seed";

let memoryServer: { stop: () => Promise<boolean | void> } | null = null;
const globalForServer = globalThis as unknown as {
  __angelTalkServer?: Server;
};

function freePortWindows(port: number) {
  try {
    if (process.platform === "win32") {
      const cmd = `powershell -NoProfile -Command "Get-NetTCPConnection -LocalPort ${port} -State Listen -ErrorAction SilentlyContinue | ForEach-Object { if ($_.OwningProcess -ne ${process.pid} -and $_.OwningProcess -gt 0) { Stop-Process -Id $_.OwningProcess -Force -ErrorAction SilentlyContinue } }"`;
      execSync(cmd, { stdio: "ignore" });
    }
  } catch {
    // Ignore errors
  }
}

async function bootstrap() {
  try {
    if (globalForServer.__angelTalkServer) {
      await new Promise<void>((resolve) => {
        globalForServer.__angelTalkServer?.close(() => resolve());
      });
    }

    // PRODUCTION: only the real database. Connect first (retrying until it answers), then accept requests.
    // A temporary in-memory database here would let parents sign up into data that is lost on restart.
    if (env.NODE_ENV === "production") {
      await connectProductionDatabase();
    }

    if (env.PASSWORD_RESET_WITHOUT_CODE) {
      logger.warn("TESTING PHASE: passwords can be reset with the email alone. Set PASSWORD_RESET_WITHOUT_CODE=false before real families use the app.");
    }

    const app = createApp();
    await encryptedBackups.start();

    const server: Server = app.listen(env.PORT, () => {
      logger.info(`Angel Talk Backend API listening on port ${env.PORT} (${env.NODE_ENV})`);
      logger.info(`Health check: http://localhost:${env.PORT}/api/v1/health`);
    });
    globalForServer.__angelTalkServer = server;

    server.on("error", (err: NodeJS.ErrnoException) => {
      if (env.NODE_ENV === "production") {
        logger.error({ err }, "HTTP server failed to start");
        process.exit(1);
      }
      if (err.code === "EADDRINUSE") {
        logger.warn(`Port ${env.PORT} was in use. Reclaiming port ${env.PORT}...`);
        freePortWindows(env.PORT);
        setTimeout(() => {
          server.close();
          server.listen(env.PORT);
        }, 500);
      } else {
        logger.error({ err }, "HTTP server error");
      }
    });

    // DEVELOPMENT ONLY below: instant local database, then switch to Atlas when it is reachable
    if (env.NODE_ENV === "production") {
      registerShutdown(server);
      return;
    }

    // 1. Start instant local database & seed immediately so login works with zero delay
    if (mongoose.connection.readyState !== 1) {
      try {
        const { MongoMemoryServer } = await import("mongodb-memory-server");
        const memInstance = await MongoMemoryServer.create();
        memoryServer = memInstance;
        const memUri = memInstance.getUri();
        await mongoose.connect(memUri, { autoIndex: true });
        await seedAll({ closeConnection: false });
        logger.info("Database 100% seeded and ready for instant login!");
      } catch (localErr) {
        logger.error({ localErr }, "Could not start local memory database");
      }
    }

    // 2. Attempt live MongoDB Atlas connection in background
    let atlasConnected = false;
    const tryConnectAtlas = async () => {
      if (atlasConnected) return;
      try {
        const testConn = await mongoose
          .createConnection(env.MONGO_URI, { serverSelectionTimeoutMS: 15000 })
          .asPromise();
        if (testConn.readyState === 1) {
          logger.info("Connected to live MongoDB Atlas! Switching over...");
          await testConn.close();
          if (memoryServer) {
            await mongoose.disconnect();
            await memoryServer.stop();
            memoryServer = null;
          }
          await mongoose.connect(env.MONGO_URI, { autoIndex: true });
          await seedAll({ closeConnection: false });
          logger.info("Switched to live MongoDB Atlas and seeded successfully!");
          atlasConnected = true;
        }
      } catch {
        // Keep using seeded local database while Atlas whitelist/credentials are pending
      }
    };

    tryConnectAtlas();
    const retryInterval = setInterval(async () => {
      if (atlasConnected) {
        clearInterval(retryInterval);
        return;
      }
      await tryConnectAtlas();
    }, 20000);

    registerShutdown(server);
  } catch (err) {
    logger.error({ err }, "Fatal startup error");
    process.exit(1);
  }
}

/** Production: connect to MONGO_URI, retrying every 5 s (e.g. while the server's IP is being allowed in Atlas). */
async function connectProductionDatabase(): Promise<void> {
  for (let attempt = 1; ; attempt++) {
    try {
      await mongoose.connect(env.MONGO_URI, { autoIndex: true, serverSelectionTimeoutMS: 15000 });
      logger.info("Connected to the production database.");
      await seedAll({ closeConnection: false });
      logger.info("Production database is ready.");
      return;
    } catch (err) {
      logger.error({ err: (err as Error).message, attempt }, "Cannot reach the production database yet; retrying in 5 s");
      await mongoose.disconnect().catch(() => undefined);
      await new Promise((r) => setTimeout(r, 5000));
    }
  }
}

function registerShutdown(server: Server) {
  const shutdown = async (signal: string) => {
    logger.info(`Received ${signal}. Shutting down gracefully...`);
    server.close(async () => {
      logger.info("HTTP server closed.");
      await mongoose.connection.close(false);
      if (memoryServer) {
        await memoryServer.stop();
      }
      logger.info("Database connection closed.");
      process.exit(0);
    });
  };
  process.on("SIGTERM", () => shutdown("SIGTERM"));
  process.on("SIGINT", () => shutdown("SIGINT"));
}

bootstrap();

