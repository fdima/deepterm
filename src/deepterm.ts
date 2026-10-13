#!/usr/bin/env node

import readline from 'readline';
import type { Key } from 'readline';
import readlinePrompt from 'readline/promises';
import { stdin as input, stdout as output } from 'node:process';
import fs from 'fs';
import * as core from './deepterm-core.js';
import * as coreload from './deepterm-load.js';
import type { SendPromptOptions, DeepSeekApiResponse, ChatSession, ChatMessage } from './types.js';

import { loadAuth, parseToken, validateToken, type AuthContext } from './deepterm-auth.js';
import { authWizard, ask } from './deepterm-auth-cli.js';
import { DeepTermError } from './types.js';
import { reportError } from './deepterm-http.js';
import { log } from './deepterm-log.js';
import { lastMessage, messageText, historyBlock } from './deepterm-history.js';

const args = process.argv.slice(2);
let context: AuthContext;
let TOKEN = '';
let authOnly = false;

let promptArg: string | null = null;
let outputFile: string | null = null;
let interactive = false;

let deletelastchat = false;
let connectchat: string | null = null;
let inputFile: string | null = null;

const asciiLogo = `
⠀⠀⠀⠀⠀⠀⠀⠀⠀⡀⠀⠀⠀⠀⠀⠀⠀⢀⣠⣴⣶⣾⣷⣶⣦⣄⠀⠀⠀
⠀⠀⠀⠀⠀⠀⠀⣠⣾⡇⠀⠀⠀⠀⠀⢀⣴⣿⣿⣿⣿⣿⣿⣿⣿⣿⣿⣆⠀
⢀⣀⣀⣀⣠⣴⣾⣿⣿⠃⠀⠀⠀⣠⣾⣿⣿⣿⣿⣿⣿⣿⣿⣿⣿⣿⣿⣿⡆
⠈⠻⢿⣿⣿⣿⡿⣟⠃⠀⣀⣴⣾⣿⣿⣿⣿⣿⣿⣿⣿⣿⣿⣿⣿⣿⣿⣿⡧
⠀⠀⠀⠀⠈⠀⠀⢻⣿⣿⣿⣿⣿⣿⣿⣿⣿⣿⣿⣿⣷⣼⣿⣿⣿⣿⣿⣿⠇
⠀⠀⠀⠀⠀⠀⠀⠈⠙⢻⠿⣿⣿⣿⣿⣿⣿⣿⣿⣿⡿⠟⠛⡙⠛⢛⡻⠋⠀
⠀⠀⠀⠀⠀⠀⠀⠀⠀⠁⠒⠄⠬⢉⣡⣠⣿⣿⣿⣇⡌⠲⠠⠋⠈⠀⠀⠀
⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⢀⣾⣿⡿⠃⠀⠀⠀⠀⠀⠀⠀⠀⠀
⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠉⠉⠁⠀DeepTerm
`

for (let i = 0; i < args.length; i++) {
  switch (args[i]) {
    case '--auth':
      authOnly = true;
      break;
    case '-p':
    case '--prompt':
      promptArg = args[++i];
      break;
    case '-i':
    case '--interactive':
      interactive = true;
      break;
    case '-d':
    case '--deletelastchat':
      deletelastchat = true;
      break;
    case '-c':
    case '--connectchat':
      connectchat = args[++i];
      break;
    case '-o':
    case '--output':
      outputFile = args[++i];
      break;
    case '-l':
    case '--load':
      inputFile = args[++i];
      break;
    case '-h':
    case '--help':
      console.log(`Usage: deepterm [options]

Options:
  --auth                           Получить или обновить токен без создания чата
  -p, --prompt "<text>"             Send one-shot prompt via CLI
  -c, --connectchat "<text:name>"   Сonnect to the chat via CLI (case-insensitive occurrence from the beginning of the string)
  -l, --load <file>                 Upload a file to the chat via CLI
  -i, --interactive                 Start an interactive session
  -d, --deletelastchat              Delete the chat after logout
  -o, --output <file>               Save the response to a file
  -h, --help                        Show this help message
`);
      process.exit(0);
  }
}

function aiBannerPrompt(): void {
  const line = '━'.repeat(60);
  const banner = `⠀⠀⠀⠀⠀⠀⠀⠀⠀
Type or paste your prompt below
[ESC] to send
[Ctrl+C] to exit
${line}
`;
  console.log(banner);
}

