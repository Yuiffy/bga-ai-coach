import { existsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

export interface ServerConfig {
  projectRoot: string;
  host: string;
  port: number;
  dataDirectory: string;
  databasePath: string;
  sessionsDirectory: string;
}

export function loadServerConfig(
  environment: NodeJS.ProcessEnv = process.env,
): ServerConfig {
  const projectRoot = environment.BGA_COACH_ROOT
    ? resolve(environment.BGA_COACH_ROOT)
    : findProjectRoot(process.cwd());
  const dataDirectory = resolve(
    environment.BGA_COACH_DATA_DIR ?? join(projectRoot, ".data"),
  );
  const sessionsDirectory = resolve(
    environment.BGA_COACH_SESSIONS_DIR ?? join(projectRoot, "sessions"),
  );

  return {
    projectRoot,
    host: environment.BGA_COACH_HOST?.trim() || "127.0.0.1",
    port: parsePort(environment.BGA_COACH_PORT, 43_127),
    dataDirectory,
    databasePath: resolve(
      environment.BGA_COACH_DATABASE ?? join(dataDirectory, "coach.sqlite"),
    ),
    sessionsDirectory,
  };
}

function findProjectRoot(start: string): string {
  let current = resolve(start);
  while (true) {
    if (existsSync(join(current, "pnpm-workspace.yaml"))) return current;
    const parent = dirname(current);
    if (parent === current) return resolve(start);
    current = parent;
  }
}

function parsePort(value: string | undefined, fallback: number): number {
  if (!value) return fallback;
  const port = Number(value);
  if (!Number.isInteger(port) || port < 1 || port > 65_535) {
    throw new Error(`Invalid TCP port: ${value}`);
  }
  return port;
}
