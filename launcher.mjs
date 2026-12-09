import { execFile, spawn } from "node:child_process";
import { access, readFile, stat, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { installTranslations } from "./overlay.mjs";

const runCommand = promisify(execFile);
const dictionaryFile = new URL("./界面词表.json", import.meta.url);
const overlayFile = new URL("./overlay.mjs", import.meta.url);
const preferenceFile = new URL("./.language", import.meta.url);
const activePortFile = join(homedir(), "Library", "Application Support", "Antigravity", "DevToolsActivePort");
const runnerFile = fileURLToPath(import.meta.url);
const worldName = "local-antigravity-chinese";
const sessionKey = "__localAntigravityChinese";
const overlayVersion = 3;
const socketTimeout = 2500;
const desktopPaths = /^\/(?:|c\/[\w-]+\/?|sidecars(?:\/[\w-]+)?\/?|customizations(?:\/[\w.~%-]+)*\/?)$/u;

export function parseDictionary(source) {
  const dictionary = JSON.parse(source);
  if (!dictionary || typeof dictionary !== "object" || Array.isArray(dictionary)) {
    throw new Error("词表须为 JSON 对象。");
  }
  for (const [english, chinese] of Object.entries(dictionary)) {
    if (!english.trim() || english.trim() !== english || typeof chinese !== "string" || !chinese.trim()) {
      throw new Error("词条的英文原文和中文译文都须为非空字符串，英文原文首尾不留空格。");
    }
  }
  return dictionary;
}

class DebugSocket {
  constructor(socket) {
    this.socket = socket;
    this.sequence = 0;
    this.pending = new Map();
    socket.addEventListener("message", event => {
      const message = JSON.parse(event.data);
      const reply = this.pending.get(message.id);
      if (!reply) return;
      this.pending.delete(message.id);
      clearTimeout(reply.timeout);
      if (message.error) reply.reject(new Error(message.error.message));
      else reply.resolve(message.result);
    });
    socket.addEventListener("close", () => {
      for (const reply of this.pending.values()) {
        clearTimeout(reply.timeout);
        reply.reject(new Error("界面调试连接已关闭。"));
      }
      this.pending.clear();
    });
  }

  static async connect(url) {
    const socket = new WebSocket(url);
    try {
      await new Promise((resolve, reject) => {
        socket.addEventListener("open", resolve, { once: true });
        socket.addEventListener("error", () => reject(new Error("连接界面失败。")), { once: true });
        socket.addEventListener("close", () => reject(new Error("界面调试连接已关闭。")), { once: true });
        AbortSignal.timeout(socketTimeout).addEventListener("abort", () => {
          reject(new Error("连接界面超时。"));
        }, { once: true });
      });
      return new DebugSocket(socket);
    } catch (error) {
      socket.close();
      throw error;
    }
  }

  request(method, params = {}) {
    return new Promise((resolve, reject) => {
      if (this.socket.readyState !== WebSocket.OPEN) {
        reject(new Error("界面调试连接已关闭。"));
        return;
      }
      const id = ++this.sequence;
      const timeout = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`${method} 超时。`));
      }, socketTimeout);
      this.pending.set(id, { resolve, reject, timeout });
      try {
        this.socket.send(JSON.stringify({ id, method, params }));
      } catch (error) {
        clearTimeout(timeout);
        this.pending.delete(id);
        reject(error);
      }
    });
  }

  close() {
    this.socket.close();
  }
}

export class AppPage {
  constructor(socket) {
    this.socket = socket;
    this.context = undefined;
  }

  static async connect(url) {
    return new AppPage(await DebugSocket.connect(url));
  }

