import { BadRequestException } from '@nestjs/common';
import { Workbook, CellValue } from 'exceljs';
import {
  ACCOUNTING_SHEET_COLUMNS,
  AccountingSheetColumn,
  AccountingSheetRow,
  normalizeHeader,
} from './accounting-client-row.mapper';

export interface SheetRow {
  rowNumber: number;
  values: AccountingSheetRow;
}

const REQUIRED_COLUMNS: AccountingSheetColumn[] = ['phone', 'name'];

/** Extrae el valor "plano" de una celda (fórmulas, texto enriquecido, hipervínculos). */
const toPlainValue = (value: CellValue): unknown => {
  if (value === null || value === undefined) return null;
  if (value instanceof Date || typeof value !== 'object') return value;
  if ('result' in value) return value.result;
  if ('richText' in value)
    return value.richText.map((part) => part.text).join('');
  if ('text' in value) return value.text;
  return null;
};

/**
 * Lee la primera hoja del Excel (.xlsx) y devuelve las filas con datos, mapeadas por encabezado.
 */
export const readAccountingClientSheet = async (
  buffer: Buffer,
): Promise<SheetRow[]> => {
  const workbook = new Workbook();
  try {
    await workbook.xlsx.load(buffer as unknown as ArrayBuffer);
  } catch {
    throw new BadRequestException('El archivo no es un Excel (.xlsx) válido');
  }

  const sheet = workbook.worksheets[0];
  if (!sheet) throw new BadRequestException('El Excel no tiene hojas');

  const columnIndex = new Map<AccountingSheetColumn, number>();
  sheet.getRow(1).eachCell((cell, colNumber) => {
    const header = normalizeHeader(toPlainValue(cell.value));
    const column = (
      Object.keys(ACCOUNTING_SHEET_COLUMNS) as AccountingSheetColumn[]
    ).find((key) => ACCOUNTING_SHEET_COLUMNS[key] === header);
    if (column) columnIndex.set(column, colNumber);
  });

  const missing = REQUIRED_COLUMNS.filter((column) => !columnIndex.has(column));
  if (missing.length > 0) {
    const names = missing
      .map((column) => ACCOUNTING_SHEET_COLUMNS[column])
      .join(', ');
    throw new BadRequestException(
      `Faltan columnas obligatorias en el Excel: ${names}`,
    );
  }

  const rows: SheetRow[] = [];
  sheet.eachRow({ includeEmpty: false }, (row, rowNumber) => {
    if (rowNumber === 1) return;
    const values: AccountingSheetRow = {};
    columnIndex.forEach((colNumber, column) => {
      values[column] = toPlainValue(row.getCell(colNumber).value);
    });
    const hasData = Object.values(values).some(
      (value) =>
        value instanceof Date ||
        (value !== null &&
          value !== undefined &&
          normalizeHeader(value) !== ''),
    );
    if (hasData) rows.push({ rowNumber, values });
  });

  return rows;
};
