import { $, $$, esc, h, type Screen, type UI } from './dom';

// Every module's CREDITS.md, whether it sits beside the code or in its dev folder.
const FILES = import.meta.glob<string>(['/src/**/CREDITS.md', '/dev/*/CREDITS.md'], { query: '?raw', import: 'default', eager: true });

const SECTIONS: [string, string][] = [
  ['world', 'San Francisco'], ['monsters', 'Creatures'], ['bosses', 'Bosses'], ['hero', 'Hero'], ['city', 'City life'],
  ['missions', 'Story'], ['landmarks', 'Downtown landmarks'], ['landmarks2', 'Bridges'], ['landmarks3', 'Landmarks'],
  ['nature', 'Vegetation'], ['destruction', 'Destruction'], ['detail', 'Facade detail'], ['citylight', 'City lighting'],
  ['powers/a', 'Strength and Flight'], ['powers/b', 'Telekinesis and Gravity'], ['powers/c', 'Fire Control'],
  ['powers/d', 'Speed and Earth'], ['powers/e', 'Shadow and Energy'], ['powers/f', 'Lightning and Radiation'],
  ['powers/g', 'Ice Control'], ['audio', 'Audio'], ['render', 'Engine'], ['ui', 'Interface'],
];

interface Section { id: string; title: string; body: string }

const link = (url: string, label: string) => `<a href="${url}" target="_blank" rel="noopener noreferrer">${label}</a>`;

/** Inline markdown. Input is escaped first and only http(s) links survive. */
function inline(src: string): string {
  const kept: string[] = [];
  const keep = (html: string) => `\u0000${kept.push(html) - 1}\u0000`;
  let s = esc(src);
  s = s.replace(/`([^`]+)`/g, (_, c) => keep(`<code>${c}</code>`));
  s = s.replace(/\[([^\]]+)\]\((https?:\/\/(?:[^\s()]|\([^\s()]*\))+)\)/g, (_, t, u) => keep(link(u, t)));
  s = s.replace(/&#60;(https?:\/\/\S+?)&#62;/g, (_, u) => keep(link(u, u)));
  s = s.replace(/https?:\/\/[^\s<>()]+[^\s<>().,;:]/g, (u) => keep(link(u, u)));
  s = s.replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>').replace(/(^|[\s(])\*([^*\s][^*]*)\*/g, '$1<i>$2</i>');
  for (let i = 0; i < 2; i++) s = s.replace(/\u0000(\d+)\u0000/g, (_, n) => kept[Number(n)]);
  return s;
}

function render(md: string): string {
  const lines = md.replace(/\r/g, '').split('\n');
  const out: string[] = [];
  let para: string[] = [], list: string[] = [];
  const flush = () => {
    if (para.length) out.push(`<p>${inline(para.join(' '))}</p>`);
    if (list.length) out.push(`<ul>${list.map((l) => `<li>${inline(l)}</li>`).join('')}</ul>`);
    para = []; list = [];
  };
  const cells = (l: string) => l.trim().replace(/^\||\|$/g, '').split('|').map((c) => inline(c.trim()));
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    let m: RegExpMatchArray | null;
    if (l.trim().startsWith('```')) {
      flush();
      const code: string[] = [];
      while (++i < lines.length && !lines[i].trim().startsWith('```')) code.push(lines[i]);
      const text = code.join('\n').trim();
      const owner = code.find((c) => /copyright|\(c\)|©/i.test(c))?.trim();
      out.push(`<details><summary>${esc(code[0]?.trim() || 'License')}${owner && owner !== code[0]?.trim() ? ` · ${esc(owner)}` : ''}</summary><pre>${esc(text)}</pre></details>`);
    } else if ((m = l.match(/^(#{1,6})\s+(.*)/))) {
      flush();
      if (m[1].length > 1) out.push(`<h4>${inline(m[2])}</h4>`);
    } else if (l.trim().startsWith('|') && /^\s*\|?[\s:|-]+\|?\s*$/.test(lines[i + 1] ?? '') && lines[i + 1].includes('-')) {
      flush();
      const head = cells(l).map((c) => `<th>${c}</th>`).join('');
      const rows: string[] = [];
      i++;
      while (lines[i + 1]?.trim().startsWith('|')) rows.push(`<tr>${cells(lines[++i]).map((c) => `<td>${c}</td>`).join('')}</tr>`);
      out.push(`<table><thead><tr>${head}</tr></thead><tbody>${rows.join('')}</tbody></table>`);
    } else if ((m = l.match(/^\s*(?:[-*+]|\d+\.)\s+(.*)/))) {
      if (para.length) flush();
      list.push(m[1].replace(/^`public\/[^`]+`:\s*/, ''));
    } else if (!l.trim() || /^-{3,}\s*$/.test(l)) flush();
    else if (list.length) list[list.length - 1] += ' ' + l.trim();
    else para.push(l.trim());
  }
  flush();
  return out.join('');
}

/** Drop sections that only credit test harness assets. */
function shipped(md: string) {
  return md.split(/^(?=## )/m).filter((part) => !/^## .*(harness|dev)[- ]only/i.test(part)).join('');
}

function collect(ui: UI): Section[] {
  const byId = new Map<string, string>();
  for (const [path, md] of Object.entries(FILES)) {
    if (/^#.*harness/i.test(md.trimStart()) || /used only by the test harness/i.test(md.slice(0, 200))) continue;
    const id = path.replace(/^\/(src|dev)\//, '').replace(/\/CREDITS\.md$/, '').replace(/^powers-/, 'powers/');
    byId.set(id, (byId.get(id) ?? '') + '\n\n' + shipped(md));
  }
  const live = ui.ctx.world?.credits ?? [];
  const known = byId.get('world') ?? '';
  const extra = live.filter((c) => c?.name && !known.includes(c.name));
  if (extra.length) byId.set('world', `${known}\n\n## Data sources\n\n${extra.map((c) => `- **${c.name}**. ${c.license}. ${c.url ?? ''}`).join('\n')}`);
  const ids = [...SECTIONS.map(([id]) => id).filter((id) => byId.has(id)), ...[...byId.keys()].filter((id) => !SECTIONS.some(([s]) => s === id))];
  return ids.map((id) => {
    const md = byId.get(id)!;
    const title = SECTIONS.find(([s]) => s === id)?.[1] ?? md.match(/^#\s+(.*)/m)?.[1] ?? id;
    return { id, title, body: render(md) };
  });
}

export class Credits implements Screen {
  el: HTMLElement;
  private sections: Section[] | null = null;
  constructor(private ui: UI) {
    this.el = h('div', 'screen credits');
    this.el.addEventListener('click', (e) => {
      const t = (e.target as HTMLElement).closest<HTMLElement>('[data-c]');
      if (t) { ui.sfx('ui.click'); this.select(t.dataset.c!); }
    });
  }
  show() {
    if (!this.sections) {
      this.sections = collect(this.ui);
      this.el.innerHTML = `<div class="c-nav">${this.sections.map((s) => `<button data-c="${esc(s.id)}">${esc(s.title)}</button>`).join('')}</div><article></article>`;
      if (this.sections[0]) this.select(this.sections[0].id);
    }
  }
  private select(id: string) {
    const s = this.sections?.find((x) => x.id === id);
    if (!s) return;
    $$<HTMLElement>(this.el, '[data-c]').forEach((b) => b.classList.toggle('on', b.dataset.c === id));
    const a = $(this.el, 'article');
    a.innerHTML = `<h2>${esc(s.title)}</h2>${s.body}`;
    a.scrollTop = 0;
  }
}
