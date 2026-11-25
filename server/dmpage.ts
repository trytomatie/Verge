// The page /dm shows without the right key (none, a wrong one, or too many tries): what the DM link is and where
// it comes from, in the browser's language (Accept-Language: English or German). Plain HTML with inline styles in
// the game's colours (no script, nothing from the table: no key, no campaign, no names).
import { tr, type Lang } from '../shared/i18n/index.ts';

/** The first language the browser asks for that Verge has (German or English), else English. */
export function pageLang(acceptLanguage: string | undefined): Lang {
  for (const part of String(acceptLanguage || '').split(',')) {
    const l = part.trim().slice(0, 2).toLowerCase();
    if (l === 'de' || l === 'en') return l;
  }
  return 'en';
}

const esc = (s: string) => s.replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);

/** why: 'missing' (no key in the link), 'wrong' (a key that doesn't fit), 'blocked' (too many wrong tries). */
export function dmKeyPage(lang: Lang, why: 'missing' | 'wrong' | 'blocked'): string {
  const t = (k: string) => esc(tr(lang, k));
  const steps = ['dmpage.app', 'dmpage.terminal', 'dmpage.config'].map(k => `<li>${t(k)}</li>`).join('');
  return `<!doctype html>
<html lang="${lang}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex"><title>${t('dmpage.title')}</title>
<style>
  body { margin: 0; min-height: 100vh; display: grid; place-items: center; padding: 16px; box-sizing: border-box; background: #0c0b0f; color: #efe6d2;
    font: 16px/1.5 ui-monospace, 'Cascadia Mono', Consolas, monospace; }
  main { max-width: 560px; background: #221c2b; border: 2px solid #9b7a3c; box-shadow: 0 0 0 2px #0c0b0f, 0 0 24px rgba(242, 192, 88, .15); padding: 20px 22px; }
  h1 { color: #f2c058; font-size: 20px; margin: 0 0 8px; }
  p, li { color: #d8cdb6; } .dim { color: #b0a48c; } ol { padding-left: 20px; } a { color: #f2c058; }
  code { color: #efe6d2; background: #0c0b0f; padding: 0 4px; }
</style></head>
<body><main>
<h1>${t(`dmpage.${why}`)}</h1>
<p>${t('dmpage.what')}</p>
<ol>${steps}</ol>
<p class="dim">${t('dmpage.players')} <a href="/">${t('dmpage.playerLogin')}</a></p>
</main></body></html>`;
}
