import { assertAccessTokenConfig } from "./access-tokens.js";
import { buildApp } from "./app.js";
import { initializeDatabase, pool } from "./db.js";
import { startRetention } from "./retention.js";
import { assertShopSearchConfig } from "./shop-channel.js";

const app = buildApp();

async function start(): Promise<void> {
  // B43: a broken API_ACCESS_TOKENS stops the start with the entry named, instead of a service that admits nobody
  const callers = assertAccessTokenConfig();
  app.log.info({ callers }, "access token callers");
  app.log.info({ shops: assertShopSearchConfig() }, "shops with a product search of their own");

  await initializeDatabase(app.log);

  // The daily retention job: off unless AI_CHAT_RETENTION is exactly `true` (see retention.ts).
  startRetention(pool, app.log);

  await app.listen({
    host: "0.0.0.0",
    port: Number(process.env.PORT ?? 3000)
  });
}

start().catch((error) => {
  app.log.error(error);
  process.exit(1);
});
