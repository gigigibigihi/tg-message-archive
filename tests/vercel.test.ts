import { describe, it, expect, beforeEach, afterEach } from "vitest";
import http from "node:http";
import type { AddressInfo } from "node:net";
import handler, { readEnv, webhookSecret, runtime } from "../selfhost/vercel/function.js";

describe("vercel: настройки из окружения", () => {
  it("берёт BOT_TOKEN и Turso, libsql:// превращает в https://", () => {
    const e = readEnv({ BOT_TOKEN: " 1:abc ", TURSO_DATABASE_URL: "libsql://db-user.turso.io", TURSO_AUTH_TOKEN: "t", VERCEL_PROJECT_PRODUCTION_URL: "mk.vercel.app" });
    expect(e).toMatchObject({ token: "1:abc", url: "https://db-user.turso.io", authToken: "t", host: "mk.vercel.app" });
  });

  it("находит базу интеграции с префиксом, но не чужие DATABASE_URL", () => {
    expect(readEnv({ STORAGE_TURSO_DATABASE_URL: "libsql://x.turso.io", STORAGE_TURSO_AUTH_TOKEN: "k" })).toMatchObject({ url: "https://x.turso.io", authToken: "k" });
    expect(readEnv({ DATABASE_URL: "postgres://u@h/db" }).url).toBe("");
  });

  it("секрет вебхука постоянный, допустимый для Telegram и зависит от токена", () => {
    const s = webhookSecret("1:abc");
    expect(s).toBe(webhookSecret("1:abc"));
    expect(s).toMatch(/^[A-Za-z0-9_-]{1,256}$/);
    expect(s).not.toBe(webhookSecret("1:abd"));
  });

  it("в сборке те же обработчики и endpoints, что в tgcloud/", () => {
    expect(runtime.HANDLERS).toContain("business_message");
    expect(runtime.HANDLERS).toContain("deleted_business_messages");
    expect(runtime.ENDPOINTS).toContain("bootstrap");
    expect(runtime.ENDPOINTS).not.toContain("adminRun");
  });
});

describe("vercel: функция без настроек", () => {
  let server: http.Server;
  let base: string;
  const saved = { ...process.env };
  beforeEach(async () => {
    for (const k of Object.keys(process.env)) if (/BOT_TOKEN|DATABASE_URL|AUTH_TOKEN|LIBSQL/.test(k)) delete process.env[k];
    server = http.createServer((req, res) => { void handler(req, res); });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  afterEach(() => { server.close(); process.env = { ...saved }; });

  it("/api/setup подсказывает, что добавить; API отвечает 503", async () => {
    const r = await fetch(`${base}/api/main?route=setup`);
    expect(r.status).toBe(503);
    expect(await r.text()).toContain("BOT_TOKEN");
    process.env.BOT_TOKEN = "1:abc";
    const r2 = await fetch(`${base}/api/setup`);
    expect(await r2.text()).toContain("Turso");
    expect((await fetch(`${base}/api/feed`, { method: "POST", body: "{}" })).status).toBe(503);
    expect((await fetch(`${base}/api/feed`)).status).toBe(405);
  });
});
