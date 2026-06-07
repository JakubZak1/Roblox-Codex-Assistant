#!/usr/bin/env node

import { runCli } from "./cli";
import { logger } from "./utils/logger";

runCli(process.argv).catch((error: unknown) => {
  logger.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
