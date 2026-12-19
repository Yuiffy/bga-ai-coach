module.exports = {
  apps: [
    {
      name: "bga-ai-coach-server",
      cwd: __dirname,
      script: "apps/server/src/index.ts",
      interpreter: "node",
      exec_mode: "fork",
      instances: 1,
      node_args: "--import tsx --max-old-space-size=256",
      max_memory_restart: "320M",
      watch: false,
      autorestart: true,
      min_uptime: "10s",
      max_restarts: 5,
      restart_delay: 1000,
      kill_timeout: 5000,
      env: {
        NODE_ENV: "production",
      },
    },
  ],
};
