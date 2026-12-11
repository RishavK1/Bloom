import { selectSourceFiles } from "@/lib/source-files";

// ZIP STORE (no compression/encryption/ZIP64). Bounded UTF-8 source snapshots
// are small enough to build in memory. Never writes to the server filesystem.
function crc32(bytes: Buffer): number {
  let crc = 0xffffffff;
  for (const byte of bytes) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ ((crc & 1) ? 0xedb88320 : 0);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

export function createSourceZip(value: unknown, snapshotComplete: boolean): Buffer {
  const selected = selectSourceFiles(value);
  const entries = [
    ...Object.entries(selected.files).map(([path, content]) => [`source/${path}`, content]),
    ["BLOOM-EXPORT.md", [
      "# Bloom source export", "",
      snapshotComplete ? "Source snapshot captured from this version." : "Partial or legacy snapshot: some template files may be missing.",
      `${selected.omittedFiles} stored file(s) excluded by export limits or security rules.`,
      "Dependencies, build output, secrets, lockfiles and binary assets are not included.",
      "Review the source, dependencies and package scripts before running anything.",
      "Use your own trusted Next.js environment. This archive is not a deployment.",
      "Secrets embedded in ordinary source files cannot be detected reliably. Review before sharing.",
      "",
    ].join("\n")],
  ];
  const local: Buffer[] = [];
  const central: Buffer[] = [];
  let offset = 0;
  for (const [path, content] of entries) {
    const name = Buffer.from(path, "utf8");
    const data = Buffer.from(content, "utf8");
    const crc = crc32(data);
    const header = Buffer.alloc(30);
    header.writeUInt32LE(0x04034b50, 0);
    header.writeUInt16LE(20, 4);
    header.writeUInt16LE(0x0800, 6); // UTF-8
    header.writeUInt16LE(0x0021, 12); // 1980-01-01
    header.writeUInt32LE(crc, 14);
    header.writeUInt32LE(data.length, 18);
    header.writeUInt32LE(data.length, 22);
    header.writeUInt16LE(name.length, 26);
    const directory = Buffer.alloc(46);
    directory.writeUInt32LE(0x02014b50, 0);
    directory.writeUInt16LE(20, 4);
    directory.writeUInt16LE(20, 6);
    directory.writeUInt16LE(0x0800, 8);
    directory.writeUInt16LE(0x0021, 14);
    directory.writeUInt32LE(crc, 16);
    directory.writeUInt32LE(data.length, 20);
    directory.writeUInt32LE(data.length, 24);
    directory.writeUInt16LE(name.length, 28);
    directory.writeUInt32LE(offset, 42);
    local.push(header, name, data);
    central.push(directory, name);
    offset += header.length + name.length + data.length;
  }
  const centralSize = central.reduce((sum, part) => sum + part.length, 0);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(centralSize, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...local, ...central, end]);
}