  async apply(origin, dictionary, revision, language = "zh", render = installTranslations) {
    const { frameTree } = await this.socket.request("Page.getFrameTree");
    const { executionContextId } = await this.socket.request("Page.createIsolatedWorld", {
      frameId: frameTree.frame.id,
      worldName,
    });
    this.context = executionContextId;
    const key = JSON.stringify(sessionKey);
    const content = JSON.stringify(dictionary);
    const expression = `(() => {
      if (location.origin !== ${JSON.stringify(origin)} || self !== top ||
        !new RegExp(${JSON.stringify(desktopPaths.source)}, "u").test(location.pathname)) return false;
      const prior = globalThis[${key}];
      const change = prior?.takePreference?.();
      const next = change?.language ?? ${JSON.stringify(language)};
      if (prior?.version !== ${overlayVersion} || prior?.revision !== ${revision}) {
        if (!(${render.toString()})(${content}, next)) return false;
        globalThis[${key}].revision = ${revision};
        globalThis[${key}].version = ${overlayVersion};
      } else {
        prior.setLanguage(next);
      }
      return { active: true, change };
    })()`;
    const response = await this.socket.request("Runtime.evaluate", {
      contextId: this.context,
      expression,
      returnByValue: true,
    });
    if (response.exceptionDetails) throw new Error("页面词表加载失败。");
    const result = response.result.value;
    this.preference = result?.change;
    return result?.active === true;
  }

  async disconnect() {
    if (this.context !== undefined) {
      try {
        await this.socket.request("Runtime.evaluate", {
          contextId: this.context,
          expression: `globalThis[${JSON.stringify(sessionKey)}]?.restore()`,
        });
      } catch {
        // The application may have navigated or closed.
      }
    }
    this.socket.close();
  }
}

async function findApplication() {
  for (const directory of ["/Applications", join(homedir(), "Applications")]) {
    const bundle = join(directory, "Antigravity.app");
    const binary = join(bundle, "Contents", "MacOS", "Antigravity");
    try {
      await access(binary);
    } catch {
      continue;
    }
    const { stdout } = await runCommand("/usr/libexec/PlistBuddy", [
      "-c", "Print :CFBundleShortVersionString", join(bundle, "Contents", "Info.plist"),
    ]);
    return { bundle, binary, version: stdout.trim() };
  }
  throw new Error("找不到 Antigravity.app。请把 Google 官方桌面版装到「应用程序」。");
}

async function processList() {
  const { stdout } = await runCommand("/bin/ps", ["-axo", "pid=,ppid=,comm="]);
  const rows = new Map();
  for (const line of stdout.split("\n")) {
    const result = line.trim().match(/^(\d+)\s+(\d+)\s+(.+)$/);
    if (result) rows.set(Number(result[1]), { parent: Number(result[2]), executable: result[3] });
  }
  return rows;
}

async function listeners(port) {
  try {
    const { stdout } = await runCommand("/usr/sbin/lsof", [
      "-nP", "-a", `-i4TCP:${port}`, "-sTCP:LISTEN", "-Fpn",
    ], { timeout: 1800 });
    const endpoints = [];
    let pid;
    for (const line of stdout.split("\n")) {
      if (line.startsWith("p")) pid = Number(line.slice(1));
      if (line.startsWith("n")) endpoints.push({ pid, address: line.slice(1) });
    }
    return endpoints;
  } catch {
    return [];
  }
}

export function desktopPagePort(value) {
  try {
    const url = new URL(value);
    if (url.protocol === "https:" && url.hostname === "127.0.0.1" && url.port
        && !url.username && !url.password && desktopPaths.test(url.pathname)) {
      return Number(url.port);
    }
  } catch {
    // Incomplete page URLs are common while an Electron window is starting.
  }
  return 0;
}

async function ownedDesktopOrigin(url, app, appPid, processes, cache) {
  const port = desktopPagePort(url);
  if (!port) return undefined;
  if (!cache.has(port)) {
    const expected = join(app.bundle, "Contents", "Resources", "bin", "language_server");
    cache.set(port, listeners(port).then(endpoints => endpoints.length > 0 && endpoints.every(endpoint => {
      const owner = processes.get(endpoint.pid);
      return endpoint.address === `127.0.0.1:${port}` &&
        owner?.parent === appPid && owner.executable === expected;
    })));
  }
  return await cache.get(port) ? `https://127.0.0.1:${port}` : undefined;
}