export async function interactiveCLI(CHAT_SESSION_ID: string, LAST_CHAT_ID: number | null): Promise<void> {
  let buffer: string[] = [];
  let currentLine = '';

  aiBannerPrompt();

  process.stdin.setRawMode(true);
  process.stdin.resume();
  readline.emitKeypressEvents(process.stdin);

  let busy = false;
  const onKey = async (_str: string | undefined, key: Key | undefined) => {
    if (busy) {
      if (key?.ctrl && key.name === 'c') { process.stdin.setRawMode(false); process.exit(130); }
      return;
    }
    try {
      if (!key) return;
      if (key.name === 'return' || key.sequence === '\r') {
        buffer.push(currentLine);
        currentLine = '';
        process.stdout.write('\n');
      } else if (key.name === 'backspace') {
        if (currentLine.length > 0) {
          currentLine = currentLine.slice(0, -1);
          process.stdout.clearLine(0);
          process.stdout.cursorTo(0);
          process.stdout.write(currentLine);
        }
      } else if (key.name === 'escape') {
        buffer.push(currentLine);
        const prompt = buffer.join('\n').trim();
        currentLine = '';
        buffer = [];

        if (prompt) {
          busy = true;
          console.log('\n\n🤖 Response:\n');
          for await (const token of core.completion(TOKEN, prompt, CHAT_SESSION_ID, LAST_CHAT_ID)) {
            process.stdout.write(token);
          }
          console.log('\n\n' + '━'.repeat(60) + '\n');
          busy = false;
        } else {
          console.log("\n❌ Empty prompt.\n");
        }
      } else if (key.ctrl && key.name === 'c') {
        process.stdin.setRawMode(false);
        console.log('\n👋 Exiting.\n');
        process.exit();
      } else if (typeof _str === 'string' && _str !== '\u0000') {
        currentLine += _str;
        process.stdout.write(_str);
      }
    } catch (e) {
      busy = true;
      process.stdin.off('keypress', onKey);
      process.stdin.setRawMode(false);
      try { await handleFailure(e, true); }
      catch (error) { reportError(error); }
      finally {
        process.stdin.setRawMode(true);
        process.stdin.on('keypress', onKey);
        process.stdin.resume();
        busy = false;
      }
    }
  };
  process.stdin.on('keypress', onKey);
}

async function sendPrompt({
  promptText = '',
  chatId = null,
  parentId = null,
  stream = true,
  search = true,
  thinking = false,
  fileIds = [],
  modelType = 'default'
}: SendPromptOptions = {}): Promise<string> {
  if (!chatId) {
    const session = await core.createChatSession(TOKEN);
    chatId = session?.data?.biz_data?.id ?? null;
    if (!chatId) {
      console.error('❌ Failed to create chat session.');
      process.exit(1);
    }
  }

  let fullResponse = '';
  for await (const token of core.completion(TOKEN, promptText, chatId, parentId, stream, search, thinking, fileIds, modelType)) {
    process.stdout.write(token);
    fullResponse += token;
  }

  if (outputFile) {
    fs.writeFileSync(outputFile, fullResponse);
  }

  return chatId;
}

interface ProfileData {
  profile: DeepSeekApiResponse;
  chats: ChatSession[];
}

async function fetchProfileData(): Promise<ProfileData | null> {
  const profile = await core.getCurrentProfile(TOKEN);
  if (typeof profile !== "object" || !profile) {
    return null;
  }

  const profileData = profile.data.biz_data as { email: string; chat: { is_muted: number; mute_until: number } };

  if (profileData.chat.is_muted === 1) {
    const ts = profileData.chat.mute_until;
    const date = new Date(ts * 1000);
    console.log('⚠️ You are currently muted!');
    console.log(`🔇 Mute expires at: ${date.toString()}`);
    return null;
  }

  const pages = await core.fetchAllChatSessions(TOKEN);
  if (typeof pages !== "object" || !pages) {
    return null;
  }

  const chats = pages.data.biz_data.chat_sessions;
  if (!Array.isArray(chats)) {
    return null;
  }

  return { profile, chats };
}

function displayProfile(profileData: ProfileData | null): ChatSession[] | null {
  if (!profileData) {
    console.log('❌ Failed to fetch user profile or no chats found.');
    return null;
  }

  const email = (profileData.profile.data.biz_data as { email: string }).email;
  console.log(`Logged in as: ${email}\n`);

  return profileData.chats;
}

async function getLastMSG(chat_session: DeepSeekApiResponse<{ chat_messages: ChatMessage[] }>): Promise<[number | null, string | null]> {
  const message = lastMessage(chat_session.data.biz_data.chat_messages);
  return message ? [message.message_id, messageText(message)] : [null, null];
}


