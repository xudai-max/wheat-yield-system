/**
 * 导出公共工具（纯前端本地生成）：
 * - CSV 单元格转义与公式注入防护；
 * - 本地时间/文件名片段格式化；
 * - 浏览器 Blob 下载。
 */
function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

/** 本地时间 YYYY-MM-DD HH:mm:ss，用于 CSV 明细 */
export function formatLocalDateTime(value: string | Date): string {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return typeof value === 'string' ? value : '';
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())} ${pad2(date.getHours())}:${pad2(date.getMinutes())}:${pad2(date.getSeconds())}`;
}

/** 文件名时间戳 YYYYMMDD-HHmm */
export function exportStamp(date: Date): string {
  return `${date.getFullYear()}${pad2(date.getMonth() + 1)}${pad2(date.getDate())}-${pad2(date.getHours())}${pad2(date.getMinutes())}`;
}

/** 清掉文件名中不适合作为文件名的字符 */
export function safeFileSegment(raw: string): string {
  const cleaned = raw
    .trim()
    .replace(/[\\/:*?"<>|\s]+/g, '_')
    .replace(/^_+|_+$/g, '');
  return cleaned || 'plot';
}

/** CSV 单元格转义：字符串若以 = + - @ 等开头则加单引号，防止表格公式注入。 */
export function csvCell(value: string | number | null | undefined): string {
  if (value === null || value === undefined) return '';
  let text: string;
  if (typeof value === 'number') {
    text = Number.isFinite(value) ? String(value) : '';
  } else {
    text = value;
    // 防止表格软件把用户输入内容当公式执行
    if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  }
  if (/[",\r\n]/.test(text)) return `"${text.replace(/"/g, '""')}"`;
  return text;
}

/** 触发浏览器下载（纯前端本地生成，不经过服务端） */
export function downloadTextFile(filename: string, content: string, mimeType: string): void {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.style.display = 'none';
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
