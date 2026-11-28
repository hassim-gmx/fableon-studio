import { crc32, deflateRawSync } from "node:zlib";

/**
 * Streaming ZIP writer with no dependencies (Node 22 has crc32 and raw deflate). Entries are
 * written one at a time to `sink`, so an export of hundreds of images never sits in memory as a
 * whole. Images are stored (already compressed); text is deflated. Limits: 65,535 entries and
 * 4 GB (no ZIP64), far above a film's export.
 */
export class ZipWriter {
  private offset = 0;
  private readonly central: Buffer[] = [];
  private count = 0;

  constructor(private readonly sink: (chunk: Buffer) => Promise<void>) {}

  async add(
    path: string,
    data: Buffer,
    opts: { compress?: boolean; date?: Date } = {},
  ): Promise<void> {
    if (this.count >= 0xffff) throw new Error("Too many files for one ZIP");
    const name = Buffer.from(path.replace(/^\/+/, ""), "utf8");
    const compress = opts.compress ?? !/\.(png|jpe?g|webp|gif|zip|pdf)$/i.test(path);
    const body = compress ? deflateRawSync(data) : data;
    const method = compress ? 8 : 0;
    const crc = crc32(data);
    const { time, date } = dosTime(opts.date ?? new Date());
    if (this.offset + body.length > 0xfffffff0) throw new Error("The ZIP would pass 4 GB");

    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4); // version needed
    local.writeUInt16LE(0x0800, 6); // UTF-8 names
    local.writeUInt16LE(method, 8);
    local.writeUInt16LE(time, 10);
    local.writeUInt16LE(date, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(body.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(name.length, 26);
    local.writeUInt16LE(0, 28);

    const cen = Buffer.alloc(46);
    cen.writeUInt32LE(0x02014b50, 0);
    cen.writeUInt16LE(20, 4); // made by
    cen.writeUInt16LE(20, 6);
    cen.writeUInt16LE(0x0800, 8);
    cen.writeUInt16LE(method, 10);
    cen.writeUInt16LE(time, 12);
    cen.writeUInt16LE(date, 14);
    cen.writeUInt32LE(crc, 16);
    cen.writeUInt32LE(body.length, 20);
    cen.writeUInt32LE(data.length, 24);
    cen.writeUInt16LE(name.length, 28);
    cen.writeUInt32LE(this.offset, 42);
    this.central.push(Buffer.concat([cen, name]));

    await this.sink(Buffer.concat([local, name]));
    await this.sink(body);
    this.offset += local.length + name.length + body.length;
    this.count++;
  }

  /** Write the central directory; returns the ZIP's total size in bytes. */
  async finish(): Promise<number> {
    const dir = Buffer.concat(this.central);
    const end = Buffer.alloc(22);
    end.writeUInt32LE(0x06054b50, 0);
    end.writeUInt16LE(this.count, 8);
    end.writeUInt16LE(this.count, 10);
    end.writeUInt32LE(dir.length, 12);
    end.writeUInt32LE(this.offset, 16);
    await this.sink(dir);
    await this.sink(end);
    return this.offset + dir.length + end.length;
  }
}

function dosTime(d: Date): { time: number; date: number } {
  return {
    time: (d.getUTCHours() << 11) | (d.getUTCMinutes() << 5) | Math.floor(d.getUTCSeconds() / 2),
    date: ((d.getUTCFullYear() - 1980) << 9) | ((d.getUTCMonth() + 1) << 5) | d.getUTCDate(),
  };
}