function debugPageURL(value, port) {
  try {
    const url = new URL(value);
    return url.origin === `ws://127.0.0.1:${port}` && !url.username && !url.password &&
      /^\/devtools\/page\/[\w-]+$/.test(url.pathname) && !url.search && !url.hash;
  } catch {
    return false;
  }
}

async function waitForDebugPort(pid, appProcess, isStopped) {
  let spawnError;
  appProcess?.once("error", error => { spawnError = error; });
  const deadline = Date.now() + 25000;
  while (Date.now() < deadline && !isStopped()) {
    if (spawnError) throw spawnError;
    if (!running(pid)) {
      throw new Error("Antigravity 在加载界面前退出了。");
    }
    const metadata = await readFile(activePortFile, "utf8").catch(error => {
      if (error.code === "ENOENT") return "";
      throw error;
    });
    const [portText, route] = metadata.trim().split(/\r?\n/);
    const port = Number(portText);
    if (Number.isInteger(port) && port > 1023 && port <= 65535 && /^\/devtools\/browser\/[\w-]+$/.test(route)) {
      const [endpoint, ...others] = await listeners(port);
      if (endpoint?.pid === pid && endpoint.address === `127.0.0.1:${port}` && !others.length) return port;
    }
    await delay(350);
  }
  if (isStopped()) return undefined;
  throw new Error("Antigravity 调试接口启动超时。可继续使用原版界面。");
}

async function fetchPages(port) {
  const response = await fetch(`http://127.0.0.1:${port}/json/list`, {
    signal: AbortSignal.timeout(socketTimeout),
    redirect: "error",
  });
  if (!response.ok) throw new Error("无法读取 Antigravity 窗口列表。");
  const targets = await response.json();
  return targets.filter(target => target.type === "page" && debugPageURL(target.webSocketDebuggerUrl, port));
}

async function syncWindows({ app, pid, port, pages, dictionary, revision, language, render }) {
  const [targets, processes] = await Promise.all([fetchPages(port), processList()]);
  const cache = new Map();
  const origins = await Promise.all(targets.map(target => ownedDesktopOrigin(target.url, app, pid, processes, cache)));
  const active = new Set();
  let applied = 0;
  const preferences = [];
  await Promise.all(targets.map(async (target, index) => {
    const origin = origins[index];
    if (!origin) return;
    active.add(target.id);
    let page = pages.get(target.id);
    try {
      if (!page) {
        page = await AppPage.connect(target.webSocketDebuggerUrl);
        pages.set(target.id, page);
      }
      if (await page.apply(origin, dictionary, revision, language, render)) {
        applied++;
        if (page.preference) preferences.push(page.preference);
      }
    } catch {
      // Window reloads invalidate the old isolated world. Retry next cycle.
      if (page) await page.disconnect();
      pages.delete(target.id);
    }
  }));
  await Promise.all([...pages].map(async ([id, page]) => {
    if (!active.has(id)) {
      pages.delete(id);
      await page.disconnect();
    }
  }));
  return { applied, preferences };
}

async function readLanguage() {
  try {
    return (await readFile(preferenceFile, "utf8")).trim() === "en" ? "en" : "zh";
  } catch (error) {
    if (error.code !== "ENOENT") console.error("没能读取上次语言选择，本次使用简体中文。");
    return "zh";
  }
}

