import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import type { AddressInfo } from "node:net";
import { verifyInitData, signInitData } from "../selfhost/initdata.js";
import { configureApi, callApi, api, encodeParams, InputFile, BotApiError } from "../selfhost/api.js";
import { createServer } from "../selfhost/server.js";
import { runPoller } from "../selfhost/poller.js";
import { isAppUrl } from "../tgcloud/lib/links.js";

const TOKEN = "123456:TEST-token-for-selfhost-tests-0000000";
const NOW = 1_800_000_000_000;

describe("selfhost: initData", () => {
  const user = { id: 777, first_name: "Тест", language_code: "ru" };
  const fresh = () => signInitData({ auth_date: Math.floor(NOW / 1000) - 60, query_id: "q1", user }, TOKEN);

  it("принимает подпись бота и разбирает user", () => {
    const d = verifyInitData(fresh(), TOKEN, { now: NOW });
    expect(d?.user).toEqual(user);
    expect(d?.query_id).toBe("q1");
  });

  it("отвергает чужой токен, подмену и просроченные данные", () => {
    expect(verifyInitData(fresh(), "999:other-token-xxxxxxxxxxxxxxxxxxxxxxxxx", { now: NOW })).toBeNull();
    expect(verifyInitData(fresh().replace("777", "778"), TOKEN, { now: NOW })).toBeNull();
    expect(verifyInitData(fresh(), TOKEN, { now: NOW + 2 * 86_400_000 })).toBeNull();
    expect(verifyInitData("", TOKEN)).toBeNull();
    expect(verifyInitData("user=1&hash=zz", TOKEN)).toBeNull();
  });
});

describe("selfhost: Bot API", () => {
  let calls: { url: string; init: any }[] = [];
  let reply: (url: string, init: any) => any = () => ({ ok: true, result: true });
  beforeEach(() => {
    calls = [];
    reply = () => ({ ok: true, result: true });
    configureApi({
      token: TOKEN,
      fetch: (async (url: string, init: any) => {
        calls.push({ url, init });
        const r = reply(url, init);
        return { ok: true, status: 200, statusText: "OK", json: async () => r } as any;
      }) as any,
    });
  });

  it("без файлов — JSON, ответ без обёртки", async () => {
    reply = () => ({ ok: true, result: { message_id: 5 } });
    expect(await api.sendMessage({ chat_id: 1, text: "hi", reply_markup: undefined })).toEqual({ message_id: 5 });
    expect(calls[0].url).toMatch(/\/bot123456:.+\/sendMessage$/);
    expect(JSON.parse(calls[0].init.body)).toEqual({ chat_id: 1, text: "hi" });
  });

  it("InputFile верхнего уровня — поле формы, вложенный — attach://", () => {
    const top = encodeParams({ chat_id: 1, document: new InputFile(new Uint8Array([1, 2]), "a.txt") });
    expect(top.form?.get("document")).toBeInstanceOf(Blob);
    expect(top.form?.get("chat_id")).toBe("1");
    const nested = encodeParams({ chat_id: 1, media: [{ type: "document", media: new InputFile(new Uint8Array([3]), "b.txt") }] });
    expect(JSON.parse(String(nested.form?.get("media")))).toEqual([{ type: "document", media: "attach://file0" }]);
    expect(nested.form?.get("file0")).toBeInstanceOf(Blob);
  });

  it("ошибка → BotApiError с кодом; отсутствие sendRichMessage — как 400 (переход на HTML)", async () => {
    reply = () => ({ ok: false, error_code: 403, description: "Forbidden: bot was blocked by the user" });
    await expect(callApi("sendMessage", { chat_id: 1, text: "x" })).rejects.toMatchObject({ code: 403 });
    reply = () => ({ ok: false, error_code: 404, description: "Not Found" });
    const e = await callApi("sendRichMessage", { chat_id: 1 }).catch((x) => x);
    expect(e).toBeInstanceOf(BotApiError);
    expect(e.code).toBe(400);
  });

  it("getFileContent: getFile + скачивание по file_path", async () => {
    reply = (url) => (url.endsWith("/getFile") ? { ok: true, result: { file_id: "F", file_path: "docs/a.bin" } } : null);
    configureApi({
      token: TOKEN,
      fetch: (async (url: string, init: any) => {
        calls.push({ url, init });
        if (url.includes("/file/bot")) return { ok: true, status: 200, arrayBuffer: async () => new Uint8Array([9, 8]).buffer } as any;
        return { ok: true, status: 200, json: async () => reply(url, init) } as any;
      }) as any,
    });
    expect(Array.from(await api.getFileContent("F"))).toEqual([9, 8]);
    expect(calls.at(-1)?.url).toMatch(/\/file\/bot123456:.+\/docs\/a\.bin$/);
  });
});

