import "server-only";
import ExcelJS from "exceljs";
import { toCsv } from "@/lib/import/csv";
import type { RefLists } from "@/lib/services/intake";

/** Column headers of the downloadable template. They auto-map on upload. */
export const TEMPLATE_COLUMNS = [
  "Full name",
  "Phone",
  "Alternate phone",
  "Email",
  "City",
  "State",
  "Centre",
  "Class",
  "Program",
  "School",
  "Board",
  "Medium",
  "Marks %",
  "Parent name",
  "Parent phone",
  "Source",
  "Priority",
  "Assigned to",
  "Remarks",
];

function example(refs: RefLists): string[] {
  return [
    "Asha Rao",
    "98765 43210",
    "",
    "asha@example.com",
    "Kolkata",
    "West Bengal",
    refs.centres[0]?.name ?? "",
    refs.classes.find((c) => /10/.test(c.name))?.name ?? refs.classes[0]?.name ?? "",
    refs.programs.find((p) => /neet/i.test(p.name))?.name ?? refs.programs[0]?.name ?? "",
    "St. Xavier's",
    "CBSE",
    "English",
    "86",
    "R. Rao",
    "91234 56789",
    refs.sources.find((s) => s.code === "fair")?.name ?? "",
    "warm",
    "",
    "Met at the education fair",
  ];
}

export function templateCsv(refs: RefLists): string {
  return toCsv([TEMPLATE_COLUMNS, example(refs)]);
}

/** XLSX template with a second sheet listing the valid Centre / Class / Program / Source values. */
export async function templateXlsx(refs: RefLists): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  wb.creator = "Admissions CRM";
  const ws = wb.addWorksheet("Leads");
  ws.addRow(TEMPLATE_COLUMNS);
  ws.addRow(example(refs));
  ws.getRow(1).font = { bold: true };
  ws.views = [{ state: "frozen", ySplit: 1 }];
  ws.columns.forEach((c) => (c.width = 18));
  // Phone columns as text so Excel doesn't turn numbers into 9.88E+09.
  for (const col of [2, 3, 15]) ws.getColumn(col).numFmt = "@";

  const lists = wb.addWorksheet("Valid values");
  const cols: [string, string[]][] = [
    ["Centre", refs.centres.map((c) => c.name)],
    ["Class", refs.classes.map((c) => c.name)],
    ["Program", refs.programs.map((c) => c.name)],
    ["Source", refs.sources.map((c) => c.name)],
    ["Priority", ["hot", "warm", "cold"]],
  ];
  cols.forEach(([title, values], i) => {
    const col = lists.getColumn(i + 1);
    col.width = 28;
    lists.getCell(1, i + 1).value = title;
    lists.getCell(1, i + 1).font = { bold: true };
    values.forEach((v, r) => (lists.getCell(r + 2, i + 1).value = v));
  });
  return Buffer.from(await wb.xlsx.writeBuffer());
}
