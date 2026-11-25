// The Windows app's launcher (desktop/main.ts opens it on start): pick a campaign, Start table. The server
// isn't running yet, so everything comes from the main process through window.verge (desktop/preload.ts).
// Served from the app files over the verge:// protocol, so the UI kit's /assets/ URLs work as in the game.
import '../theme.css';
import './launcher.css';
import { setLang, t } from '../../../shared/i18n/index.ts';

interface Info {
  lang: string;
  campaigns: { id: string; name: string }[];
  active: string;
  port: number;
  mode: 'off' | 'prep' | 'live';
  dataDir: string;
  configFile: string;
}
type StartResult = { ok: true; url: string } | { ok: false; title: string; error: string };
interface Bridge {
  info(): Promise<Info>;
  start(campaign: string, port: number, prepare: boolean): Promise<StartResult>;
  open(what: 'campaigns' | 'saves' | 'data'): Promise<void>;
  quit(): Promise<void>;
}

const bridge = (window as unknown as { verge?: Bridge }).verge;
const root = document.getElementById('root')!;

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', text = ''): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text) e.textContent = text;
  return e;
}

async function render() {
  if (!bridge) {
    setLang(navigator.language.slice(0, 2));
    root.textContent = t('desk.launch.noApp');
    return;
  }
  const info = await bridge.info();
  setLang(info.lang);
  document.documentElement.lang = info.lang;
  let pick = info.active;

  const page = el('div', 'lobby launcher');
  const card = el('div', 'win col lobby-card launcher-card');
  card.append(el('div', 'ttl launcher-title', 'Verge'), el('div', 'lobby-torch'));

  card.append(el('div', 'ttl', t('desk.launch.pick')));
  const list = el('div', 'col scroll launcher-list');
  list.setAttribute('role', 'radiogroup');
  const chips: HTMLButtonElement[] = [];
  for (const c of info.campaigns) {
    const b = el('button', 'chip', c.name);
    b.setAttribute('role', 'radio');
    b.title = c.id;
    const mark = () => chips.forEach((x, i) => (x.classList.toggle('on', info.campaigns[i].id === pick), x.setAttribute('aria-checked', String(info.campaigns[i].id === pick))));
    b.onclick = () => ((pick = c.id), mark());
    b.ondblclick = () => void start();
    chips.push(b);
    list.append(b);
    mark();
  }
  if (!info.campaigns.length) list.append(el('div', 'dim', t('desk.launch.none')));
  card.append(list);

  // the port (saved to verge.config.json on Start), e.g. 8091 while another Verge holds 8090
  const portRow = el('label', 'row launcher-port');
  const portIn = el('input', 'field');
  portIn.type = 'number';
  portIn.min = '1024';
  portIn.max = '65535';
  portIn.value = String(info.port);
  portRow.append(el('span', 'ttl', t('desk.launch.port')), portIn);
  card.append(portRow);

  const go = el('button', 'btn gold launcher-start', t('desk.launch.start'));
  const prep = el('button', 'btn launcher-prep', t('desk.launch.prepare'));
  go.disabled = prep.disabled = !info.campaigns.length;
  const buttons = el('div', 'row launcher-buttons');
  buttons.append(go, prep);
  const status = el('div', 'dim launcher-status');
  status.setAttribute('role', 'status');
  card.append(buttons, el('div', 'dim launcher-hint', t('desk.launch.prepareHint')), status);

  const more = el('div', 'row wrap launcher-more');
  const folder = (key: string, what: 'campaigns' | 'saves' | 'data') => {
    const b = el('button', 'chip', t(key));
    b.onclick = () => void bridge.open(what);
    more.append(b);
  };
  folder('desk.campaignsFolder', 'campaigns');
  folder('desk.savesFolder', 'saves');
  folder('desk.launch.dataFolder', 'data');
  const quit = el('button', 'chip', t('desk.quit'));
  quit.onclick = () => void bridge.quit();
  more.append(quit);
  card.append(more, el('div', 'dim launcher-where', t('desk.launch.where', { dir: info.dataDir })));

  async function start(prepare = false) {
    if (go.disabled) return;
    go.disabled = prep.disabled = true;
    status.className = 'dim launcher-status';
    status.textContent = t(prepare ? 'desk.launch.preparing' : 'desk.launch.starting');
    const r = await bridge!.start(pick, Number(portIn.value), prepare).catch((e: Error) => ({ ok: false as const, title: t('desk.fail.title'), error: String(e?.message || e) }));
    if (r.ok) return; // the main process opens the DM screen and closes this window
    go.disabled = prep.disabled = false;
    status.className = 'launcher-status launcher-error';
    status.replaceChildren(el('div', 'ttl', r.title), el('div', '', r.error));
  }
  go.onclick = () => void start();
  prep.onclick = () => void start(true);

  page.append(card);
  root.replaceChildren(page);
  go.focus();
}

void render();
