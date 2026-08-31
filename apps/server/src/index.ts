import { createCoachServer } from "./app.js";
import { loadServerConfig } from "./config.js";

const config = loadServerConfig();
const server = await createCoachServer(config);

await server.app.listen({ host: config.host, port: config.port });
server.app.log.info(
  `BGA AI Coach API ready at http://${config.host}:${config.port}`,
);
server.app.log.info(`Sessions directory: ${config.sessionsDirectory}`);

let closing = false;
const shutdown = async (signal: string): Promise<void> => {
  if (closing) return;
  closing = true;
  server.app.log.info(`Received ${signal}; closing local services.`);
  await server.close();
};

process.once("SIGINT", () => void shutdown("SIGINT"));
process.once("SIGTERM", () => void shutdown("SIGTERM"));
