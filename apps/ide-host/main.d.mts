import type { Server } from "node:http";
export function createIdeHost(options: {
  token: string;
  appOrigin: string;
  hostname?: string;
  port?: number;
}): Server;
