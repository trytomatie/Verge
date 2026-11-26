// How each command-line agent runs one non-interactive turn with only a Verge MCP server (and no shell, file
// or web tools). Shared by the AI player seats runner (tools/ai-players/run.ts) and the app-run AI DM
// (server/aidm.ts). Each adapter turns an agent config into a command line; runAgent starts it with the prompt on
// stdin. The user's own login is used (no API keys): we never touch their config homes.
//
// Tested live: codex (Codex CLI 0.166), claude (Claude Code 2.1). The others follow their documented headless
// flags and are UNTESTED: gemini (Gemini CLI), qwen (Qwen Code), copilot (GitHub Copilot CLI), cursor
// (cursor-agent). custom: any command (the tests' fakes).
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

export const CLIS = ['claude', 'codex', 'gemini', 'qwen', 'copilot', 'cursor', 'custom'] as const;
export type CliName = (typeof CLIS)[number];

export interface AgentConfig {
  cli: CliName;
  model?: string;
  effort?: string; // reasoning effort where the CLI has one (codex: low/medium/high; claude: low/medium/high)
  command?: string[]; // custom: the command and its arguments
  args?: string[]; // extra arguments added at the end
}

export interface TurnRun {
  cmd: string;
  args: string[];
  env: Record<string, string>;
  stdin: string;
  cwd: string;
}

export interface TurnCtx {
  url: string; // the MCP endpoint, e.g. http://localhost:8090/mcp/player
  key: string; // its bearer token (a seat key, or the DM's MCP token)
  keyEnv?: string; // the env variable the key travels in (default VERGE_SEAT_KEY)
  prompt: string;
  system?: string; // standing instructions: claude --system-prompt-file (replaces Claude Code's coding prompt), codex
  // model_instructions_file (replaces its base instructions); the other CLIs get them at the top of the prompt
  cacheTtl?: '5m' | '1h'; // claude: the prompt cache lifetime (CLAUDE_CODE_PROMPT_CACHE_TTL; unset = its own choice: 1h on a subscription)
  dir: string; // the agent's empty working folder in a private scratch area
  json?: boolean; // claude and codex print JSON lines (token usage as it streams: server/usage.ts) instead of text
}

export const UNTESTED = new Set<CliName>(['gemini', 'qwen', 'copilot', 'cursor']);
/** The command each CLI is started with (custom: its own). */
export const CLI_COMMAND: Record<Exclude<CliName, 'custom'>, string> = { claude: 'claude', codex: 'codex', gemini: 'gemini', qwen: 'qwen', copilot: 'copilot', cursor: 'cursor-agent' };

/** The built-in tools of Claude Code an agent must never have (also removed with --tools ""). */
const CLAUDE_DENY = ['Bash', 'PowerShell', 'Edit', 'Write', 'Read', 'Glob', 'Grep', 'WebFetch', 'WebSearch', 'NotebookEdit', 'Task', 'Agent', 'TodoWrite', 'Skill'];
/** Codex features that bring tools other than MCP (shell, apps, browser, images, sub-agents). */
const CODEX_OFF = ['shell_tool', 'unified_exec', 'apps', 'plugins', 'multi_agent', 'image_generation', 'view_image', 'browser_use', 'browser_use_external', 'computer_use', 'in_app_browser', 'goals', 'hooks', 'tool_suggest', 'skill_mcp_dependency_install', 'sleep_tool'];

const write = (file: string, data: unknown) => {
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  fs.writeFileSync(file, typeof data === 'string' ? data : JSON.stringify(data, null, 2), { mode: 0o600 });
};

