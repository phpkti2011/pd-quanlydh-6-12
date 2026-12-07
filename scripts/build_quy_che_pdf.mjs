// Tạo các file PDF quy chế thưởng từ file Markdown tương ứng.
//
//   docs/QUY_CHE_TINH_THUONG.md                        -> .pdf  (bản tổng, cho Admin và AI)
//   docs/nhan-vien/QUY_CHE_THUONG_KINH_DOANH.md        -> .pdf  (phát cho nhân viên)
//   docs/nhan-vien/QUY_CHE_THUONG_SAN_XUAT.md          -> .pdf  (phát cho nhân viên)
//   docs/nhan-vien/QUY_CHE_THUONG_QUAN_LY_SAN_XUAT.md  -> .pdf  (phát cho nhân viên)
//
// Cách dùng (từ thư mục gốc dự án):
//   npm i --no-save marked        # chỉ cần lần đầu, không sửa package.json
//   node scripts/build_quy_che_pdf.mjs
//
// Cần Chrome hoặc Edge cài sẵn (dùng chế độ in PDF không giao diện).
// Sửa quy chế: sửa file .md rồi chạy lại script này, KHÔNG sửa tay file PDF.
// Muốn xem thử bản HTML trước khi in: đặt QUY_CHE_HTML_DIR=<thư mục>, script sẽ ghi
// thêm file .html vào đó.

import { readFileSync, writeFileSync, existsSync, mkdtempSync, mkdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve, dirname, basename } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { spawnSync } from 'node:child_process';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');

// style 'tech' = bản tổng kỹ thuật; 'staff' = bản nhân viên (chữ to hơn, khung "Đọc nhanh" nổi bật)
const DOCS = [
    { md: 'docs/QUY_CHE_TINH_THUONG.md', style: 'tech', title: 'Quy chế tính thưởng theo bộ phận' },
    { md: 'docs/nhan-vien/QUY_CHE_THUONG_KINH_DOANH.md', style: 'staff', title: 'Cách tính thưởng nhân viên kinh doanh' },
    { md: 'docs/nhan-vien/QUY_CHE_THUONG_SAN_XUAT.md', style: 'staff', title: 'Cách tính thưởng bộ phận sản xuất' },
    { md: 'docs/nhan-vien/QUY_CHE_THUONG_QUAN_LY_SAN_XUAT.md', style: 'staff', title: 'Cách tính thưởng quản lý sản xuất' },
];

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

const baseCss = `
@page { size: A4; margin: 16mm 14mm; }
* { box-sizing: border-box; }
body { font-family: "Segoe UI", Arial, "Helvetica Neue", sans-serif; color: #1f2937; }
h1 { color: #4a1d96; border-bottom: 3px solid #6d28d9; padding-bottom: 6px; margin: 0 0 4px; }
h2 { color: #4a1d96; border-bottom: 1px solid #ddd6fe; padding-bottom: 3px; page-break-after: avoid; }
h3 { color: #1f2937; page-break-after: avoid; }
p { margin: 6px 0; }
ul, ol { margin: 6px 0; padding-left: 22px; }
li { margin: 3px 0; }
table { border-collapse: collapse; width: 100%; margin: 8px 0 12px; page-break-inside: auto; }
tr { page-break-inside: avoid; }
th { background: #ede9fe; text-align: left; font-weight: 600; }
th, td { border: 1px solid #c4b5fd; padding: 5px 8px; vertical-align: top; }
blockquote { margin: 10px 0; padding: 8px 12px; background: #fef3c7; border-left: 4px solid #f59e0b; page-break-inside: avoid; }
blockquote p { margin: 4px 0; }
code { font-family: Consolas, "Courier New", monospace; background: #f3f4f6; padding: 0 3px; border-radius: 3px; }
pre { background: #f5f3ff; border: 1px solid #ddd6fe; border-radius: 4px; padding: 8px 10px; white-space: pre-wrap; page-break-inside: avoid; }
pre code { background: none; padding: 0; }
hr { border: 0; border-top: 1px solid #e5e7eb; margin: 14px 0; }
`;

const styles = {
    tech: `
body { font-size: 10.5pt; line-height: 1.5; }
h1 { font-size: 20pt; }
h2 { font-size: 14pt; margin: 22px 0 8px; }
h3 { font-size: 11.5pt; margin: 16px 0 6px; }
table { font-size: 9.5pt; }
code { font-size: 9pt; }
pre code { font-size: 9.5pt; }
`,
    staff: `
body { font-size: 11.5pt; line-height: 1.6; }
h1 { font-size: 22pt; }
h2 { font-size: 15pt; margin: 24px 0 8px; }
h3 { font-size: 12.5pt; margin: 16px 0 6px; }
table { font-size: 10.5pt; }
tr, blockquote { page-break-inside: avoid; }
/* Khung "Đọc nhanh trong 30 giây" ở đầu tài liệu */
body > blockquote:first-of-type { background: #ede9fe; border-left: 6px solid #6d28d9; padding: 12px 16px; font-size: 12pt; }
body > blockquote:first-of-type p:first-child { color: #4a1d96; }
`,
};

mkdirSync(process.env.QUY_CHE_HTML_DIR || tmpdir(), { recursive: true });
const tmp = mkdtempSync(join(tmpdir(), 'quy-che-'));
let failed = false;

for (const doc of DOCS) {
    const mdPath = join(root, doc.md);
    const pdfPath = mdPath.replace(/\.md$/, '.pdf');
    if (!existsSync(mdPath)) {
        console.error('Không thấy file', doc.md);
        failed = true;
        continue;
    }

    const body = marked.parse(readFileSync(mdPath, 'utf8'), { gfm: true });
    const html = `<!doctype html><html lang="vi"><head><meta charset="utf-8"><title>${doc.title}</title><style>${baseCss}${styles[doc.style]}</style></head><body>${body}</body></html>`;

    const htmlPath = join(tmp, basename(mdPath).replace(/\.md$/, '.html'));
    writeFileSync(htmlPath, html, 'utf8');
    if (process.env.QUY_CHE_HTML_DIR) {
        writeFileSync(join(process.env.QUY_CHE_HTML_DIR, basename(htmlPath)), html, 'utf8');
    }

    // Xoá PDF cũ trước để lần in lỗi không bị nhầm là đã tạo xong.
    // Hồ sơ trình duyệt riêng (user-data-dir) để không dính vào Chrome đang mở của bạn.
    try {
        rmSync(pdfPath, { force: true });
    } catch (e) {
        // Windows khoá file PDF đang mở trong trình duyệt/trình xem PDF
        console.error(`Không ghi đè được ${doc.md.replace(/\.md$/, '.pdf')} (${e.code}). Đóng file PDF đang mở rồi chạy lại.`);
        failed = true;
        continue;
    }
    const res = spawnSync(browser, [
        '--headless=new',
        '--disable-gpu',
        `--user-data-dir=${join(tmp, 'profile-' + basename(mdPath, '.md'))}`,
        '--no-pdf-header-footer',
        `--print-to-pdf=${pdfPath}`,
        pathToFileURL(htmlPath).href,
    ], { stdio: 'ignore' });

    if (res.status !== 0 || !existsSync(pdfPath)) {
        console.error('Tạo PDF thất bại:', doc.md);
        failed = true;
    } else {
        console.log('Đã tạo', doc.md.replace(/\.md$/, '.pdf'));
    }
}

rmSync(tmp, { recursive: true, force: true });
process.exit(failed ? 1 : 0);
