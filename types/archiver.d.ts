declare module "archiver" {
  import { Readable } from "node:stream";
  interface Archive extends Readable {
    append(source: Readable, options: { name: string }): this;
    finalize(): Promise<void>;
  }
  export default function archiver(format: "zip", options?: { zlib?: { level: number } }): Archive;
}