export function buildTurn(agent: AgentConfig, c: TurnCtx): TurnRun {
  const own = c.system !== undefined && (agent.cli === 'claude' || agent.cli === 'codex'); // a CLI with a system prompt of its own
  const ctx = own || c.system === undefined ? c : { ...c, prompt: `${c.system}\n\n${c.prompt}` };
  const sysFile = own ? path.join(ctx.dir, 'system-prompt.md') : '';
  if (own) write(sysFile, ctx.system!);
  const keyEnv = ctx.keyEnv || 'VERGE_SEAT_KEY';
  const env: Record<string, string> = { [keyEnv]: ctx.key, VERGE_MCP_URL: ctx.url };
  const auth = { Authorization: `Bearer ${ctx.key}` };
  const extra = agent.args || [];
  switch (agent.cli) {
    case 'codex':
      return {
        cmd: 'codex',
        args: [
          'exec', '--ephemeral', '--skip-git-repo-check', '--ignore-user-config', '--ignore-rules', '--color', 'never',
          '-s', 'read-only', '-C', ctx.dir,
          '-c', 'approval_policy="never"', '-c', 'web_search="disabled"',
          ...CODEX_OFF.flatMap(f => ['--disable', f]),
          '-c', `mcp_servers.verge.url="${ctx.url}"`, '-c', `mcp_servers.verge.bearer_token_env_var="${keyEnv}"`,
          '-c', 'mcp_servers.verge.tool_timeout_sec=90', '-c', 'mcp_servers.verge.startup_timeout_sec=30',
          ...(agent.model ? ['-m', agent.model] : []),
          ...(agent.effort ? ['-c', `model_reasoning_effort="${agent.effort}"`] : []),
          ...(sysFile ? ['-c', `model_instructions_file=${JSON.stringify(sysFile)}`] : []), // a JSON string is a TOML string
          ...(ctx.json ? ['--json'] : []),
          ...extra, '-',
        ],
        env, stdin: ctx.prompt, cwd: ctx.dir,
      };
    case 'claude': {
      const cfg = path.join(ctx.dir, 'verge-mcp.json');
      write(cfg, { mcpServers: { verge: { type: 'http', url: ctx.url, headers: auth } } });
      return {
        cmd: 'claude',
        args: [
          '-p', '--model', agent.model || 'sonnet', '--tools', '', '--strict-mcp-config', '--mcp-config', cfg,
          '--allowedTools', 'mcp__verge__*', '--disallowedTools', CLAUDE_DENY.join(','), '--permission-mode', 'dontAsk',
          '--no-session-persistence', '--disable-slash-commands', ...(ctx.json ? ['--output-format', 'stream-json', '--verbose'] : ['--output-format', 'text']),
          ...(sysFile ? ['--system-prompt-file', sysFile] : []),
          ...(agent.effort ? ['--effort', agent.effort] : []), ...extra,
        ],
        env: { ...env, MCP_TOOL_TIMEOUT: '90000', ...(ctx.cacheTtl ? { CLAUDE_CODE_PROMPT_CACHE_TTL: ctx.cacheTtl } : {}) }, stdin: ctx.prompt, cwd: ctx.dir,
      };
    }
    case 'gemini':
    case 'qwen': {
      // UNTESTED. Both read MCP servers from the project settings in the working folder; built-in tools are
      // excluded there. -p runs one prompt headless; yolo approves the (only) Verge tools.
      const home = agent.cli === 'gemini' ? '.gemini' : '.qwen';
      write(path.join(ctx.dir, home, 'settings.json'), {
        mcpServers: { verge: { httpUrl: ctx.url, headers: auth, timeout: 90000 } },
        excludeTools: ['run_shell_command', 'write_file', 'replace', 'edit', 'read_file', 'read_many_files', 'list_directory', 'glob', 'search_file_content', 'grep', 'web_fetch', 'google_web_search', 'web_search', 'save_memory'],
      });
      return {
        cmd: agent.cli, args: ['-p', ctx.prompt, ...(agent.model ? ['-m', agent.model] : []), '--allowed-mcp-server-names', 'verge', '--approval-mode', 'yolo', ...extra],
        env, stdin: '', cwd: ctx.dir,
      };
    }
    case 'copilot':
      // UNTESTED. GitHub Copilot CLI: the server given on the command line (key included: it has no other way), only its tools allowed.
      return {
        cmd: 'copilot',
        args: ['-p', ctx.prompt, ...(agent.model ? ['--model', agent.model] : []), '--additional-mcp-config', JSON.stringify({ mcpServers: { verge: { type: 'http', url: ctx.url, headers: auth, tools: ['*'] } } }), '--disable-builtin-mcps', '--allow-tool', 'verge', '--deny-tool', 'shell', '--deny-tool', 'write', '--no-color', ...extra],
        env, stdin: '', cwd: ctx.dir,
      };
    case 'cursor':
      // UNTESTED. cursor-agent reads .cursor/mcp.json and .cursor/cli.json (permissions) in the working folder.
      write(path.join(ctx.dir, '.cursor', 'mcp.json'), { mcpServers: { verge: { url: ctx.url, headers: auth } } });
      write(path.join(ctx.dir, '.cursor', 'cli.json'), { permissions: { allow: ['Mcp(verge:*)'], deny: ['Shell(*)', 'Write(**)', 'Read(**)'] } });
      return { cmd: 'cursor-agent', args: ['-p', ctx.prompt, ...(agent.model ? ['--model', agent.model] : []), '--output-format', 'text', '--approve-mcps', ...extra], env, stdin: '', cwd: ctx.dir };
    case 'custom':
      if (!agent.command?.length) throw new Error('a custom agent needs "command"');
      return { cmd: agent.command[0], args: [...agent.command.slice(1), ...extra], env: { ...env, VERGE_PROMPT: ctx.prompt }, stdin: ctx.prompt, cwd: ctx.dir };
    default:
      throw new Error(`unknown cli "${(agent as AgentConfig).cli}" (${CLIS.join(', ')})`);
  }
}

