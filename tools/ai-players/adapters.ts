// How each command-line agent runs one non-interactive turn with only the Verge player MCP server (and no
// shell, file or web tools). Each adapter turns a seat into a command line; the runner (run.ts) starts it with
// the turn's prompt on stdin. The user's own login is used (no API keys): we never touch their config homes.
//
// Tested live: codex (Codex CLI 0.166), claude (Claude Code 2.1). The others follow their documented headless
// flags and are UNTESTED: gemini (Gemini CLI), qwen (Qwen Code), copilot (GitHub Copilot CLI), cursor
// (cursor-agent). custom: any command (the tests' fake player).
import fs from 'node:fs';
import path from 'node:path';

export interface SeatConfig {
  name: string; // shown in the runner (the server knows the PC from the key)
  cli: 'codex' | 'claude' | 'gemini' | 'qwen' | 'copilot' | 'cursor' | 'custom';
  key: string; // the seat key from the DM's AI players card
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
  url: string; // the player MCP endpoint, e.g. http://localhost:8090/mcp/player
  prompt: string;
  dir: string; // this seat's empty working folder in the scratch area
}

export const UNTESTED = new Set(['gemini', 'qwen', 'copilot', 'cursor']);

/** The built-in tools of Claude Code a player must never have (also removed with --tools ""). */
const CLAUDE_DENY = ['Bash', 'PowerShell', 'Edit', 'MultiEdit', 'Write', 'Read', 'Glob', 'Grep', 'LS', 'WebFetch', 'WebSearch', 'NotebookEdit', 'NotebookRead', 'Task', 'Agent', 'TodoWrite', 'Skill', 'SlashCommand'];
/** Codex features that bring tools other than MCP (shell, apps, browser, images, sub-agents). */
const CODEX_OFF = ['shell_tool', 'unified_exec', 'apps', 'plugins', 'multi_agent', 'image_generation', 'view_image', 'browser_use', 'browser_use_external', 'computer_use', 'in_app_browser', 'goals', 'hooks', 'tool_suggest', 'skill_mcp_dependency_install', 'sleep_tool'];

const write = (file: string, data: unknown) => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, typeof data === 'string' ? data : JSON.stringify(data, null, 2));
};

