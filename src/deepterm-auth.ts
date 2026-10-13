import { readFileSync, existsSync, lstatSync, openSync, writeFileSync, fsyncSync, closeSync, renameSync, unlinkSync } from 'node:fs';
import { resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import { parse } from 'dotenv';
import { getCurrentProfile } from './deepterm-core.js';
import { DeepTermError } from './types.js';
import { log } from './deepterm-log.js';

export interface AuthContext { token: string; source: 'environment' | 'file' | 'wizard' | 'automatic'; path: string }

export function parseToken(input: string): string {
    let value = input.trim();
    if (value.startsWith('{')) {
        try {
            const obj = JSON.parse(value);
            if (typeof obj.value !== 'string') throw new Error();
            value = obj.value.trim();
        } catch { throw new DeepTermError('input'); }
    }
    value = value.replace(/^Bearer\s+/i, '');
    if (!value || value.length > 8192 || /[\s\x00-\x1f\x7f'"`#\\]/.test(value)) throw new DeepTermError('input');
    return value;
}

export function loadAuth(directory = process.cwd(), env = process.env): AuthContext {
    const path = resolve(directory, '.env');
    let file: string | undefined;
    try { if (existsSync(path)) file = parse(readFileSync(path)).DEEPSEEK_TOKEN; }
    catch { throw new DeepTermError('storage'); }
    const external = env.DEEPSEEK_TOKEN;
    const token = external || file || '';
    // Bun загружает dotenv до выполнения модуля; совпадающий источник достоверно не различить.
    const source = external ? (external === file ? 'automatic' : 'environment') : 'file';
    return { token, source, path };
}

export async function validateToken(token: string): Promise<void> {
    await getCurrentProfile(parseToken(token));
}

export function updatedEnv(text: string, token: string): string {
    token = parseToken(token);
    // dotenv допускает многострочные кавычки: удаляем всё старое определение, а не одну строку.
    const pattern = /^[ \t]*(?:export[ \t]+)?([\w.-]+)[ \t]*(?:=[ \t]*|:[ \t]+)(?:'(?:\\'|[^'])*'|"(?:\\"|[^"])*"|`(?:\\`|[^`])*`|[^\r\n]*)(?:[^\r\n]*)/gm;
    let inserted = false;
    const newline = text.includes('\r\n') ? '\r\n' : '\n';
    const result = text.replace(pattern, (assignment, key: string) => {
        if (key !== 'DEEPSEEK_TOKEN') return assignment;
        if (inserted) return '';
        inserted = true;
        return `DEEPSEEK_TOKEN='${token}'`;
    });
    return inserted ? result : result + (result && !result.endsWith('\n') ? newline : '') + `DEEPSEEK_TOKEN='${token}'${newline}`;
}

export function saveToken(path: string, token: string): void {
    const temporary = `${path}.tmp-${randomUUID()}`;
    let descriptor: number | undefined;
    try {
        const existed = existsSync(path);
        if (existed && !lstatSync(path).isFile()) throw new DeepTermError('storage');
        const before = existed ? readFileSync(path, 'utf8') : '';
        const mode = existed ? lstatSync(path).mode & 0o600 : 0o600;
        descriptor = openSync(temporary, 'wx', mode);
        writeFileSync(descriptor, updatedEnv(before, token));
        fsyncSync(descriptor);
        closeSync(descriptor); descriptor = undefined;
        if (existsSync(path) !== existed || (existed && readFileSync(path, 'utf8') !== before)) throw new DeepTermError('storage');
        renameSync(temporary, path);
        log('saved');
    } catch { throw new DeepTermError('storage'); }
    finally {
        if (descriptor !== undefined) closeSync(descriptor);
        if (existsSync(temporary)) unlinkSync(temporary);
    }
}
