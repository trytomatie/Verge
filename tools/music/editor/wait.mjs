// Claude's side of the song editor's feedback (feedback.json, written by the page).
//   node tools/music/editor/wait.mjs                      waits until feedback is open, prints it, exits
//   node tools/music/editor/wait.mjs set <id> working     the page shows "Claude is on it"
//   node tools/music/editor/wait.mjs set <id> done "what I changed"
import fs from 'node:fs';
import path from 'node:path';

const FEEDBACK = path.join(import.meta.dirname, 'feedback.json');
const read = () => { try { return JSON.parse(fs.readFileSync(FEEDBACK, 'utf8')); } catch { return []; } };
const [cmd, id, status, ...reply] = process.argv.slice(2);

if (cmd === 'set') {
  const all = read(), item = all.find(f => f.id === +id);
  if (!item) throw new Error(`no feedback ${id}`);
  item.status = status;
  if (reply.length) item.reply = reply.join(' ');
  fs.writeFileSync(FEEDBACK, JSON.stringify(all, null, 1) + '\n');
  console.log(`#${id} ${status}`);
} else {
  const open = () => read().filter(f => f.status === 'open');
  while (!open().length) await new Promise(r => setTimeout(r, 1000));
  for (const f of open()) console.log(JSON.stringify(f));
}
