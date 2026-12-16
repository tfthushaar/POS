/** Builds a CSV file and downloads it. Values are quoted so commas and quotes in names are safe. */
export function downloadCsv(filename: string, rows: (string | number)[][]) {
  const text = rows
    .map((r) =>
      r
        .map((v) => {
          const s = String(v);
          // A leading = + - @ makes spreadsheets run the cell as a formula; prefix it so it stays text.
          const safe = /^[=+\-@]/.test(s) && !/^-?\d+(\.\d+)?$/.test(s) ? `'${s}` : s;
          return /[",\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
        })
        .join(","),
    )
    .join("\r\n");
  download(filename, new Blob(["﻿" + text], { type: "text/csv;charset=utf-8" }));
}

/** Saves a file on this device. Its address is kept for a moment, as some browsers have only begun to read it. */
export function download(filename: string, file: Blob) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(file);
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
}
