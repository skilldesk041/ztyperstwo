import { useState, useEffect } from 'react';

import { ThemeContext } from './ThemeContextStore';

export function ThemeProvider({ children }) {
    const [isDark, setIsDark] = useState(() => {
        const saved = localStorage.getItem('ztypers-theme');
        return saved === 'dark';
    });

    useEffect(() => {
        const theme = isDark ? 'dark' : 'light';
        const barColor = isDark ? '#111827' : '#FFFFFF';
        localStorage.setItem('ztypers-theme', theme);
        document.documentElement.setAttribute('data-theme', theme);
        document.documentElement.style.colorScheme = theme;
        document.documentElement.style.backgroundColor = barColor;

        let themeMeta = document.querySelector('meta[name="theme-color"]');
        if (!themeMeta) {
            themeMeta = document.createElement('meta');
            themeMeta.setAttribute('name', 'theme-color');
            document.head.appendChild(themeMeta);
        }
        themeMeta.setAttribute('content', barColor);

        const appleMeta = document.querySelector('meta[name="apple-mobile-web-app-status-bar-style"]');
        if (appleMeta) {
            appleMeta.setAttribute('content', isDark ? 'black' : 'default');
        }

        const tileMeta = document.querySelector('meta[name="msapplication-TileColor"]');
        if (tileMeta) {
            tileMeta.setAttribute('content', barColor);
        }

        // Sync native Android/iOS Capacitor StatusBar when running inside the wrapped app
        const nativeBar = window.Capacitor?.Plugins?.StatusBar;
        if (nativeBar) {
            nativeBar.setBackgroundColor?.({ color: barColor }).catch?.(() => {});
            nativeBar.setStyle?.({ style: isDark ? 'DARK' : 'LIGHT' }).catch?.(() => {});
        }
    }, [isDark]);

    const toggleTheme = () => setIsDark(prev => !prev);

    return (
        <ThemeContext.Provider value={{ isDark, toggleTheme }}>
            {children}
        </ThemeContext.Provider>
    );
}