function running(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

async function launch() {
  let source = await readFile(dictionaryFile, "utf8");
  let dictionary = parseDictionary(source);
  if (process.argv[2] === "--check") {
    console.log(`词表校验通过，共 ${Object.keys(dictionary).length} 条。`);
    return;
  }
  const app = await findApplication();
  const existing = [...(await processList())].filter(([, row]) =>
    row.executable.endsWith("/Antigravity.app/Contents/MacOS/Antigravity"));
  const attaching = process.argv[2] === "--attach-existing";
  if (attaching) {
    if (existing.length !== 1 || existing[0][1].executable !== app.binary) {
      throw new Error("找不到可安全连接的 Antigravity 窗口。");
    }
  } else if (existing.length) {
    throw new Error("Antigravity 已在运行。请先保存工作，按 ⌘Q 退出，再双击中文启动器。");
  }

  console.log(`正在${attaching ? "连接" : "启动"} Antigravity ${app.version}…`);
  let language = await readLanguage();
  let overlayTime = (await stat(overlayFile)).mtimeMs;
  let render = installTranslations;
  let stopped = false;
  const stop = () => { stopped = true; };
  const signals = ["SIGINT", "SIGTERM", "SIGHUP"];
  for (const signal of signals) process.on(signal, stop);
  // A launcher exit must not close a logging pipe in Electron.
  const proc = attaching ? null : spawn(app.binary, [
    "--remote-debugging-address=127.0.0.1",
    "--remote-debugging-port=0",
  ], { detached: true, stdio: "ignore" });
  proc?.unref();
  const pid = attaching ? existing[0][0] : proc.pid;
  const pages = new Map();
  let revision = 1;
  let status = "";
  let badSource;
  try {
    const port = await waitForDebugPort(pid, proc, () => stopped);
    if (!port) return;
    let retries = 0;
    while (!stopped && running(pid)) {
      try {
        const latest = await readFile(dictionaryFile, "utf8");
        if (latest !== source && latest !== badSource) {
          try {
            dictionary = parseDictionary(latest);
            source = latest;
            badSource = undefined;
            revision++;
            console.log(`词表已更新，共 ${Object.keys(dictionary).length} 条。`);
          } catch (error) {
            badSource = latest;
            console.error(`词表有误，继续使用上一版。 ${error.message}`);
          }
        }
      } catch (error) {
        if (badSource !== error.code) console.error("暂时读不到词表，继续使用上一版。");
        badSource = error.code;
      }
      const nextOverlayTime = await stat(overlayFile).then(info => info.mtimeMs).catch(() => overlayTime);
      if (nextOverlayTime !== overlayTime) {
        overlayTime = nextOverlayTime;
        try {
          const module = await import(`${overlayFile.href}?mtime=${overlayTime}`);
          if (typeof module.installTranslations !== "function") throw new Error("找不到界面翻译入口。");
          render = module.installTranslations;
          revision++;
        } catch (error) {
          console.error(`界面规则加载失败，继续使用上一版。 ${error.message}`);
        }
      }
      try {
        const { applied, preferences } = await syncWindows({ app, pid, port, pages, dictionary, revision, language, render });
        const choice = preferences.filter(item => ["zh", "en"].includes(item.language) && Number.isFinite(item.time))
          .sort((first, second) => second.time - first.time)[0];
        if (choice && choice.language !== language) {
          language = choice.language;
          await writeFile(preferenceFile, language + "\n", { mode: 0o600 }).catch(() => {
            console.error("本次语言已切换，但未能保存下次启动的语言偏好。");
          });
        }
        retries = 0;
        const next = applied ? `已连接 ${applied} 个本地窗口，当前语言为${language === "zh" ? "简体中文" : "英语"}。` : "等待本地 Antigravity 页面加载…";
        if (next !== status) console.log(next);
        status = next;
      } catch (error) {
        if (++retries >= 5 && running(pid)) throw error;
      }
      await delay(1300);
    }
  } finally {
    await Promise.all([...pages.values()].map(page => page.disconnect()));
    for (const signal of signals) process.off(signal, stop);
  }
}

if (process.argv[1] === runnerFile) {
  launch().catch(error => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
