// Tạo docs/QUY_CHE_TINH_THUONG.pdf từ docs/QUY_CHE_TINH_THUONG.md.
//
// Cách dùng (từ thư mục gốc dự án):
//   npm i --no-save marked        # chỉ cần lần đầu, không sửa package.json
//   node scripts/build_quy_che_pdf.mjs
//
// Cần Chrome hoặc Edge cài sẵn (dùng chế độ in PDF không giao diện).
// Sửa quy chế: sửa file .md rồi chạy lại script này, KHÔNG sửa tay file PDF.

import { readFileSync, writeFileSync, existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { spawnSync } from 'node:child_process';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const mdPath = join(root, 'docs', 'QUY_CHE_TINH_THUONG.md');
const pdfPath = join(root, 'docs', 'QUY_CHE_TINH_THUONG.pdf');

let marked;
try {
    ({ marked } = await import('marked'));
} catch {
    console.error('Thiếu thư viện marked. Chạy: npm i --no-save marked');
    process.exit(1);
}

const browsers = [
    'C:/Program Files/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
    'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
    '/usr/bin/google-chrome',
    '/usr/bin/chromium',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
];
const browser = browsers.find(existsSync);
if (!browser) {
    console.error('Không tìm thấy Chrome hoặc Edge để tạo PDF.');
    process.exit(1);
}

const body = marked.parse(readFileSync(mdPath, 'utf8'), { gfm: true });

const css = `
@page { size: A4; margin: 16mm 14mm; }
* { box-sizing: border-box; }
body { font-family: "Segoe UI", Arial, "Helvetica Neue", sans-serif; font-size: 10.5pt; line-height: 1.5; color: #1f2937; }
h1 { font-size: 20pt; margin: 0 0 4px; color: #4a1d96; border-bottom: 3px solid #6d28d9; padding-bottom: 6px; }
h2 { font-size: 14pt; margin: 22px 0 8px; color: #4a1d96; border-bottom: 1px solid #ddd6fe; padding-bottom: 3px; page-break-after: avoid; }
h3 { font-size: 11.5pt; margin: 16px 0 6px; color: #1f2937; page-break-after: avoid; }
p { margin: 6px 0; }
ul, ol { margin: 6px 0; padding-left: 22px; }
li { margin: 2px 0; }
table { border-collapse: collapse; width: 100%; margin: 8px 0 12px; font-size: 9.5pt; page-break-inside: auto; }
tr { page-break-inside: avoid; }
th { background: #ede9fe; text-align: left; font-weight: 600; }
th, td { border: 1px solid #c4b5fd; padding: 4px 7px; vertical-align: top; }
blockquote { margin: 10px 0; padding: 8px 12px; background: #fef3c7; border-left: 4px solid #f59e0b; }
blockquote p { margin: 4px 0; }
code { font-family: Consolas, "Courier New", monospace; font-size: 9pt; background: #f3f4f6; padding: 0 3px; border-radius: 3px; }
pre { background: #f5f3ff; border: 1px solid #ddd6fe; border-radius: 4px; padding: 8px 10px; white-space: pre-wrap; page-break-inside: avoid; }
pre code { background: none; padding: 0; font-size: 9.5pt; }
hr { border: 0; border-top: 1px solid #e5e7eb; margin: 14px 0; }
`;

const html = `<!doctype html><html lang="vi"><head><meta charset="utf-8"><title>Quy chế tính thưởng</title><style>${css}</style></head><body>${body}</body></html>`;

// Muốn xem thử bản HTML trước khi in: đặt QUY_CHE_HTML_OUT=<đường dẫn .html>
if (process.env.QUY_CHE_HTML_OUT) writeFileSync(process.env.QUY_CHE_HTML_OUT, html, 'utf8');

const tmp = mkdtempSync(join(tmpdir(), 'quy-che-'));
const htmlPath = join(tmp, 'quy-che.html');
writeFileSync(htmlPath, html, 'utf8');

const res = spawnSync(browser, [
    '--headless=new',
    '--disable-gpu',
    '--no-pdf-header-footer',
    `--print-to-pdf=${pdfPath}`,
    pathToFileURL(htmlPath).href,
], { stdio: 'inherit' });

rmSync(tmp, { recursive: true, force: true });

if (res.status !== 0 || !existsSync(pdfPath)) {
    console.error('Tạo PDF thất bại.');
    process.exit(1);
}
console.log('Đã tạo', pdfPath);
