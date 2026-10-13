// модуль для загрузки файла в конкретный диалог
import * as fs from "node:fs";
import * as path from "node:path";
import * as crypto from "node:crypto";
import { headers } from './deepterm-headers.js';
import { solve } from './wasm-solver.js';
import type { PowChallenge, UploadResult } from './types.js';
import { DeepTermError } from './types.js';
import { requestJson, UPLOAD_TIMEOUT } from './deepterm-http.js';
import { log } from './deepterm-log.js';

function extractChallenge(obj: unknown): PowChallenge | null {
  if (!obj || typeof obj !== "object") return null;
  const record = obj as Record<string, unknown>;
  if (record.challenge && typeof record.challenge === "object") return record.challenge as PowChallenge;
  for (const key of Object.keys(record)) {
    const found = extractChallenge(record[key]);
    if (found) return found;
  }
  return null;
}

async function createPowChallenge(TOKEN: string, CHAT_SESSION_ID: string, targetPath: string): Promise<PowChallenge> {
    const data = await requestJson<Record<string, unknown>>(
      "https://chat.deepseek.com/api/v0/chat/create_pow_challenge",
      {
        method: "POST",
        headers: {
            ...headers(TOKEN),
            'content-type': 'application/json',
        },
        body: JSON.stringify({ target_path: targetPath }),
        referrer: `https://chat.deepseek.com/a/chat/s/${CHAT_SESSION_ID}`,
        mode: "cors",
        credentials: "include"
      }
    );
    const dataBizData = (data?.data as Record<string, unknown>)?.biz_data as Record<string, unknown> | undefined;
    const challenge =
      dataBizData?.challenge ||
      (data?.data as Record<string, unknown>)?.challenge ||
      data?.challenge ||
      extractChallenge(data);
    if (!challenge) throw new DeepTermError('unexpected');
    return challenge as PowChallenge;
}

export async function uploadFile(TOKEN: string, CHAT_SESSION_ID: string, filePath: string, modelType: string = 'default'): Promise<UploadResult> {
    const data = fs.readFileSync(filePath);
    const filename = path.basename(filePath);

    const targetPath = "/api/v0/file/upload_file";
    const challenge = await createPowChallenge(TOKEN, CHAT_SESSION_ID, targetPath);
    const started = Date.now();
    let answer: number;
    try { answer = await solve(challenge); } catch { throw new DeepTermError('unexpected'); }
    log('pow', { ms: Date.now() - started,
        algorithm: challenge.algorithm === 'sha256' ? 'sha256' : 'DeepSeekHashV1' });
    const powResponse = Buffer.from(
      JSON.stringify({ ...challenge, answer, target_path: targetPath })
    ).toString("base64");

    const boundary = "----Ds2apiUpload" + crypto.randomBytes(16).toString("hex");
    const header = `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${filename}"\r\nContent-Type: application/octet-stream\r\n\r\n`;
    const footer = `\r\n--${boundary}--\r\n`;
    const body = Buffer.concat([
      Buffer.from(header, "utf-8"),
      data,
      Buffer.from(footer, "utf-8"),
    ]);

    log('upload', { bytes: data.length });
    const json = await requestJson<Record<string, unknown>>("https://chat.deepseek.com/api/v0/file/upload_file", {
      method: "POST",
      headers: {
        ...headers(TOKEN),
        "Content-Type": `multipart/form-data; boundary=${boundary}`,
        "x-ds-pow-response": powResponse,
        "x-file-size": String(data.length),
        "x-thinking-enabled": "1",
        "x-model-type": modelType,
      },
      body,
      referrer: `https://chat.deepseek.com/a/chat/s/${CHAT_SESSION_ID}`
    }, UPLOAD_TIMEOUT);
    const jsonData = json?.data as Record<string, unknown> | undefined;
    const bizData = jsonData?.biz_data as Record<string, unknown> | undefined;

    const fileId =
      bizData?.id ||
      bizData?.file_id ||
      jsonData?.id ||
      jsonData?.file_id ||
      "";

    if (!fileId) throw new DeepTermError('unexpected');

    return { fileId: fileId as string, filename };
}

export async function waitForUploadedFile(TOKEN: string, CHAT_SESSION_ID: string, fileId: string, maxAttempts: number = 60): Promise<void> {
    const readyStatuses = ["processed", "ready", "done", "available", "success", "completed", "finished"];
    for (let i = 0; i < maxAttempts; i++) {
        const file = await fetchFileStatus(TOKEN, CHAT_SESSION_ID, fileId);
        if (file && readyStatuses.includes(file.status.toLowerCase())) { log('fileReady'); return; }
        await new Promise((r) => setTimeout(r, 1000));
    }
    throw new DeepTermError('timeout');
}

async function fetchFileStatus(TOKEN: string, CHAT_SESSION_ID: string, fileId: string): Promise<{ status: string } | null> {
    const url = `https://chat.deepseek.com/api/v0/file/fetch_files?file_ids=${encodeURIComponent(fileId)}`;
    const json = await requestJson<unknown>(url, {
        method: "GET",
        headers: {
            ...headers(TOKEN),
            'content-type': 'application/json',
        },
        referrer: `https://chat.deepseek.com/a/chat/s/${CHAT_SESSION_ID}`
    });

    const walk = (obj: unknown): { status: string } | null => {
        if (!obj || typeof obj !== "object") return null;
        if (Array.isArray(obj)) {
            for (const item of obj) {
                const found = walk(item);
                if (found) return found;
            }
            return null;
        }
        const record = obj as Record<string, unknown>;
        const id = record.id || record.file_id || "";
        if (id === fileId) {
            return { status: (record.status || record.file_status || "uploaded") as string };
        }
        for (const v of Object.values(record)) {
            const found = walk(v);
            if (found) return found;
        }
        return null;
    };
    return walk(json);
}
