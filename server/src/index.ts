import { loadDotEnv } from "./env.js";
import { buildApp } from "./app.js";
import { BackupService } from "./backup.js";
import { backupDir, backupEveryMinutes, backupKeep } from "./config.js";
import { createPodCellMinter } from "./ckb/pod-cell.js";
import { NetoCoordinator } from "./engine.js";
import { createSettlementGateway } from "./fiber/gateway.js";

// Before anything reads the environment. Variables that are already set are left alone.
loadDotEnv();

const PORT = Number(process.env.PORT ?? 4000);
const HOST = process.env.HOST ?? "0.0.0.0";

const gateway = await createSettlementGateway();
const podCellMinter = createPodCellMinter();
const coordinator = new NetoCoordinator(gateway, { podCellMinter });
await coordinator.init();

const backup = new BackupService(coordinator.database, backupDir(), backupKeep(), backupEveryMinutes() * 60_000);
backup.start();

const app = await buildApp(coordinator, {
  backup,
  logger: true,
  trustProxy: process.env.NETO_TRUST_PROXY === "1",
});

app.log.info(
  {
    engineMode: gateway.mode,
    engineLabel: gateway.engineLabel,
    liveCkbMinter: podCellMinter.isLive,
  },
  "Neto settlement engine initialized"
);

const shutdown = async () => {
  backup.stop();
  coordinator.shutdown();
  await app.close();
  process.exit(0);
};
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);

await app.listen({ port: PORT, host: HOST });
