import { defineConfig } from '@playwright/test';

export default defineConfig({
    testDir: './tests/browser',
    projects: ['chromium','firefox','webkit'].map(browserName => ({
        name: browserName,
        use: { browserName },
    })),
    use: { baseURL: 'http://127.0.0.1:4173' },
    webServer: {
        command: 'npm run dev:emulator',
        url: 'http://127.0.0.1:4173',
        reuseExistingServer: false,
    },
});