/** On Windows an npm-installed CLI is a .cmd shim, which can't be started without a shell (and a shell mangles
 *  quotes). Finds the shim's script and runs it with node instead; other commands are returned as they are.
 *  found: false when the command is on no PATH folder (Windows only; elsewhere spawn finds out). */
export function resolveCommand(cmd: string, args: string[]): { cmd: string; args: string[]; found?: boolean } {
  if (process.platform !== 'win32' || /[\\/]/.test(cmd) || cmd === 'node') return { cmd, args };
  for (const dir of (process.env.PATH || '').split(path.delimiter)) {
    if (!dir) continue;
    for (const ext of ['.exe', '.com']) if (fs.existsSync(path.join(dir, cmd + ext))) return { cmd: path.join(dir, cmd + ext), args, found: true };
    const shim = path.join(dir, cmd + '.cmd');
    if (!fs.existsSync(shim)) continue;
    const m = /"%(?:~?dp0)%\\([^"]+\.(?:js|mjs|cjs))"/i.exec(fs.readFileSync(shim, 'utf8'));
    if (m) return { cmd: process.execPath, args: [path.join(dir, m[1]), ...args], found: true };
  }
  return { cmd, args, found: false };
}

export interface RunResult {
  code: number | null;
  out: string;
  timedOut: boolean;
}

/** A running agent: `done` resolves when it exits (or was stopped); `stop` ends it and its whole process tree. */
export interface Running {
  done: Promise<RunResult>;
  stop: () => void;
}

/** Ends a process and everything it started (a CLI starts node, MCP clients...; on Windows only taskkill /T gets them). */
export function killTree(pid: number | undefined, kill: () => void) {
  if (process.platform === 'win32' && pid) spawn('taskkill', ['/pid', String(pid), '/T', '/F'], { windowsHide: true }).on('error', () => kill());
  else kill();
}

/** Starts one CLI run; stopped after `timeoutS`. The log file (if given) gets the command line with `secrets`
 *  replaced, and everything the run printed. */
