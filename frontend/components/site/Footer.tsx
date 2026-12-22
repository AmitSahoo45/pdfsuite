import Link from 'next/link';

import { TOOL_GROUPS, TOOLS, toolPath } from '@/constants/tools';

import Logo from './Logo';

const Footer = () => (
    <footer className="outside-workspace bg-[#001489] text-white dark:bg-[#040829]">
        <div className="mx-auto max-w-[92rem] px-4 pb-10 pt-14 sm:px-6 lg:px-10">
            <nav aria-label="All tools" className="grid grid-cols-2 gap-x-6 gap-y-9 sm:grid-cols-3 lg:grid-cols-7">
                {TOOL_GROUPS.map((group) => (
                    <div key={group.id}>
                        <h2 className="font-semibold">{group.name}</h2>
                        <ul className="mt-2.5 space-y-1.5">
                            {group.tools.map((id) => (
                                <li key={id}>
                                    <Link href={toolPath(id)} className="text-[#c9d2ff] underline-offset-4 hover:text-white hover:underline">
                                        {TOOLS[id].name}
                                    </Link>
                                </li>
                            ))}
                        </ul>
                    </div>
                ))}
            </nav>

            <div className="mt-14 flex flex-wrap items-center justify-between gap-x-8 gap-y-4 border-t border-white/25 pt-6">
                <p className="flex items-center gap-3 [--logo-tile:#1f36b4]">
                    <Logo className="size-7" />
                    <span>PDFSuite works on your files right here in the browser.</span>
                </p>
                <ul className="flex flex-wrap gap-x-6 gap-y-2">
                    <li><Link href="/workflows" className="underline-offset-4 hover:underline">Workflows</Link></li>
                    <li><Link href="/privacy" className="underline-offset-4 hover:underline">What runs where</Link></li>
                    <li><Link href="/licenses" className="underline-offset-4 hover:underline">Open source licences</Link></li>
                </ul>
            </div>
        </div>
    </footer>
);

export default Footer;
