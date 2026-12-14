declare module "lz4js" {
  /** Compresses bytes to one LZ4 frame. */
  export function compress(src: Uint8Array, maxSize?: number): Uint8Array | number[];
  /** Decodes one LZ4 block from src into dst at dIndex. Returns the next index in dst. */
  export function decompressBlock(src: Uint8Array, dst: Uint8Array, sIndex: number, sLength: number, dIndex: number): number;
}