export function runAgent(turn: TurnRun, opts: { timeoutS: number; logFile?: string; secrets?: string[]; onOut?: (chunk: string) => void }): Running {
  fs.mkdirSync(turn.cwd, { recursive: true, mode: 0o700 });
  const { cmd, args } = resolveCommand(turn.cmd, turn.args);
  // the packaged Windows app's own executable is Electron: run as plain node for a shim's script
  const asNode = cmd === process.execPath && process.versions.electron ? { ELECTRON_RUN_AS_NODE: '1' } : {};
  let child: ReturnType<typeof spawn>;
  let stop = () => {};
  const done = new Promise<RunResult>(res => {
    let out = '', timedOut = false, finished = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const finish = (r: RunResult) => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      if (opts.logFile) {
        const hide = (s: string) => (opts.secrets || []).filter(Boolean).reduce((x, k) => x.split(k).join('<key>'), s);
        try {
          fs.writeFileSync(opts.logFile, hide(`$ ${cmd} ${args.map(a => (a.length > 300 ? a.slice(0, 300) + '...' : a)).join(' ')}\n\n${r.out}`), { mode: 0o600 });
        } catch {}
      }
      res(r);
    };
    try {
      child = spawn(cmd, args, { cwd: turn.cwd, env: { ...process.env, ...turn.env, ...asNode }, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
    } catch (e) {
      return finish({ code: -1, out: (e as Error).message, timedOut: false });
    }
    stop = () => killTree(child.pid, () => child.kill('SIGKILL'));
    timer = setTimeout(() => {
      timedOut = true;
      stop();
    }, opts.timeoutS * 1000);
    child.stdout!.setEncoding('utf8'); // a character split across chunks stays whole
    child.stdout!.on('data', d => {
      out += d;
      opts.onOut?.(String(d)); // live: the AI DM's token count (server/usage.ts)
    });
    child.stderr!.on('data', d => (out += d));
    child.on('error', e => finish({ code: -1, out: out + `\n${e.message}`, timedOut }));
    child.on('close', code => finish({ code, out, timedOut }));
    child.stdin!.on('error', () => {}); // a CLI that exits before reading all of stdin
    child.stdin!.end(turn.stdin);
  });
  return { done, stop: () => stop() };
}

/** Runs a short command (a version or login check) and resolves with its exit code and output. */
export function quickRun(cmd: string, args: string[], timeoutS = 20): Promise<RunResult> {
  return runAgent({ cmd, args, env: {}, stdin: '', cwd: process.cwd() }, { timeoutS }).done;
}

export interface CliCheck {
  ok: boolean;
  installed: boolean;
  loggedIn?: boolean; // unknown (undefined) for the CLIs without a status command
  version?: string;
  problem?: 'missing' | 'login' | 'unknown' | 'testMode';
  detail?: string;
}

/** Is the CLI installed, and (claude, codex) logged in? Runs only its version and login-status commands: no model. */
export async function checkCli(agent: AgentConfig): Promise<CliCheck> {
  if (agent.cli === 'custom') {
    const c = agent.command?.[0];
    if (!c) return { ok: false, installed: false, problem: 'missing', detail: 'no "command" in ai-dm.json' };
    const found = /[\\/]/.test(c) ? fs.existsSync(c) : resolveCommand(c, []).found !== false;
    return found ? { ok: true, installed: true } : { ok: false, installed: false, problem: 'missing', detail: c };
  }
  const cmd = CLI_COMMAND[agent.cli];
  if (resolveCommand(cmd, []).found === false) return { ok: false, installed: false, problem: 'missing' };
  const v = await quickRun(cmd, ['--version']);
  if (v.code !== 0) return { ok: false, installed: false, problem: 'missing', detail: v.out.trim().slice(-300) };
  const version = v.out.trim().split('\n')[0].slice(0, 80);
  if (agent.cli === 'claude') {
    const r = await quickRun(cmd, ['auth', 'status', '--json']);
    let loggedIn = false;
    try {
      loggedIn = !!JSON.parse(r.out.slice(r.out.indexOf('{'))).loggedIn; // only this field is read: the rest names the account
    } catch {}
    return loggedIn ? { ok: true, installed: true, loggedIn, version } : { ok: false, installed: true, loggedIn, version, problem: 'login' };
  }
  if (agent.cli === 'codex') {
    const r = await quickRun(cmd, ['login', 'status']);
    const loggedIn = r.code === 0 && /logged in/i.test(r.out) && !/not logged in/i.test(r.out);
    return loggedIn ? { ok: true, installed: true, loggedIn, version } : { ok: false, installed: true, loggedIn, version, problem: 'login' };
  }
  return { ok: true, installed: true, version, problem: 'unknown' }; // may work: no way to check the login without a run
}
