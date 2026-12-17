const path = require("node:path");

// 用 __dirname 确保 PM2 从任意目录执行时 cwd 都能正确指向 monorepo 子包
const repoRoot = __dirname;

// 2026-12-17 事故防复发：孤儿 server 占 3601 曾令 relight-web 以每秒一轮 EADDRINUSE
// 无限重启 8 天（每天 25MB error log、拖垮全机）。关键点：min_uptime 必须大于崩溃周期
// 时长（next dev 秒级即崩），否则每次重启都算 stable、计数器清零，max_restarts 形同虚设；
// exp_backoff 同时把重试间隔从 0 拉开到指数退避，两项合力让不自愈的崩溃在 ~10 次内停下。
const crashGuards = {
  max_restarts: 10,
  min_uptime: 10000,
  exp_backoff_restart_delay: 100,
};

module.exports = {
  apps: [
    {
      name: "relight-workers",
      cwd: path.join(repoRoot, "apps/backend"),
      script: "src/workers/index.ts",
      interpreter: "node",
      interpreter_args: "--import tsx",
      autorestart: true,
      max_memory_restart: "2G",
      kill_timeout: 10000,
      ...crashGuards,
      env: {
        NODE_ENV: "development",
        REPO_ROOT: repoRoot,
        PATH: process.env.PATH,
        // 视频生成（spawn claude -p）所需：PM2 resurrect 时 nvm 不在 PATH，必须绝对路径
        HOME: process.env.HOME,
        CLAUDE_CLI_PATH:
          process.env.CLAUDE_CLI_PATH ||
          `${process.env.HOME}/.nvm/versions/node/v22.22.2/bin/claude`,
        VIDEO_WORKSPACE_PATH: path.join(
          repoRoot,
          ".autopilot/runtime/requirements/20260725-每日视频生成/video-dryrun",
        ),
        // 动态视频壁纸（2026-09-13 开启）：每日精选后自动生成壁纸视频。
        // 关闭方式：此行删掉 + pm2 reload relight-workers --update-env
        DAILY_WALLPAPER_VIDEO: "true",
        // 壁纸视频生成引擎（20261014 h3.c BF16 接入，代码默认即 h3c，此处显式声明留回滚点）。
        // 回滚旧引擎：改 "honeydo" + pm2 reload relight-workers --update-env
        WALLPAPER_VIDEO_ENGINE: process.env.WALLPAPER_VIDEO_ENGINE || "h3c",
      },
    },
    {
      name: "relight-api",
      cwd: path.join(repoRoot, "apps/backend"),
      script: "src/index.ts",
      interpreter: "node",
      interpreter_args: "--import tsx",
      autorestart: true,
      max_memory_restart: "1G",
      kill_timeout: 10000,
      ...crashGuards,
      env: {
        NODE_ENV: "development",
        REPO_ROOT: repoRoot,
        PATH: process.env.PATH, // boot resurrect 时 API spawn 的 pnpm 需 PATH 解析
      },
    },
    {
      name: "relight-web",
      cwd: path.join(repoRoot, "apps/web"),
      script: "scripts/run-with-env.mjs",
      args: "node_modules/.bin/next dev",
      interpreter: "node",
      autorestart: true,
      max_memory_restart: "1G",
      kill_timeout: 10000,
      ...crashGuards,
      env: {
        NODE_ENV: "development",
        PATH: process.env.PATH,
      },
    },
  ],
};
