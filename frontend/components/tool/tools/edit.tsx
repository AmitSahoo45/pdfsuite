'use client';

import { TOOLS } from '@/constants/tools';
import type { PanelProps, ToolUi } from '@/types/workspace';

import ToolWorkspace from '../ToolWorkspace';
import { SelectedPanel, editorStage } from './editor';
import { EMPTY_EDITOR, toEditOptions, type EditorState } from './editorState';

const Panel = (props: PanelProps<EditorState>) => (props.options.selectedId ? <SelectedPanel {...props} /> : (
    <div className="space-y-3">
        <h2 className="type-title text-xl">Edit the page</h2>
        <p><strong>Change text</strong> takes a line out of the PDF and puts your text in its place, in a similar font.</p>
        <p>Everything you add can be moved, resized and turned. Select it to see its settings here.</p>
        <p className="text-ink-soft">White-out only covers. To destroy private text, use Redact PDF.</p>
    </div>
));

const ui: ToolUi<EditorState> = {
    defaults: EMPTY_EDITOR,
    action: 'Save PDF',
    wide: true,
    problem: (_files, { overlays, removed }) => (overlays.length + removed.length === 0 ? 'Nothing was changed yet.' : null),
    prepare: toEditOptions,
    Stage: editorStage('edit'), Panel,
};

const Edit = () => <ToolWorkspace tool={TOOLS.edit} ui={ui} />;

export default Edit;
