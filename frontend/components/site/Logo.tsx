/** Three copies of one sheet: white original, pink and canary carbons. */
const Logo = ({ className }: { className?: string }) => (
    <svg viewBox="0 0 32 32" className={className} aria-hidden="true" focusable="false">
        <rect width="32" height="32" rx="6" fill="var(--logo-tile, #001489)" />
        <path d="M14 4.5h12v16H14z" fill="#FFE663" />
        <path d="M9.6 7.2h12.9v17H9.6z" fill="var(--logo-tile, #001489)" />
        <path d="M10.6 8.2h11.9v16H10.6z" fill="#FFC4D6" />
        <path d="M6.2 10.9h13v17h-13z" fill="var(--logo-tile, #001489)" />
        <path d="M7.2 11.9h7.4l4.6 4.6v11h-12z" fill="#FFFFFF" />
        <path d="M14.6 11.9v4.6h4.6z" fill="#8E9AD0" />
    </svg>
);

export default Logo;
