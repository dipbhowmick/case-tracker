/**
 * Report writers: turn (title, columns, rows) into a downloadable file.
 *
 *   - PDF:   jsPDF + jspdf-autotable (landscape A4, repeating header).
 *   - Excel: SheetJS .xlsx (title row + header + data, auto column widths).
 *   - Word:  HTML table saved as .doc (opens natively in Microsoft Word).
 *
 * Cells go through `formatCell`: dates become DD-MM-YYYY and null / empty /
 * unparseable values render as "-". Excel keeps genuine numbers as numbers.
 * All client-side — nothing is uploaded anywhere.
 */
import { jsPDF } from "jspdf";
import autoTable from "jspdf-autotable";
import * as XLSX from "xlsx";
import { formatCell, type ColumnDef, type ExportFormat, type ExportRow, type ExportRowValue } from "./exportEngine";
import { fileNameFor } from "./exportEngine";

function cell(row: ExportRow, col: ColumnDef): string {
  return formatCell(col, row[col.id] ?? null);
}

/** Excel cell: real numbers stay numeric, everything else is formatted text. */
function excelCell(row: ExportRow, col: ColumnDef): string | number {
  const v: ExportRowValue = row[col.id] ?? null;
  if (typeof v === "number" && Number.isFinite(v)) return v;
  return cell(row, col);
}

function downloadBlob(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  // Revoke on the next ticks so the download has started in every browser.
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/* ---------------------------------- PDF ---------------------------------- */

function exportPdf(title: string, columns: ColumnDef[], rows: ExportRow[]): void {
  const doc = new jsPDF({ orientation: "landscape", unit: "pt", format: "a4" });
  doc.setFontSize(14);
  doc.text(title, 40, 36);
  doc.setFontSize(9);
  doc.setTextColor(120);
  doc.text(`Generated ${new Date().toLocaleString()}`, 40, 50);

  autoTable(doc, {
    head: [columns.map((c) => c.label)],
    body: rows.map((row) => columns.map((c) => cell(row, c))),
    startY: 62,
    styles: { fontSize: 7.5, cellPadding: 3, overflow: "linebreak" },
    headStyles: { fillColor: [79, 70, 229], fontSize: 8 },
    margin: { left: 40, right: 40 },
  });

  doc.save(fileNameFor(title, "pdf"));
}

/* --------------------------------- Excel --------------------------------- */

function exportExcel(title: string, columns: ColumnDef[], rows: ExportRow[]): void {
  const aoa: (string | number)[][] = [
    [title],
    [`Generated ${new Date().toLocaleString()}`],
    [],
    columns.map((c) => c.label),
    ...rows.map((row) => columns.map((c) => excelCell(row, c))),
  ];
  const ws = XLSX.utils.aoa_to_sheet(aoa);
  ws["!cols"] = columns.map((c) => ({
    wch: Math.min(
      50,
      Math.max(
        c.label.length + 2,
        ...rows.slice(0, 200).map((r) => String(excelCell(r, c)).length + 2),
      ),
    ),
  }));
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, "Report");
  const out = XLSX.write(wb, { bookType: "xlsx", type: "array" });
  downloadBlob(
    new Blob([out], {
      type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    }),
    fileNameFor(title, "excel"),
  );
}

/* ---------------------------------- Word --------------------------------- */

function exportWord(title: string, columns: ColumnDef[], rows: ExportRow[]): void {
  const html = `<html xmlns:o="urn:schemas-microsoft-com:office:office"
 xmlns:w="urn:schemas-microsoft-com:office:word">
<head><meta charset="utf-8">
<style>
  body { font-family: Calibri, sans-serif; }
  h1 { font-size: 16pt; color: #4f46e5; }
  p.meta { font-size: 9pt; color: #666; }
  table { border-collapse: collapse; width: 100%; }
  th { background: #4f46e5; color: #fff; font-size: 9pt; }
  td, th { border: 1px solid #999; padding: 3pt 5pt; font-size: 9pt; }
</style></head>
<body>
<h1>${escapeHtml(title)}</h1>
<p class="meta">Generated ${escapeHtml(new Date().toLocaleString())}</p>
<table>
<thead><tr>${columns.map((c) => `<th>${escapeHtml(c.label)}</th>`).join("")}</tr></thead>
<tbody>
${rows
  .map(
    (row) =>
      `<tr>${columns.map((c) => `<td>${escapeHtml(cell(row, c))}</td>`).join("")}</tr>`,
  )
  .join("\n")}
</tbody></table>
</body></html>`;
  downloadBlob(new Blob(["﻿", html], { type: "application/msword" }), fileNameFor(title, "word"));
}

/* --------------------------------- public -------------------------------- */

export function exportReport(
  title: string,
  columns: ColumnDef[],
  rows: ExportRow[],
  format: ExportFormat,
): void {
  if (format === "pdf") exportPdf(title, columns, rows);
  else if (format === "excel") exportExcel(title, columns, rows);
  else exportWord(title, columns, rows);
}