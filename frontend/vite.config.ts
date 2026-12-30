import react from '@vitejs/plugin-react';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';

// 开发服务器需要读取仓库根目录下的共享数据（server/prisma/seed/varieties.json）
const repoRoot = fileURLToPath(new URL('..', import.meta.url));

// 视觉服务的代理规则：前端统一请求同源 /vision/*，由 Vite 转发到 FastAPI（默认 8000 端口）
const visionProxy = {
  '/vision': {
    target: 'http://127.0.0.1:8000',
    changeOrigin: true,
    rewrite: (path: string) => path.replace(/^\/vision/, ''),
  },
};

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    fs: {
      allow: [repoRoot],
    },
    proxy: {
      // 开发环境把 /api 代理到 Node.js 服务端（默认 3000 端口）
      '/api': {
        target: 'http://127.0.0.1:3000',
        changeOrigin: true,
      },
      ...visionProxy,
    },
  },
  preview: {
    port: 4173,
    proxy: {
      '/api': {
        target: 'http://127.0.0.1:3000',
        changeOrigin: true,
      },
      ...visionProxy,
    },
  },
});