async function runInteractiveMode(): Promise<void> {
  console.clear();
  console.log(`${asciiLogo}\n`)

  const profileData = await fetchProfileData();
  const chats = displayProfile(profileData);

  if (!chats) {
    return;
  }

  console.log("💬 Available chat sessions:\n");
  chats.forEach((chat, i) => {
    const title = chat.title || "(untitled)";
    console.log(`[${i + 1}] ${title}`);
  });
  console.log('[+] Start a new chat session');

  const rl = readlinePrompt.createInterface({ input, output });
  let ans: string;
  try{
    ans = await rl.question("\n➡️ Select a session or type + to create new:  ");
  }catch{
    return;
  }
  rl.close();

  if (ans === '+') {
    const newChat = await core.createChatSession(TOKEN);
    if (typeof newChat !== "object" || !newChat) {
      console.log('❌ Failed to create new session.');
      return;
    }
    console.clear();
    console.log(`${asciiLogo}\n\n✅ New session started.`);
    console.log('Новый чат готов к первому сообщению.');
    await interactiveCLI(newChat.data.biz_data.id, null);
  } else {
    const idx = parseInt(ans.trim()) - 1;
    if (isNaN(idx) || idx < 0 || idx >= chats.length) {
      console.log("❌ Invalid selection.");
      return;
    }
    const selectedChat = chats[idx];
    console.clear();
    console.log(`${asciiLogo}\n\n✅ Using session: ${selectedChat.title}`);
    console.log('Загружаем историю…');
    const chat_session = await core.fetchHistoryMessages(TOKEN, selectedChat.id);
    if (typeof chat_session !== "object" || !chat_session) {
      console.log('❌ Failed to load messages.');
      return;
    }

    const message = lastMessage(chat_session.data.biz_data.chat_messages);
    process.stdout.write(historyBlock(message));
    await interactiveCLI(selectedChat.id, message?.message_id ?? null);
  }
}

async function dodeletelastchat(last_chat_id: string): Promise<void> {
    await core.deleteChatSession(TOKEN, last_chat_id);
}

async function doconnectchat(last_chat_name: string): Promise<[string | null, number | null]> {

    const profileData = await fetchProfileData();
    const chats = profileData?.chats ?? null;

    if (!chats) {
      return [null, null];
    }

    // вхождение с начала строки без учета регистра
    const pattern = new RegExp(`^${last_chat_name}`, 'i');
    let last_chat: string | null = null;


    chats.forEach((chat) => {
      const title = chat.title || "(untitled)";

      if (pattern.test(title)) {
        last_chat = chat.id;
      }
    });

    if (!last_chat) {
      console.log('❌ Chat not found.');
      process.exit(1);
    }

    const chat_session = await core.fetchHistoryMessages(TOKEN, last_chat);
    if (typeof chat_session !== "object" || !chat_session) {
      console.log('❌ Failed to load messages.');
      return [null, null];
    }

    const [last_msg_id] = await getLastMSG(chat_session);

    return [last_chat, last_msg_id];
}


async function handleFailure(error: unknown, allowWizard: boolean): Promise<void> {
  reportError(error);
  if (allowWizard && process.stdin.isTTY && error instanceof DeepTermError && error.kind === 'auth') {
    if (/^(y|д)$/i.test((await ask('Обновить токен? [y/N]: ')).trim())) {
      await authWizard(context);
      TOKEN = context.token;
      process.stderr.write('Токен обновлён. Предыдущая операция автоматически не повторяется.\n');
    }
  }
}

(async () => {
  context = loadAuth();
  TOKEN = context.token;
  if (authOnly) { await authWizard(context); return; }
  if (TOKEN) { TOKEN = parseToken(TOKEN); context.token = TOKEN; }
  const ttyMode = Boolean(process.stdin.isTTY && (interactive || !promptArg));
  if (!TOKEN) {
    if (!ttyMode) throw new DeepTermError('missing-token');
    await authWizard(context);
    TOKEN = context.token;
  }
  try { await validateToken(TOKEN); }
  catch (error) {
    if (!ttyMode || !(error instanceof DeepTermError) || error.kind !== 'auth') throw error;
    await handleFailure(error, true);
    if (context.source !== 'wizard') { process.exitCode = 1; return; }
  }
  log(ttyMode ? 'interactive' : promptArg ? 'prompt' : 'pipe');
  if (interactive || (!promptArg && process.stdin.isTTY)) {
    await runInteractiveMode();
  } else if (promptArg) {
    let finalPrompt = promptArg;
    if (!process.stdin.isTTY) {
      let inputText = '';
      for await (const chunk of process.stdin) {
        inputText += chunk;
      }
      finalPrompt += '\n\n' + inputText.trim();
    }

    let last_chat: string | null = null;
    let last_msg_id: number | null = null;

    if (connectchat) {
      [last_chat, last_msg_id] = await doconnectchat(connectchat);
      if (!last_chat) {
        process.exit(1);
      }
    }

    let attachments: string[] = [];
    if (inputFile) {
      if (!last_chat) last_chat = (await core.createChatSession(TOKEN)).data.biz_data.id;
      const rez_loading = await coreload.uploadFile(TOKEN, last_chat!, inputFile);
      attachments.push(rez_loading.fileId);
      await coreload.waitForUploadedFile(TOKEN, last_chat!, rez_loading.fileId);
    }

    const last_chat_id = await sendPrompt({
      promptText: finalPrompt,
      chatId: last_chat,
      parentId: last_msg_id,
      fileIds: attachments
    });

    if (deletelastchat) {
      await dodeletelastchat(last_chat_id);
    }

  } else {
    let piped = '';
    for await (const chunk of process.stdin) {
      piped += chunk;
    }
    await sendPrompt({ promptText: piped.trim() });
  }
})().catch(async error => {
  try { await handleFailure(error, Boolean(process.stdin.isTTY && !promptArg)); }
  catch (failure) { reportError(failure); }
  process.exitCode = 1;
});
