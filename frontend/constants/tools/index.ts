import type { ToolDefinition, ToolGroup, ToolGroupId, ToolId } from '@/types/tool';

import { mergeTool } from './merge';
import { splitTool } from './split';
import { organizeTool } from './organize';
import { rotateTool } from './rotate';
import { cropTool } from './crop';
import { pageNumbersTool } from './page-numbers';
import { compressTool } from './compress';
import { repairTool } from './repair';
import { ocrTool } from './ocr';
import { protectTool } from './protect';
import { unlockTool } from './unlock';
import { redactTool } from './redact';
import { pdfToJpgTool } from './pdf-to-jpg';
import { pdfToWordTool } from './pdf-to-word';
import { pdfToPowerpointTool } from './pdf-to-powerpoint';
import { pdfToExcelTool } from './pdf-to-excel';
import { pdfToMarkdownTool } from './pdf-to-markdown';
import { pdfToPdfaTool } from './pdf-to-pdfa';
import { jpgToPdfTool } from './jpg-to-pdf';
import { wordToPdfTool } from './word-to-pdf';
import { powerpointToPdfTool } from './powerpoint-to-pdf';
import { excelToPdfTool } from './excel-to-pdf';
import { htmlToPdfTool } from './html-to-pdf';
import { scanToPdfTool } from './scan-to-pdf';
import { editTool } from './edit';
import { signTool } from './sign';
import { formsTool } from './forms';
import { watermarkTool } from './watermark';
import { compareTool } from './compare';
import { summarizeTool } from './summarize';
import { translateTool } from './translate';

/** One file per tool keeps copy, limits and search words next to each other. */
export const TOOLS: Record<ToolId, ToolDefinition> = {
    merge: mergeTool,
    split: splitTool,
    organize: organizeTool,
    rotate: rotateTool,
    crop: cropTool,
    'page-numbers': pageNumbersTool,
    compress: compressTool,
    repair: repairTool,
    ocr: ocrTool,
    protect: protectTool,
    unlock: unlockTool,
    redact: redactTool,
    'pdf-to-jpg': pdfToJpgTool,
    'pdf-to-word': pdfToWordTool,
    'pdf-to-powerpoint': pdfToPowerpointTool,
    'pdf-to-excel': pdfToExcelTool,
    'pdf-to-markdown': pdfToMarkdownTool,
    'pdf-to-pdfa': pdfToPdfaTool,
    'jpg-to-pdf': jpgToPdfTool,
    'word-to-pdf': wordToPdfTool,
    'powerpoint-to-pdf': powerpointToPdfTool,
    'excel-to-pdf': excelToPdfTool,
    'html-to-pdf': htmlToPdfTool,
    'scan-to-pdf': scanToPdfTool,
    edit: editTool,
    sign: signTool,
    forms: formsTool,
    watermark: watermarkTool,
    compare: compareTool,
    summarize: summarizeTool,
    translate: translateTool,
};

/** Order here is the order on the home page and in the menu. */
export const TOOL_GROUPS: ToolGroup[] = [
    { id: 'arrange', name: 'Arrange pages', stock: 'sky', tools: ['merge', 'split', 'organize', 'rotate', 'crop', 'page-numbers'] },
    { id: 'fix', name: 'Shrink and fix', stock: 'mint', tools: ['compress', 'repair', 'ocr'] },
    { id: 'protect', name: 'Lock and redact', stock: 'gold', tools: ['protect', 'unlock', 'redact'] },
    { id: 'turn', name: 'Turn a PDF into', stock: 'pink', tools: ['pdf-to-word', 'pdf-to-excel', 'pdf-to-powerpoint', 'pdf-to-jpg', 'pdf-to-markdown', 'pdf-to-pdfa'] },
    { id: 'make', name: 'Make a PDF', stock: 'canary', tools: ['jpg-to-pdf', 'word-to-pdf', 'excel-to-pdf', 'powerpoint-to-pdf', 'html-to-pdf', 'scan-to-pdf'] },
    { id: 'edit', name: 'Edit and sign', stock: 'lilac', tools: ['edit', 'sign', 'forms', 'watermark'] },
    { id: 'read', name: 'Read and compare', stock: 'white', tools: ['compare', 'summarize', 'translate'] },
];

export const TOOL_LIST: ToolDefinition[] = TOOL_GROUPS.flatMap((group) => group.tools.map((id) => TOOLS[id]));

const GROUP_BY_TOOL = new Map<ToolId, ToolGroup>(
    TOOL_GROUPS.flatMap((group) => group.tools.map((id) => [id, group] as const)),
);

export const getToolGroup = (id: ToolId): ToolGroup => GROUP_BY_TOOL.get(id)!;

export const getToolGroupById = (id: ToolGroupId): ToolGroup => TOOL_GROUPS.find((group) => group.id === id)!;

export const toolPath = (id: ToolId): string => `/${TOOLS[id].slug}`;
