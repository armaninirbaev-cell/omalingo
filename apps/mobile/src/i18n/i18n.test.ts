import en from './en';
import ru from './ru';

function keys(o: object, prefix = ''): string[] {
  return Object.entries(o).flatMap(([k, v]) => (typeof v === 'object' && v !== null ? keys(v, `${prefix}${k}.`) : [`${prefix}${k}`]));
}

describe('i18n resources', () => {
  it('ru and en have identical keys', () => {
    expect(keys(en).sort()).toEqual(keys(ru).sort());
  });
  it('no empty strings', () => {
    for (const k of keys(ru)) expect(k.split('.').reduce<any>((o, p) => o[p], ru)).not.toBe('');
  });
  it('all 8 worlds and 6 stages are translated', () => {
    expect(Object.keys(ru.worlds)).toEqual(['NOVA', 'LEXORA', 'SONARA', 'VERBIA', 'DIALOGA', 'VIVORA', 'FLUENTA', 'OMNIA']);
    expect(Object.keys(ru.stages)).toEqual(['CUB', 'SCOUT', 'EXPLORER', 'VOYAGER', 'GUARDIAN', 'LEGEND']);
  });
});
