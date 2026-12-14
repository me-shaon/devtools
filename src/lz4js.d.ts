declare module "lz4js" {
  /** Compresses bytes to one LZ4 frame. */
  export function compress(src: Uint8Array, maxSize?: number): Uint8Array | number[];
  /** Decodes one LZ4 frame into dst and returns the decoded length. */
  export function decompressFrame(src: Uint8Array, dst: Uint8Array): number;
}
