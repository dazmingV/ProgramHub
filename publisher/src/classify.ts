import type { FileNameParseResult } from "@program-hub/core";

import type { ScannedFile } from "./scanner.js";

export interface ClassifiedFile {
  scan: ScannedFile;
  parse: FileNameParseResult;
}

export const classifyFiles = (
  files: readonly ScannedFile[],
  parseFileName: (fileName: string, historicalBaseline: boolean) => FileNameParseResult,
  historicalBaseline: boolean,
): ClassifiedFile[] =>
  files.map((scan) => ({
    scan,
    parse: parseFileName(scan.path.split("/").pop() ?? scan.path, historicalBaseline),
  }));
