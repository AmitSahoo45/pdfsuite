import Link from 'next/link';

import ToolGlyph from '@/components/glyphs/ToolGlyph';
import { TOOL_GROUPS, TOOLS, toolPath } from '@/constants/tools';
import { tintWhite } from '@/lib/whiteStock';

/** Every tool, grouped the way the home page groups them. */
const ToolsMenu = ({ onNavigate }: { onNavigate: () => void }) => (
    <div className="grid gap-x-8 gap-y-7 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4">
        {TOOL_GROUPS.map((group) => (
            <section key={group.id} data-stock={group.stock} aria-labelledby={`menu-${group.id}`} className={tintWhite(group.stock)}>
                <h2 id={`menu-${group.id}`} className="type-title inline-block rounded-sm bg-band px-2 py-1 text-[0.95rem] text-band-title">
                    {group.name}
                </h2>
                <ul className="mt-1.5">
                    {group.tools.map((id) => (
                        <li key={id}>
                            <Link
                                href={toolPath(id)}
                                onClick={onNavigate}
                                className="glyph-host flex items-center gap-2.5 rounded-md px-1 py-1.5 text-ink hover:bg-band"
                            >
                                <ToolGlyph id={id} className="h-7 w-9 shrink-0" />
                                {TOOLS[id].name}
                            </Link>
                        </li>
                    ))}
                </ul>
            </section>
        ))}
    </div>
);

export default ToolsMenu;