export function buildTurn(seat: SeatConfig, ctx: TurnCtx): TurnRun {
  const env: Record<string, string> = { VERGE_SEAT_KEY: seat.key, VERGE_MCP_URL: ctx.url };
  const auth = { Authorization: `Bearer ${seat.key}` };
  const extra = seat.args || [];
  switch (seat.cli) {
    case 'codex':
      return {
        cmd: 'codex',
        args: [
          'exec', '--ephemeral', '--skip-git-repo-check', '--ignore-user-config', '--ignore-rules', '--color', 'never',
          '-s', 'read-only', '-C', ctx.dir,
          '-c', 'approval_policy="never"', '-c', 'web_search="disabled"', '-c', 'include_apply_patch_tool=false',
          ...CODEX_OFF.flatMap(f => ['--disable', f]),
          '-c', `mcp_servers.verge.url="${ctx.url}"`, '-c', 'mcp_servers.verge.bearer_token_env_var="VERGE_SEAT_KEY"',
          '-c', 'mcp_servers.verge.tool_timeout_sec=90', '-c', 'mcp_servers.verge.startup_timeout_sec=30',
          ...(seat.model ? ['-m', seat.model] : []),
          ...(seat.effort ? ['-c', `model_reasoning_effort="${seat.effort}"`] : []),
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
          '-p', '--model', seat.model || 'sonnet', '--tools', '', '--strict-mcp-config', '--mcp-config', cfg,
          '--allowedTools', 'mcp__verge__*', '--disallowedTools', CLAUDE_DENY.join(','), '--permission-mode', 'dontAsk',
          '--no-session-persistence', '--disable-slash-commands', '--output-format', 'text',
          ...(seat.effort ? ['--effort', seat.effort] : []), ...extra,
        ],
        env: { ...env, MCP_TOOL_TIMEOUT: '90000' }, stdin: ctx.prompt, cwd: ctx.dir,
      };
    }
    case 'gemini':
    case 'qwen': {
      // UNTESTED. Both read MCP servers from the project settings in the working folder; built-in tools are
      // excluded there. -p runs one prompt headless; yolo approves the (only) Verge tools.
      const home = seat.cli === 'gemini' ? '.gemini' : '.qwen';
      write(path.join(ctx.dir, home, 'settings.json'), {
        mcpServers: { verge: { httpUrl: ctx.url, headers: auth, timeout: 90000 } },
        excludeTools: ['run_shell_command', 'write_file', 'replace', 'edit', 'read_file', 'read_many_files', 'list_directory', 'glob', 'search_file_content', 'grep', 'web_fetch', 'google_web_search', 'web_search', 'save_memory'],
      });
      return {
        cmd: seat.cli, args: ['-p', ctx.prompt, ...(seat.model ? ['-m', seat.model] : []), '--allowed-mcp-server-names', 'verge', '--approval-mode', 'yolo', ...extra],
        env, stdin: '', cwd: ctx.dir,
      };
    }
    case 'copilot':
      // UNTESTED. GitHub Copilot CLI: the server given on the command line, only its tools allowed.
      return {
        cmd: 'copilot',
        args: ['-p', ctx.prompt, ...(seat.model ? ['--model', seat.model] : []), '--additional-mcp-config', JSON.stringify({ mcpServers: { verge: { type: 'http', url: ctx.url, headers: auth, tools: ['*'] } } }), '--disable-builtin-mcps', '--allow-tool', 'verge', '--deny-tool', 'shell', '--deny-tool', 'write', '--no-color', ...extra],
        env, stdin: '', cwd: ctx.dir,
      };
    case 'cursor':
      // UNTESTED. cursor-agent reads .cursor/mcp.json and .cursor/cli.json (permissions) in the working folder.
      write(path.join(ctx.dir, '.cursor', 'mcp.json'), { mcpServers: { verge: { url: ctx.url, headers: auth } } });
      write(path.join(ctx.dir, '.cursor', 'cli.json'), { permissions: { allow: ['Mcp(verge:*)'], deny: ['Shell(*)', 'Write(**)', 'Read(**)'] } });
      return { cmd: 'cursor-agent', args: ['-p', ctx.prompt, ...(seat.model ? ['--model', seat.model] : []), '--output-format', 'text', '--approve-mcps', ...extra], env, stdin: '', cwd: ctx.dir };
    case 'custom':
      if (!seat.command?.length) throw new Error(`${seat.name}: a custom seat needs "command"`);
      return { cmd: seat.command[0], args: [...seat.command.slice(1), ...extra], env: { ...env, VERGE_PROMPT: ctx.prompt }, stdin: ctx.prompt, cwd: ctx.dir };
    default:
      throw new Error(`${seat.name}: unknown cli "${(seat as SeatConfig).cli}" (codex, claude, gemini, qwen, copilot, cursor, custom)`);
  }
}

/** On Windows an npm-installed CLI is a .cmd shim, which can't be started without a shell (and a shell mangles
 *  quotes). Finds the shim's script and runs it with node instead; other commands are returned as they are. */
export function resolveCommand(cmd: string, args: string[]): { cmd: string; args: string[] } {
  if (process.platform !== 'win32' || /[\\/]/.test(cmd) || cmd === 'node') return { cmd, args };
  for (const dir of (process.env.PATH || '').split(path.delimiter)) {
    if (!dir) continue;
    for (const ext of ['.exe', '.com']) if (fs.existsSync(path.join(dir, cmd + ext))) return { cmd: path.join(dir, cmd + ext), args };
    const shim = path.join(dir, cmd + '.cmd');
    if (!fs.existsSync(shim)) continue;
    const m = /"%(?:~?dp0)%\\([^"]+\.(?:js|mjs|cjs))"/i.exec(fs.readFileSync(shim, 'utf8'));
    if (m) return { cmd: process.execPath, args: [path.join(dir, m[1]), ...args] };
  }
  return { cmd, args };
}
