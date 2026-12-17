#!/usr/bin/env node
import { spawn } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import net from "node:net";

// Next.js dev server 在加载 .env.local 之前就读取 PORT，所以 .env.local 里的 PORT 不能改 dev 端口。
// 这个包装脚本先解析 .env / .env.local 注入到子进程 env，再 spawn next dev/start，让 PORT 生效。

const env = { ...process.env };
for (const file of [".env", ".env.local"]) {
  if (!existsSync(file)) continue;
  const content = readFileSync(file, "utf8");
  for (const line of content.split("\n")) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const m = trimmed.match(/^([A-Z_][A-Z0-9_]*)=(.*)$/);
    if (m && env[m[1]] === undefined) env[m[1]] = m[2];
  }
}

const args = process.argv.slice(2);
if (args.length === 0) {
  process.stderr.write("Usage: run-with-env.mjs <cmd> [args...]\n");
  process.exit(1);
}

// 端口占用预检（2026-12-17 事故防复发）：PM2 daemon 未优雅关闭会留下孤儿 server 抱着端口，
// EADDRINUSE 崩溃循环不会自愈。与其留给 PM2 秒级重试堆 25MB 日志，不如启动前就说明「端口被谁占」。
// holder 解析刻意不用 lsof/ps——它们是全量进程枚举类工具，机器异常时会整体卡死（本次事故实测），
// SIGTERM 都杀不死；netstat 直读内核表、不枚举进程。所有外调带 3s 兜底，预检自身超时则 fail-open
// 放行，预检绝不新增故障面。
const race = (promise, ms, fallback) =>
  Promise.race([promise, new Promise((r) => setTimeout(() => r(fallback), ms))]);
const port = Number(env.PORT);
if (port > 0) {
  const probeResult = await race(
    new Promise((resolve) => {
      const probe = net.createServer();
      probe.once("error", (err) => resolve(err.code === "EADDRINUSE" ? "occupied" : "free"));
      probe.listen(port, () => probe.close(() => resolve("free")));
    }),
    3000,
    "probe-timeout",
  );

  if (probeResult === "occupied") {
    const netstatOut = await race(
      new Promise((resolve) => {
        const ns = spawn("netstat", ["-anv", "-p", "tcp"]);
        let out = "";
        ns.stdout.on("data", (chunk) => {
          out += chunk;
        });
        ns.on("error", () => resolve(""));
        ns.on("close", () => resolve(out));
      }),
      3000,
      "",
    );
    const line = netstatOut
      .split("\n")
      .find((l) => l.includes("LISTEN") && l.includes(`.${port} `));
    const m = line?.match(/([A-Za-z][\w.-]*):(\d+)(\s|$)/);
    const holder = m ? `${m[1]}:${m[2]}` : "未知";
    process.stderr.write(
      `PORT ${port} 已被占用（${holder}）。常见原因：上次 PM2 daemon 未优雅关闭留下的孤儿 server；确认后 kill 对应 pid 或换 PORT（详查：netstat -anv -p tcp | grep ${port}）。\n`,
    );
    process.exit(1);
  }
  // probe-timeout：预检自身无法判定（机器异常态），放行交给 next dev 自行报错
}

const child = spawn(args[0], args.slice(1), { stdio: "inherit", env });
child.on("exit", (code) => process.exit(code ?? 0));
