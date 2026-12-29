import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { execSync } from 'node:child_process'
import { readFileSync } from 'node:fs'

const pkg = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8'))
const appVersion = String(pkg.version || '1.0.0')

function resolveCommitSha() {
  const envSha = process.env.VERCEL_GIT_COMMIT_SHA || process.env.GITHUB_SHA || ''
  if (envSha) return envSha.slice(0, 7)
  try {
    return execSync('git rev-parse --short HEAD', { stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim()
  } catch {
    return 'local'
  }
}

const appCommit = resolveCommitSha()
const appBuildTime = new Date().toLocaleString('en-IN', {
  timeZone: 'Asia/Kolkata',
  day: '2-digit',
  month: 'short',
  hour: '2-digit',
  minute: '2-digit',
  hour12: true,
})
const versionPayload = JSON.stringify({
  version: appVersion,
  commit: appCommit,
  buildTime: appBuildTime,
})

// https://vite.dev/config/
export default defineConfig({
  define: {
    __APP_VERSION__: JSON.stringify(appVersion),
    __APP_COMMIT__: JSON.stringify(appCommit),
    __APP_BUILD_TIME__: JSON.stringify(appBuildTime),
  },
  server: {
    proxy: {
      '^/api/(student-login|qr-login|event-register)$': {
        target: 'https://ztyperstwo.vercel.app',
        changeOrigin: true,
      },
    },
  },
  plugins: [
    react(),
    {
      name: 'app-version-manifest',
      configureServer(server) {
        server.middlewares.use('/version.json', (_request, response) => {
          response.setHeader('Cache-Control', 'no-store');
          response.setHeader('Content-Type', 'application/json');
          response.end(versionPayload);
        });
      },
      generateBundle() {
        this.emitFile({
          type: 'asset',
          fileName: 'version.json',
          source: versionPayload,
        });
      },
    },
    {
      name: 'local-competition-clock',
      configureServer(server) {
        server.middlewares.use('/api/competition-clock', (request, response) => {
          response.setHeader('Cache-Control', 'no-store');
          response.setHeader('Content-Type', 'application/json');
          response.end(JSON.stringify({ serverTimeMs: Date.now() }));
        });
      },
    },
  ],
})