describe("selfhost: HTTP-сервер", () => {
  let dir: string;
  let base: string;
  let server: ReturnType<typeof createServer>;
  const seen: any[] = [];
  beforeEach(async () => {
    dir = mkdtempSync(path.join(tmpdir(), "mk-dist-"));
    writeFileSync(path.join(dir, "index.html"), "<!doctype html><html><head><title>t</title></head><body></body></html>");
    server = createServer({
      distDir: dir, token: TOKEN,
      callEndpoint: async (name, input, initData) => { seen.push({ name, input, initData }); return { status: 200, body: { ok: true, result: { echo: input } } }; },
    });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  afterEach(() => { server.close(); rmSync(dir, { recursive: true, force: true }); });

  it("отдаёт index.html с меткой selfhost и SPA-маршрутами, не выпускает за dist", async () => {
    const r = await fetch(`${base}/chat/1`);
    expect(r.status).toBe(200);
    const html = await r.text();
    expect(html).toContain('<meta name="app-runtime" content="selfhost" />');
    expect(r.headers.get("content-security-policy")).toContain("script-src 'self' https://telegram.org");
    expect((await fetch(`${base}/..%2F..%2Fetc%2Fpasswd.txt`)).status).toBe(404);
  });

  it("/api: без подписи — 401, с подписью — endpoint получает проверенные initData", async () => {
    expect((await fetch(`${base}/api/bootstrap`, { method: "POST", body: "{}" })).status).toBe(401);
    const initData = signInitData({ auth_date: Math.floor(Date.now() / 1000), user: { id: 5 } }, TOKEN);
    const r = await fetch(`${base}/api/feed`, { method: "POST", headers: { "X-Telegram-Init-Data": initData }, body: JSON.stringify({ a: 1 }) });
    expect(await r.json()).toEqual({ ok: true, result: { echo: { a: 1 } } });
    expect(seen.at(-1)).toMatchObject({ name: "feed", initData: { user: { id: 5 } } });
    expect((await fetch(`${base}/api/..%2Fx`, { method: "POST", headers: { "X-Telegram-Init-Data": initData } })).status).toBe(404);
  });
});

describe("selfhost: приём апдейтов", () => {
  it("обрабатывает по порядку, сдвигает offset, повторяет сбой", async () => {
    const order: number[] = [];
    let polls = 0;
    const stop = { stopped: false };
    let failOnce = true;
    const fake = {
      deleteWebhook: async () => true,
      getUpdates: async (p: any) => {
        polls++;
        if (polls === 1) { expect(p.offset).toBeUndefined(); return [{ update_id: 10, message: {} }, { update_id: 11, business_message: {} }]; }
        expect(p.offset).toBe(12);
        stop.stopped = true;
        return [];
      },
    };
    await runPoller({
      api: fake as any, allowed: ["message", "business_message"], log: () => {}, stop, retryDelayMs: 1,
      dispatch: async (u) => { if (u.update_id === 11 && failOnce) { failOnce = false; throw new Error("boom"); } order.push(u.update_id); },
    });
    expect(order).toEqual([10, 11]);
  });
});

describe("selfhost: адрес Mini App", () => {
  it("кнопки принимают tgcloud и быстрые туннели Cloudflare, но не чужие адреса", () => {
    expect(isAppUrl("https://app42.tgcloud.ai")).toBe(true);
    expect(isAppUrl("https://quiet-river-blue-moon.trycloudflare.com")).toBe(true);
    expect(isAppUrl("https://evil.example")).toBe(false);
    expect(isAppUrl("https://x.trycloudflare.com.evil.example")).toBe(false);
    expect(isAppUrl("http://quiet-river.trycloudflare.com")).toBe(false);
  });
});
