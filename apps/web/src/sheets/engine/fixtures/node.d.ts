// The Node calls the tests use: reading fixture files, and Node's own SHA-512 to check ours against
// (the app itself never runs in Node).
declare module "node:fs" {
  export function readFileSync(path: string): Uint8Array;
  export function writeFileSync(path: string, data: Uint8Array): void;
}
declare module "node:url" {
  export function fileURLToPath(url: URL): string;
}
declare module "node:crypto" {
  export function createHash(algorithm: string): { update(data: Uint8Array): { digest(encoding: "hex"): string } };
}
