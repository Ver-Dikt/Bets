const aliases = {
  cs2: new Map([
    ['teamliquid', 'liquid'], ['bcg', 'bcgame'], ['fazeclan', 'faze'],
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
    ['apogeeesports','apogee'], ['betclicapogeeesports','apogee'],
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
  const team = name => teamKey(fixture.game,name);
  if (team(fixture.a)===team(line.a) && team(fixture.b)===team(line.b)) return 1;
  if (team(fixture.a)===team(line.b) && team(fixture.b)===team(line.a)) return -1;
  return 0;
};
