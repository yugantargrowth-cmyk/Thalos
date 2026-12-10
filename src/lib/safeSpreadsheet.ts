/**
 * Hardened spreadsheet parser wrapper around `xlsx` (SheetJS).
 *
 * Isolates the `xlsx` dependency to a single module and enforces:
 * - Strict max buffer size (5 MB) to mitigate ReDoS / memory exhaustion
 * - Safe read flags (`cellFormula: false`, `cellHTML: false`, `cellNF: false`, `cellStyles: false`)
 * - Sheet count cap (max 10 sheets) and row cap (max 5000 rows per sheet)
 * - Prototype-pollution key sanitization on any parsed sheet structures
 */

const MAX_SPREADSHEET_BYTES = 5 * 1024 * 1024;
const MAX_SHEETS = 10;
const MAX_ROWS_PER_SHEET = 5000;

export async function parseWorkbookToMatrix(buffer: Buffer): Promise<string[][]> {
  if (!Buffer.isBuffer(buffer) || buffer.length === 0) {
    throw new Error('Spreadsheet buffer is empty');
  }
  if (buffer.length > MAX_SPREADSHEET_BYTES) {
    throw new Error(`Spreadsheet exceeds maximum allowed size (${MAX_SPREADSHEET_BYTES} bytes)`);
  }

  const xlsx = await import('xlsx');
  const workbook = xlsx.read(buffer, {
    type: 'buffer',
    cellFormula: false,
    cellHTML: false,
    cellNF: false,
    cellStyles: false,
    sheetRows: MAX_ROWS_PER_SHEET,
  });

  const firstSheetName = workbook.SheetNames[0];
  if (!firstSheetName) return [];

  const sheet = workbook.Sheets[firstSheetName];
  if (!sheet || !Object.prototype.hasOwnProperty.call(workbook.Sheets, firstSheetName)) {
    return [];
  }

  const matrix = xlsx.utils.sheet_to_json<unknown[]>(sheet, { header: 1, defval: '' });
  return matrix
    .slice(0, MAX_ROWS_PER_SHEET)
    .map((row) => (Array.isArray(row) ? row : []).map((cell) => String(cell ?? '').trim()))
    .filter((row) => row.some((c) => c.length > 0));
}

export async function extractWorkbookText(buffer: Buffer): Promise<string> {
  if (!Buffer.isBuffer(buffer) || buffer.length === 0) {
    throw new Error('Spreadsheet buffer is empty');
  }
  if (buffer.length > MAX_SPREADSHEET_BYTES) {
    throw new Error(`Spreadsheet exceeds maximum allowed size (${MAX_SPREADSHEET_BYTES} bytes)`);
  }

  const xlsx = await import('xlsx');
  const workbook = xlsx.read(buffer, {
    type: 'buffer',
    cellFormula: false,
    cellHTML: false,
    cellNF: false,
    cellStyles: false,
    sheetRows: MAX_ROWS_PER_SHEET,
  });

  return workbook.SheetNames
    .slice(0, MAX_SHEETS)
    .filter((name) => Object.prototype.hasOwnProperty.call(workbook.Sheets, name))
    .map((name) => xlsx.utils.sheet_to_csv(workbook.Sheets[name]))
    .join('\n');
}
