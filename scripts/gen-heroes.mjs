// Генерирует компактный список героев из пакета dotaconstants (резервные данные, если OpenDota недоступен)
import fs from 'node:fs';
const src = JSON.parse(fs.readFileSync(new URL('../node_modules/dotaconstants/build/heroes.json', import.meta.url)));
const out = Object.values(src).map(h => ({
  id: h.id,
  key: h.name.replace('npc_dota_hero_', ''),
  name: h.localized_name,
  attr: h.primary_attr,
  roles: h.roles,
  attack: h.attack_type,
  img: h.img.replace(/\?$/, ''),
})).sort((a, b) => a.name.localeCompare(b.name));
fs.writeFileSync(new URL('../src/data/heroes.json', import.meta.url), JSON.stringify(out));
// Тот же список для программы-помощника (draft-helper)
fs.writeFileSync(
  new URL('../draft-helper/heroes_list.json', import.meta.url),
  JSON.stringify(out.map(h => ({ id: h.id, key: h.key, name: h.name })).sort((a, b) => a.id - b.id)),
);
console.log('heroes:', out.length);
