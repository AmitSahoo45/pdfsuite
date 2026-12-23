'use client';

import { Moon, Sun } from 'lucide-react';

import { THEME_STORAGE_KEY } from './themeScript';

/** Both icons are in the markup and CSS picks one, so nothing flickers before React starts. */
const ThemeToggle = ({ className }: { className?: string }) => {
    const toggle = () => {
        const dark = document.documentElement.classList.toggle('dark');
        try {
            localStorage.setItem(THEME_STORAGE_KEY, dark ? 'dark' : 'light');
        } catch {
            // Private windows can refuse storage; the choice then lasts for this page only.
        }
    };

    return (
        <button type="button" onClick={toggle} className={className}>
            <Moon className="size-5 dark:hidden" aria-hidden="true" />
            <Sun className="hidden size-5 dark:block" aria-hidden="true" />
            <span className="sr-only">Switch between light and dark colours</span>
        </button>
    );
};

export default ThemeToggle;
