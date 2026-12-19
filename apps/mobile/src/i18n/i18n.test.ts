import en from './en';
import kk from './kk';
import ru from './ru';

function keys(o: object, prefix = ''): string[] {
  return Object.entries(o).flatMap(([k, v]) => (typeof v === 'object' && v !== null ? keys(v, `${prefix}${k}.`) : [`${prefix}${k}`]));
}

describe('i18n resources', () => {
  it('ru, kk and en have identical keys', () => {
    expect(keys(en).sort()).toEqual(keys(ru).sort());
    expect(keys(kk).sort()).toEqual(keys(ru).sort());
  });
  it('kk is really translated (not a copy of ru) and keeps placeholders', () => {
    const val = (o: object, k: string) => k.split('.').reduce<any>((x, p) => x[p], o) as string;
    // Words that are spelled the same in Kazakh.
    const sameInKazakh = ['tabs.profile', 'profile.title', 'settings.account', 'games.skills.grammar', 'cinema.open'];
    const same = keys(ru).filter((k) => !sameInKazakh.includes(k) && val(ru, k) === val(kk, k) && /[а-яё]/i.test(val(ru, k)));
    expect(same).toEqual([]);
    for (const k of keys(ru)) {
      const ph = (s: string) => (s.match(/{{\w+}}/g) ?? []).sort();
      expect([k, ph(val(kk, k))]).toEqual([k, ph(val(ru, k))]);
    }
  });
  it('no empty strings', () => {
    for (const k of keys(ru)) expect(k.split('.').reduce<any>((o, p) => o[p], ru)).not.toBe('');
  });
  it('all 8 worlds and 6 stages are translated', () => {
    expect(Object.keys(ru.worlds)).toEqual(['NOVA', 'LEXORA', 'SONARA', 'VERBIA', 'DIALOGA', 'VIVORA', 'FLUENTA', 'OMNIA']);
    expect(Object.keys(ru.stages)).toEqual(['CUB', 'SCOUT', 'EXPLORER', 'VOYAGER', 'GUARDIAN', 'LEGEND']);
  });
});
