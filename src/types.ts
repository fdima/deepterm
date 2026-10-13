// ─── DeepSeek API ответы ────────────────────────────────────────

export type ErrorKind = 'missing-token' | 'auth' | 'network' | 'timeout' | 'blocked' |
  'rate-limit' | 'server' | 'unexpected' | 'storage' | 'cancelled' | 'input';

const errorMessages: Record<ErrorKind, string> = {
  'missing-token': 'Отсутствует токен. Выполните deepterm --auth.',
  auth: 'Токен недействителен. Выполните deepterm --auth.',
  network: 'Нет соединения с chat.deepseek.com.',
  timeout: 'Истекло время ожидания операции.',
  blocked: 'Доступ заблокирован сервисом. Проверьте доступ к сайту в браузере.',
  'rate-limit': 'Слишком много запросов. Повторите позже.',
  server: 'Сбой на стороне DeepSeek.',
  unexpected: 'Неожиданный ответ DeepSeek или ошибка обработки данных.',
  storage: 'Не удалось безопасно сохранить настройки. Исходный файл оставлен без изменений.',
  cancelled: 'Операция отменена.',
  input: 'Некорректный ввод.',
};

export class DeepTermError extends Error {
  constructor(public readonly kind: ErrorKind, public readonly status?: number) {
    super(errorMessages[kind]);
    this.name = 'DeepTermError';
  }
}

export interface DeepSeekApiResponse<T = unknown> {
  code?: number;
  message?: string;
  data: {
    biz_data: T;
    [key: string]: unknown;
  };
}

export interface UserProfile {
  email: string;
  chat: {
    is_muted: number;
    mute_until: number;
  };
}

export interface ChatSession {
  id: string;
  title: string;
  created_at?: number;
  [key: string]: unknown;
}

export interface ChatMessage {
  message_id: number;
  role?: string;
  content?: string;
  fragments?: { type: string; content?: string; [key: string]: unknown }[];
  [key: string]: unknown;
}

// ─── PoW ────────────────────────────────────────────────────────

export interface PowChallenge {
  challenge: string;
  salt: string;
  expire_at: number;
  difficulty: number;
  signature: string;
  algorithm: string;
  target_path: string;
}

export interface PowChallengeInput {
  challenge: string;
  salt: string;
  expire_at: number;
  difficulty: number;
  algorithm: string;
}

// ─── WASM ───────────────────────────────────────────────────────

export interface WasmExports {
  memory: WebAssembly.Memory;
  __wbindgen_export_0: (size: number, align: number) => number;
  __wbindgen_add_to_stack_pointer: (delta: number) => number;
  wasm_solve: (
    retptr: number,
    challengePtr: number,
    challengeLen: number,
    prefixPtr: number,
    prefixLen: number,
    difficulty: number
  ) => void;
}

// ─── Файлы ──────────────────────────────────────────────────────

export interface UploadResult {
  fileId: string;
  filename: string;
}

// ─── CLI ────────────────────────────────────────────────────────

export interface SendPromptOptions {
  promptText?: string;
  chatId?: string | null;
  parentId?: number | null;
  stream?: boolean;
  search?: boolean;
  thinking?: boolean;
  fileIds?: string[];
  modelType?: string;
}

// ─── Express ────────────────────────────────────────────────────

export interface CompletionRequestBody {
  token: string;
  prompt: string;
  sessid?: string;
  stream?: boolean;
  modelType?: string;
}
