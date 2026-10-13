import * as fs from 'node:fs';
import * as path from 'node:path';
import * as crypto from 'node:crypto';
import type { PowChallengeInput, WasmExports } from './types.js';

const EXPECTED_SIZE = 26612;
const EXPECTED_HASH = 'b3fca8cc072c1defbd60c02266a8e48bd307a1804aaff4314900aea720e72f7d';

let wasmInstance: WebAssembly.Instance | undefined;

function getWasmDir(): string {
  const execDir = path.dirname(process.execPath);
  if (fs.existsSync(path.join(execDir, 'deepseek.wasm'))) {
    return execDir;
  }

  const cwd = process.cwd();
  if (fs.existsSync(path.join(cwd, 'deepseek.wasm'))) {
    return cwd;
  }

  throw new Error(
    `WASM file not found. Searched:\n` +
    `  ${path.join(execDir, 'deepseek.wasm')}\n` +
    `  ${path.join(cwd, 'deepseek.wasm')}`
  );
}

function validateWasm(buffer: Buffer): void {
  if (buffer.length !== EXPECTED_SIZE) {
    throw new Error(
      `WASM size mismatch: expected ${EXPECTED_SIZE}, got ${buffer.length}`
    );
  }

  const hash = crypto.createHash('sha256').update(buffer).digest('hex');
  if (hash !== EXPECTED_HASH) {
    throw new Error(
      `WASM hash mismatch: expected ${EXPECTED_HASH}, got ${hash}`
    );
  }
}

async function initWasm(): Promise<WebAssembly.Instance> {
  if (wasmInstance) return wasmInstance;

  const wasmDir = getWasmDir();
  const wasmPath = path.join(wasmDir, 'deepseek.wasm');
  const wasmBuffer = fs.readFileSync(wasmPath);
  validateWasm(wasmBuffer);

  const { instance } = await WebAssembly.instantiate(wasmBuffer, { wbg: {} });
  wasmInstance = instance;
  return instance;
}

function encode(str: string, memory: WebAssembly.Memory, alloc: (size: number, align: number) => number): [number, number] {
  const buf = Buffer.from(str, 'utf8');
  const ptr = alloc(buf.length, 1);
  new Uint8Array(memory.buffer).set(buf, ptr);
  return [ptr, buf.length];
}

export async function solveDeepSeekHash(challenge: PowChallengeInput): Promise<number> {
  const instance = await initWasm();
  const { memory, __wbindgen_export_0: alloc, __wbindgen_add_to_stack_pointer: addStack, wasm_solve } = instance.exports as unknown as WasmExports;
  const prefix = `${challenge.salt}_${challenge.expire_at}_`;
  const [ptrC, lenC] = encode(challenge.challenge, memory, alloc);
  const [ptrP, lenP] = encode(prefix, memory, alloc);
  const retptr = addStack(-16);
  wasm_solve(retptr, ptrC, lenC, ptrP, lenP, challenge.difficulty);
  addStack(16);
  const view = new DataView(memory.buffer);
  const status = view.getInt32(retptr, true);
  if (status === 0) throw new Error('DeepSeekHashV1 solve failed');
  return Math.floor(view.getFloat64(retptr + 8, true));
}

export function solveSha256(challenge: PowChallengeInput): number {
  const { challenge: target, salt, difficulty } = challenge;
  let nonce = 0;
  while (true) {
    const hash = crypto.createHash('sha256').update(salt + target + nonce).digest('hex');
    let zeroBits = 0;
    for (const ch of hash) {
      const val = parseInt(ch, 16);
      if (val === 0) zeroBits += 4;
      else { zeroBits += Math.clz32(val) - 28; break; }
    }
    const targetDiff = difficulty > 1000 ? Math.floor(Math.log2(difficulty)) : difficulty;
    if (zeroBits >= targetDiff) return nonce;
    if (++nonce > 1_000_000) throw new Error('SHA256 PoW timeout');
  }
}

export async function solve(challenge: PowChallengeInput): Promise<number> {
  if (challenge.algorithm === 'sha256') return solveSha256(challenge);
  if (challenge.algorithm === 'DeepSeekHashV1') return solveDeepSeekHash(challenge);
  throw new Error(`Unsupported algorithm: ${challenge.algorithm}`);
}
