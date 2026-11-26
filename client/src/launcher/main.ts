// The Windows app's launcher (desktop/main.ts opens it on start): pick a campaign (or make a new one), Start table.
// The server isn't running yet, so everything comes from the main process through window.verge (desktop/preload.ts).
// Served from the app files over the verge:// protocol, so the UI kit's /assets/ URLs work as in the game.
// The port and the campaigns / saves folders sit under "Advanced" (opened by itself after a port error).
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
type StartResult = { ok: true; url: string } | { ok: false; title: string; error: string; code?: 'port' };
type CreateResult = { ok: true; id: string } | { ok: false; error: string };
interface Bridge {
  info(): Promise<Info>;
  start(campaign: string, port: number, prepare: boolean): Promise<StartResult>;
  create(name: string): Promise<CreateResult>;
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

/** A folder path that wraps only after a \ or / (never in the middle of a folder name). */
function pathNodes(dir: string): Node[] {
  return dir.split(/(?<=[\\/])/).flatMap((part, i) => (i ? [document.createElement('wbr'), document.createTextNode(part)] : [document.createTextNode(part)]));
}

/** select: the campaign to pick (a new one just made); else the last one played. */
async function render(select?: string) {
  if (!bridge) {
    setLang(navigator.language.slice(0, 2));
    root.textContent = t('desk.launch.noApp');
    return;
  }
  const info = await bridge.info();
  setLang(info.lang);
  document.documentElement.lang = info.lang;
  let pick = select && info.campaigns.some(c => c.id === select) ? select : info.active;

  const page = el('div', 'lobby launcher');
  const card = el('div', 'win col lobby-card launcher-card');
  card.append(el('div', 'ttl launcher-title', 'Verge'), el('div', 'lobby-torch'));

  /* ---------------------------------------------------------------- campaigns */
  card.append(el('div', 'ttl', t('desk.launch.pick')));
  const listBox = el('div', 'launcher-listbox');
  const list = el('div', 'col scroll launcher-list');
  list.setAttribute('role', 'radiogroup');
  list.setAttribute('aria-label', t('desk.launch.pick'));
  const chips: HTMLButtonElement[] = [];
  const mark = () =>
    chips.forEach((x, i) => {
      const on = info.campaigns[i].id === pick;
      x.classList.toggle('on', on);
      x.setAttribute('aria-checked', String(on));
      x.tabIndex = on ? 0 : -1;
    });
  info.campaigns.forEach((c, i) => {
    const b = el('button', 'chip launcher-camp');
    b.setAttribute('role', 'radio');
    b.append(el('span', 'launcher-check'), el('span', 'launcher-name', c.name));
    b.onclick = () => ((pick = c.id), mark());
    b.ondblclick = () => void start();
    // arrow keys move the pick (a radio group)
    b.onkeydown = e => {
      const d = e.key === 'ArrowDown' || e.key === 'ArrowRight' ? 1 : e.key === 'ArrowUp' || e.key === 'ArrowLeft' ? -1 : 0;
      if (!d) return;
      e.preventDefault();
      const n = (i + d + chips.length) % chips.length;
      pick = info.campaigns[n].id;
      mark();
      chips[n].focus();
    };
    chips.push(b);
    list.append(b);
  });
  mark();
  // "more below": shown while the list scrolls and its end is out of sight
  const more = el('div', 'dim launcher-more-hint', t('setup.launch.scrollHint'));
  more.setAttribute('aria-hidden', 'true');
  const hint = () => {
    const hidden = list.scrollHeight - list.scrollTop - list.clientHeight > 4;
    listBox.classList.toggle('more', hidden);
  };
  list.onscroll = hint;
  listBox.append(list, more);
  if (info.campaigns.length) card.append(listBox);
  else card.append(el('div', 'dim launcher-empty', t('setup.launch.empty')));

  // New campaign: a name, Create; the store makes an empty campaign and the list comes back with it picked
  const newBtn = el('button', 'chip launcher-new', t('setup.launch.new'));
  newBtn.setAttribute('aria-expanded', 'false');
  const form = el('form', 'col launcher-newform');
  const nameIn = el('input', 'field');
  nameIn.maxLength = 60;
  nameIn.placeholder = t('setup.launch.namePh');
  nameIn.setAttribute('aria-label', t('setup.launch.name'));
  const make = el('button', 'btn gold', t('setup.launch.create'));
  make.type = 'submit';
  const cancel = el('button', 'btn', t('setup.launch.cancel'));
  cancel.type = 'button';
  const formErr = el('div', 'launcher-error');
  formErr.setAttribute('role', 'alert');
  const formRow = el('div', 'row launcher-newrow');
  formRow.append(nameIn, make);
  if (info.campaigns.length) formRow.append(cancel);
  form.append(el('label', 'ttl', t('setup.launch.name')), formRow, formErr);
  const showForm = (on: boolean) => {
    form.hidden = !on;
    newBtn.hidden = on;
    newBtn.setAttribute('aria-expanded', String(on));
    formErr.textContent = '';
    if (on) nameIn.focus();
  };
  newBtn.onclick = () => showForm(true);
  cancel.onclick = () => (showForm(false), newBtn.focus());
  form.onsubmit = async e => {
    e.preventDefault();
    const name = nameIn.value.trim();
    if (!name) return void (formErr.textContent = t('setup.launch.nameNeeded'));
    make.disabled = true;
    const r = await bridge.create(name).catch((err: Error) => ({ ok: false as const, error: String(err?.message || err) }));
    make.disabled = false;
    if (!r.ok) return void (formErr.textContent = r.error);
    await render(r.id);
  };
  card.append(newBtn, form);

  /* ------------------------------------------------------------------- start */
  const go = el('button', 'btn gold launcher-start', t('desk.launch.start'));
  const prep = el('button', 'btn launcher-prep', t('desk.launch.prepare'));
  go.disabled = prep.disabled = !info.campaigns.length;
  const buttons = el('div', 'row launcher-buttons');
  buttons.append(go, prep);
  const status = el('div', 'dim launcher-status');
  status.setAttribute('role', 'status');
  card.append(buttons, el('div', 'dim launcher-hint', t('desk.launch.prepareHint')), status);

  /* --------------------------------------------------- data folder, advanced */
  const folderRow = el('div', 'row wrap launcher-more');
  const folder = (key: string, what: 'campaigns' | 'saves' | 'data', into: HTMLElement) => {
    const b = el('button', 'chip', t(key));
    b.onclick = () => void bridge.open(what);
    into.append(b);
  };
  folder('desk.launch.dataFolder', 'data', folderRow);
  const quit = el('button', 'chip', t('desk.quit'));
  quit.onclick = () => void bridge.quit();
  folderRow.append(quit);
  const where = el('div', 'dim launcher-where');
  where.append(t('desk.launch.where', { dir: '' }), ...pathNodes(info.dataDir));
  card.append(folderRow, where);

  // Advanced: the port (saved to the settings file on Start, e.g. 8091 while another Verge holds 8090) and the folders
  const adv = el('details', 'launcher-adv');
  adv.append(el('summary', '', t('setup.launch.advanced')));
  const portRow = el('label', 'row launcher-port');
  const portIn = el('input', 'field');
  portIn.type = 'number';
  portIn.min = '1024';
  portIn.max = '65535';
  portIn.value = String(info.port);
  portRow.append(el('span', 'ttl', t('desk.launch.port')), portIn);
  const advFolders = el('div', 'row wrap launcher-more');
  folder('desk.campaignsFolder', 'campaigns', advFolders);
  folder('desk.savesFolder', 'saves', advFolders);
  adv.append(portRow, el('div', 'dim launcher-hint', t('setup.launch.portHint')), advFolders);
  card.append(adv);

  async function start(prepare = false) {
    if (go.disabled) return;
    go.disabled = prep.disabled = true;
    status.className = 'dim launcher-status';
    status.textContent = t(prepare ? 'desk.launch.preparing' : 'desk.launch.starting');
    const r = await bridge!.start(pick, Number(portIn.value), prepare).catch((e: Error) => ({ ok: false as const, title: t('desk.fail.title'), error: String(e?.message || e), code: undefined }));
    if (r.ok) return; // the main process opens the DM screen and closes this window
    go.disabled = prep.disabled = false;
    status.className = 'launcher-status launcher-error';
    status.replaceChildren(el('div', 'ttl', r.title), el('div', '', r.error));
    // the port is taken or not allowed: open Advanced at the Port field
    if (r.code === 'port') {
      adv.open = true;
      portIn.focus();
      portIn.select();
    }
  }
  go.onclick = () => void start();
  prep.onclick = () => void start(true);

  page.append(card);
  root.replaceChildren(page);
  showForm(!info.campaigns.length); // nothing to start yet: the name field right away
  if (info.campaigns.length) {
    chips[info.campaigns.findIndex(c => c.id === pick)]?.scrollIntoView({ block: 'nearest' });
    hint();
    if (select) chips[info.campaigns.findIndex(c => c.id === pick)]?.focus();
    else go.focus();
  }
}

void render();
