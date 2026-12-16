const aliases = {
  cs2: new Map([
    ['1w','1win'],['1wteam','1win'],['passionuaac','passionacademy'],['teamliquid', 'liquid'], ['bcg', 'bcgame'], ['fazeclan', 'faze'],
    ['donstuesports', 'donstu'], ['misaesports', 'misa'], ['dramaesports', 'drama'],
    ['havugaming', 'havu'], ['kuusamogg', 'kuusamo'], ['dendelecs','dendele'], ['pvision','parivision'],
    ['nip','ninjasinpyjamas'], ['gosh','bcgame'], ['firefluxesports','fireflux'],
    ['alkagaming','alka'], ['overtake','overtakesector'], ['exg2ares','g2ares'],
    ['teamspiritacademygreen','spiritacademygreen'], ['natusvincerejunior','navijunior'],
    ['leoteam','leo'], ['nicetry','nt'], ['weptxyloidmelancholy','wxm'],
    ['kaleidogaming','kaleido'], ['spectreesports','spectre'], ['oldboysfr','oldboys'],
    ['lunacyteam','lunacy'], ['nordicpartnersgaming','nordicpartners'], ['gremioesports','gremio'],
    ['infinitegaming','infinite'], ['teamnemesis','nemesis'],
    ['exastralesports','exastral'], ['oldboyspol','oldboyspl'], ['33team','33'], ['teamvoca','voca'], ['marbsorne','marsborne'],
    ['teamabyssal','abyssal'], ['pcificespor','wraithpcific'],
    ['innercircleesports','innercircle'], ['apogeeesports','apogee'], ['betclicapogeeesports','apogee'],
  ]),
  dota: new Map([['aurora','auroragaming'],['spiritacademy','teamspiritacademy'],
    ['innercirclexinsanity','innercircle'],['liquid','teamliquid']]),
};

const key = value => value.normalize('NFKD').toLowerCase().replace(/\p{Mark}/gu,'').replace(/[^\p{L}\p{N}]/gu,'');
export const teamKey = (game, value) => {
  const normalized = key(value);
  return aliases[game].get(normalized) ?? normalized;
};

export const sameTeams = (fixture,line) => {
  if (fixture.game !== line.game) return 0;
  const major=fixture.game==='cs2'&&[fixture,line].some(f=>/pgl major/i.test(f.tournament??'')&&
    (f.date??f.kickoff)>='2026-11-24'&&(f.date??f.kickoff)<'2026-12-14');
  const team = name => major&&/^the one$/i.test(name)?'1win':teamKey(fixture.game,name);
  if (team(fixture.a)===team(line.a) && team(fixture.b)===team(line.b)) return 1;
  if (team(fixture.a)===team(line.b) && team(fixture.b)===team(line.a)) return -1;
  return 0;
};
