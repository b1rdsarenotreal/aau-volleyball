// Logic tests: run with `node tests/logic.test.mjs`
import assert from 'node:assert/strict';
import { ALIGNMENT, newLeague, currentSeason, simGames, startNextSeason, beginOffseason, draftWarnings, applyResult, estimateHE, migrateLeague, addConference, rebuildSchedule, weekName } from '../js/league.js';
import { simulateGame, winProbability, simulatedWinRate, ovr } from '../js/sim.js';
import { DAY_ORDER, generateSchedule, confRounds, confSeriesCounts, eventSizes, confTarget, DEFAULT_REG_WEEKS } from '../js/schedule.js';
import { records, rpi, confStandings, isFinal, winnerOf, INDEPENDENT } from '../js/standings.js';
import { regionalSeed, gameVenue, postseasonFinish, postseasonDetail, mcwsPlaces, wsTeams, ncaaProblems, fieldSize, DEFAULT_NCAA, confirmField, setConfHost } from '../js/postseason.js';
import { recordBook } from '../js/records.js';
import { readAauLogos, applyAauLogos } from '../js/logo-import.js';
import { seedTeams, splitOvr, COACHES, CONFERENCES } from '../js/data.js';
import { existsSync } from 'node:fs';
import { rng } from '../js/util.js';

const t0 = Date.now();
let n = 0;
const check = (name, fn) => { fn(); n++; };

check('72 AAU volleyball programs in the commissioner\'s conferences', () => {
  const teams = seedTeams();
  assert.equal(Object.keys(teams).length, 72);
  const count = {};
  for (const t of Object.values(teams)) count[t.conference] = (count[t.conference] || 0) + 1;
  assert.deepEqual(count, { 'Big Ten': 11, 'Coastal Atlantic Conference': 9, 'Pacific-10 Conference': 10, 'Metro Conference': 8, 'Southwest Conference': 8, 'Ivy League': 8, 'UC Athletic Association': 7, 'University Athletic Association': 11 });
  for (const c of Object.keys(CONFERENCES)) assert.ok((/^https:\/\//.test(CONFERENCES[c].logo) || existsSync(new URL(`../${CONFERENCES[c].logo}`, import.meta.url))), `${c} logo`);
  assert.ok(Object.values(teams).every(t => t.stadium && t.city && t.color && t.mascot), 'every team has an arena, city, colors and mascot');
  assert.equal(Object.keys(COACHES).length, 72);
  assert.ok(Object.values(teams).every(t => t.coach === COACHES[t.school]));
  assert.equal(new Set(Object.values(COACHES)).size, 72, 'every coach is a different person');
  // The OVR split keeps the overall rating.
  for (const t of Object.values(teams)) assert.ok(Math.abs(ovr(t) - (t.off * 0.4 + t.pit * 0.3 + t.def * 0.3)) < 1);
  const s = splitOvr('Texas', 90);
  assert.ok(Math.abs(0.4 * s.off + 0.3 * s.pit + 0.3 * s.def - 90) <= 0.5);
});

check('an unstarted saved dynasty picks up the commissioner\'s conferences', () => {
  const L = newLeague(), s0 = currentSeason(L);
  // An older save: the old conferences, Boston University, a missing team.
  delete L.alignment;
  L.conferences.SEC = { abbr: 'SEC', color: '#1F4A8C' }; L.conferences.ACC = { abbr: 'ACC', color: '#013CA6' };
  s0.teams.Texas.conference = 'SEC'; s0.teams.Stanford.conference = 'ACC';
  s0.teams['Boston University'] = { ...s0.teams.Harvard, school: 'Boston University', conference: 'ACC' };
  delete s0.teams.Caltech;
  migrateLeague(L);
  assert.equal(L.alignment, ALIGNMENT);
  assert.equal(s0.teams.Texas.conference, 'Southwest Conference');
  assert.equal(s0.teams.Stanford.conference, 'Pacific-10 Conference');
  assert.ok(!s0.teams['Boston University'] && s0.teams.Caltech?.coachId);
  assert.ok(!L.conferences.SEC && !L.conferences.ACC && L.conferences['Metro Conference'].logo);
  assert.ok(s0.games.every(g => g.home !== 'Boston University' && g.away !== 'Boston University'));
  // Not once matches are played.
  const L2 = newLeague(); delete L2.alignment; const s2 = currentSeason(L2);
  simGames(s2, g => g.week === 1, { max: 1 });
  s2.teams.Texas.conference = 'Big Ten'; migrateLeague(L2);
  assert.equal(s2.teams.Texas.conference, 'Big Ten');
});

check('men\'s: a separate league of 14, two conferences of 7, a 6-team field', () => {
  const M = newLeague({ side: 'men' }), ms = currentSeason(M);
  assert.equal(M.side, 'men');
  assert.equal(M.name, "AAU Men's Volleyball");
  assert.equal(Object.keys(ms.teams).length, 14);
  const count = {};
  for (const t of Object.values(ms.teams)) count[t.conference] = (count[t.conference] || 0) + 1;
  assert.deepEqual(count, { 'Pacific Volleyball Federation': 7, 'Eastern Volleyball Association': 7 });
  assert.ok(Object.keys(M.conferences).every(c => c === 'Independent' || existsSync(new URL(`../${M.conferences[c].logo}`, import.meta.url))));
  assert.equal(ms.teams.Stanford.stadium, 'Burnham Pavilion');
  assert.equal(M.coaches[ms.teams['Penn State'].coachId].name, 'Colin McMillan');
  assert.equal(ms.teams['UC Santa Cruz'].coachId, null, 'unconfirmed coach: open job');
  // Schedule: 12 conference matches (everyone home and away), half at home, no doubleheaders.
  const mreg = ms.games.filter(g => g.type === 'regular');
  const c = {}, h = {}, tot = {}, day = new Set();
  for (const g of mreg) for (const t of [g.home, g.away]) { tot[t] = (tot[t] || 0) + 1; const k = `${t}|${g.week}|${g.day}`; assert.ok(!day.has(k), k); day.add(k); }
  for (const g of mreg.filter(g => g.confGame)) { c[g.home] = (c[g.home] || 0) + 1; c[g.away] = (c[g.away] || 0) + 1; h[g.home] = (h[g.home] || 0) + 1; }
  for (const t of Object.keys(ms.teams)) { assert.equal(c[t], 12); assert.equal(h[t], 6); assert.equal(tot[t], 20, `${t} ${tot[t]}`); }
  // Non-conference: four weekends before conference play, two matches each,
  // at an invitational (2 + 2 teams from the two conferences) or a two-match
  // series at one team's home. Conference rivals only meet in conference.
  assert.equal(ms.settings.nonConf, 'mixed');
  const nc = mreg.filter(g => !g.confGame);
  for (const g of nc) assert.notEqual(ms.teams[g.home].conference, ms.teams[g.away].conference);
  assert.ok(Math.max(...nc.map(g => g.week)) < Math.min(...mreg.filter(g => g.confGame).map(g => g.week)));
  assert.deepEqual([...new Set(nc.map(g => g.week))].sort(), [1, 2, 3, 4]);
  const evs = {};
  for (const g of nc.filter(g => g.tourney)) (evs[g.tourney] ||= []).push(g);
  assert.ok(Object.keys(evs).length >= 4, 'invitationals every week');
  for (const gs of Object.values(evs)) {
    const ts = new Set(gs.flatMap(g => [g.home, g.away]));
    assert.equal(ts.size, 4); assert.equal(gs.length, 4);
    assert.deepEqual([...new Set(gs.map(g => g.day))].sort(), ['Fri', 'Sat']);
  }
  for (const w of [1, 2, 3, 4]) {
    const series = nc.filter(g => g.week === w && !g.tourney), pairs = {};
    for (const g of series) (pairs[[g.home, g.away].join()] ||= []).push(g.day);
    for (const days of Object.values(pairs)) assert.deepEqual(days.sort(), ['Fri', 'Sat'], 'a series: the same home team Friday and Saturday');
    assert.equal(new Set(nc.filter(g => g.week === w).flatMap(g => [g.home, g.away])).size, 14, `everyone plays in week ${w}`);
  }
  // "Everyone once" is still a setting.
  const O = newLeague({ side: 'men' }), os = currentSeason(O);
  os.settings.nonConf = 'once'; rebuildSchedule(os, null);
  const onc = os.games.filter(g => g.type === 'regular' && !g.confGame);
  assert.equal(new Set(onc.map(g => [g.home, g.away].sort().join())).size, 49);
  assert.equal(onc.length, 49);
  assert.equal(ms.settings.mcwsName, 'AAU National Tournament');
  // Spring sport: the season starts in week 1 and is only as long as it needs.
  assert.equal(Math.min(...mreg.map(g => g.week)), 1);
  assert.equal(ms.regWeeks, Math.max(...mreg.map(g => g.week)));
  // Postseason: 6 teams at one site, seeds 1 and 2 wait; 3 v 6 and 4 v 5 first.
  simGames(ms, undefined, { autoLock: true });
  assert.equal(ms.phase, 'complete');
  assert.equal(ms.post.field.length, 6);
  for (let w = 1; w <= ms.regWeeks; w++) assert.ok(ms.polls[w], `men's poll after week ${w}`);
  assert.deepEqual(ms.post.regionals, []);
  const seed = t => ms.post.field.find(f => f.team === t).seed;
  const first = ms.games.filter(g => g.type === 'mcws' && g.node.startsWith('R1-'));
  assert.deepEqual(first.map(g => seed(g.home) + seed(g.away)).sort(), [9, 9]);
  assert.ok(first.every(g => ![1, 2].includes(seed(g.home)) && ![1, 2].includes(seed(g.away))));
  assert.equal(postseasonFinish(ms, ms.post.champion), 'National champion');
  // On to the next season with 14 teams (a 6-team field needs only 6).
  beginOffseason(M);
  assert.ok(!draftWarnings(M).some(w => /needs at least/.test(w)));
  startNextSeason(M);
  assert.equal(M.currentYear, 2031);
  assert.equal(Object.keys(currentSeason(M).teams).length, 14);
  // The women's league is untouched by the men's.
  assert.equal(Object.keys(currentSeason(newLeague()).teams).length, 72);
});

check('nobody leaves an invitational mid-weekend to play elsewhere', () => {
  const O = { Mon: 0, Tue: 1, Wed: 2, Thu: 3, Fri: 4, Sat: 5, Sun: 6 };
  for (const side of ['women', 'men']) for (let y = 0; y < 12; y++) {
    const s = currentSeason(newLeague({ side }));
    const games = generateSchedule(s, 500 + y), by = {};
    for (const g of games) for (const t of [g.home, g.away]) (by[`${t}|${g.week}`] ||= []).push(g);
    for (const [k, list] of Object.entries(by)) {
      const ev = list.filter(g => g.tourney);
      if (!ev.length) continue;
      const lo = Math.min(...ev.map(g => O[g.day])), hi = Math.max(...ev.map(g => O[g.day]));
      for (const g of list) assert.ok(g.tourney || !(O[g.day] > lo && O[g.day] < hi), `${side} ${k}: ${g.away} at ${g.home} on ${g.day} in the middle of ${ev[0].label}`);
    }
  }
});

check('men\'s saves switch to invitationals or series', () => {
  const M = newLeague({ side: 'men' }), ms = currentSeason(M);
  ms.settings.nonConf = 'once'; rebuildSchedule(ms, null); delete M.nonConfVersion;
  migrateLeague(M);
  assert.equal(ms.settings.nonConf, 'mixed');
  assert.ok(ms.games.some(g => g.tourney), 'an unstarted season gets the new schedule');
  migrateLeague(M);
  ms.settings.nonConf = 'once'; migrateLeague(M);
  assert.equal(ms.settings.nonConf, 'once', 'once switched, the commissioner can pick "everyone once" again');
  const W = newLeague(); delete W.nonConfVersion; migrateLeague(W);
  assert.notEqual(currentSeason(W).settings.nonConf, 'mixed', 'the women\'s league is untouched');
});

check('logos from the AAU Dynasty', () => {
  const L = newLeague(), s0 = currentSeason(L);
  assert.ok(s0.teams.Caltech.logoOverride.includes('Caltech_beavers'), 'new dynasties start with the AAU Dynasty logos');
  assert.ok(currentSeason(newLeague({ side: 'men' })).teams.Toronto.logoOverride.includes('Varsity_Blues'));
  // An older save picks them up, but keeps a logo the commissioner set.
  delete L.logoSet; s0.teams.Caltech.logoOverride = null; s0.teams.NYU.logoOverride = 'https://example.com/mine.png';
  migrateLeague(L);
  assert.ok(s0.teams.Caltech.logoOverride.includes('Caltech_beavers'));
  assert.equal(s0.teams.NYU.logoOverride, 'https://example.com/mine.png');
  // A newer AAU Dynasty backup: its school and conference logos win.
  const backup = { schools: [{ id: 'tex', name: 'University of Texas at Austin', short: 'Texas', logo: 'data:image/png;base64,AAAA' }, { id: 'x', name: 'Nowhere U', short: 'Nowhere', logo: 'https://e.com/n.png' }, { id: 'yale', short: 'Yale' }],
    conferences: { c1: { name: 'Ivy League', logo: 'https://e.com/ivy.png' } } };
  const found = readAauLogos(backup);
  assert.deepEqual(Object.keys(found.schools).sort(), ['Nowhere', 'Nowhere U', 'Texas', 'University of Texas at Austin']);
  const got = applyAauLogos(L, found);
  assert.deepEqual(got, { teams: ['Texas'], conferences: ['Ivy League'] });
  assert.equal(s0.teams.Texas.logoOverride, 'data:image/png;base64,AAAA');
  assert.equal(L.conferences['Ivy League'].logo, 'https://e.com/ivy.png');
  assert.throws(() => readAauLogos({ seasons: {} }));
});

check('a men\'s save that started in week 3 moves up to week 1 and gets its polls', () => {
  const M = newLeague({ side: 'men' }), ms = currentSeason(M);
  for (const g of ms.games) g.week += 2;
  ms.regWeeks += 2;
  simGames(ms, g => g.type === 'regular' && g.week === 3);
  assert.ok(ms.polls[3], 'empty weeks 1 and 2 no longer hold up the polls');
  migrateLeague(M);
  assert.equal(Math.min(...ms.games.map(g => g.week)), 1);
  assert.ok(ms.polls[1] && !ms.polls[3], 'the poll moved with its week');
  simGames(ms, g => g.type === 'regular' && g.week === 2);
  assert.ok(ms.polls[2], 'week 2 poll after the move');
});

check('matches are legal best-of-five volleyball', () => {
  const r = rng(3);
  for (let i = 0; i < 2000; i++) {
    const h = { off: 50 + r() * 45, pit: 50 + r() * 45, def: 50 + r() * 45 }, a = { off: 50 + r() * 45, pit: 50 + r() * 45, def: 50 + r() * 45 };
    const g = simulateGame(h, a, {}, { seed: i });
    assert.ok(g.homeLine.length >= 3 && g.homeLine.length <= 5);
    assert.equal(Math.max(g.home.R, g.away.R), 3);
    let hw = 0, aw = 0;
    g.homeLine.forEach((x, k) => {
      const y = g.awayLine[k], to = k === 4 ? 15 : 25, hi = Math.max(x, y), lo = Math.min(x, y);
      assert.ok(hi >= to && hi - lo >= 2 && (hi === to || hi - lo === 2), `set ${k + 1}: ${x}-${y}`);
      x > y ? hw++ : aw++;
      if (k < g.homeLine.length - 1) assert.ok(hw < 3 && aw < 3, 'no sets after the match is decided');
    });
    assert.equal(hw, g.home.R); assert.equal(aw, g.away.R);
    assert.ok(g.home.H > 0 && g.home.E >= 0);
  }
});

check('win chances match the simulator', () => {
  for (const gap of [0, 10, 20]) {
    const H = { off: 70 + gap / 2, pit: 70 + gap / 2, def: 70 + gap / 2 }, A = { off: 70 - gap / 2, pit: 70 - gap / 2, def: 70 - gap / 2 };
    const sim = simulatedWinRate(H, A, { neutral: true }, {}, 1500), est = winProbability(H, A, { neutral: true });
    assert.ok(Math.abs(sim - est) < 0.05, `gap ${gap}: sim ${sim} vs formula ${est}`);
  }
  assert.ok(winProbability({ off: 70, pit: 70, def: 70 }, { off: 70, pit: 70, def: 70 }, {}) > 0.5, 'home court helps');
});

check('hand-entered scores get kills and errors', () => {
  const L = newLeague(), s = currentSeason(L);
  const g = s.games[0];
  const e = estimateHE(s, g, [25, 23, 25, 25], [20, 25, 18, 21]);
  assert.ok(e.home.H > 40 && e.away.H > 30 && e.home.E > 0);
});

const league = newLeague();
const s = currentSeason(league);
const reg = s.games.filter(g => g.type === 'regular');

check('schedule: invitationals, then conference play two matches a week', () => {
  assert.equal(s.regWeeks, DEFAULT_REG_WEEKS);
  assert.ok(reg.every(g => g.week >= 1 && g.week <= s.regWeeks));
  // Conference rivals only meet in conference play.
  assert.ok(reg.every(g => g.confGame || s.teams[g.home].conference !== s.teams[g.away].conference || s.teams[g.home].conference === INDEPENDENT));
  // Nobody plays twice in one slot.
  const slot = new Set();
  for (const g of reg) for (const t of [g.home, g.away]) { const k = `${t}|${g.week}|${g.day}|${g.order}`; assert.ok(!slot.has(k), k); slot.add(k); }
  // Invitationals: weekend round robins, never two teams from one conference.
  const events = {};
  for (const g of reg.filter(g => g.tourney)) (events[g.tourney] ||= new Set()).add(g.home).add(g.away);
  assert.ok(Object.keys(events).length > 40);
  for (const teams of Object.values(events)) {
    const confs = [...teams].map(t => s.teams[t].conference).filter(c => c !== INDEPENDENT);
    assert.equal(new Set(confs).size, confs.length, 'no conference rivals in one invitational');
    assert.ok(teams.size >= 3 && teams.size <= 4);
  }
  assert.ok(reg.filter(g => g.week === 1).every(g => !g.confGame), 'week 1 is non-conference');
  // A team with conference play in a week plays only conference matches that
  // week: one match if it has a bye in the other slot, no filler.
  const confWeek = new Set(reg.filter(g => g.confGame).flatMap(g => [`${g.home}|${g.week}`, `${g.away}|${g.week}`]));
  const filler = reg.filter(g => !g.confGame && (confWeek.has(`${g.home}|${g.week}`) || confWeek.has(`${g.away}|${g.week}`)));
  assert.equal(filler.length, 0, `no non-conference filler for teams with a conference match that week (${filler.length})`);
  const perWeek = {};
  for (const g of reg) for (const t of [g.home, g.away]) perWeek[`${t}|${g.week}`] = (perWeek[`${t}|${g.week}`] || 0) + 1;
  const ones = [...confWeek].filter(k => perWeek[k] === 1).length;
  console.log(`women's conference weeks with a single match: ${ones}`);
  // Every member of a conference plays the same number of conference matches.
  const conf = {};
  for (const g of reg.filter(g => g.confGame)) for (const t of [g.home, g.away]) conf[t] = (conf[t] || 0) + 1;
  for (const c of Object.keys(league.conferences).filter(c => c !== INDEPENDENT)) {
    const counts = Object.values(s.teams).filter(t => t.conference === c).map(t => conf[t.school]);
    assert.equal(new Set(counts).size, 1, `${c}: ${counts}`);
  }
  assert.equal(conf.Texas, 14); // 8-team Southwest: everyone home and away
  assert.equal(conf.Duke, 16); // 9-team Coastal
  assert.equal(conf['UC Davis'], 12); // 7-team UCAA
  assert.equal(conf.Harvard, 14); // 8-team Ivy: everyone home and away
  assert.equal(conf.Emory, 18); // 11-team UAA: the most, 18
  assert.equal(conf.Stanford, 18); // 10-team Pac-10: 18, everyone twice
  assert.equal(conf.Purdue, 18); // 11-team Big Ten: the most, 18
  // Conference matches: half at home, Thursday or Friday then Saturday or Sunday.
  const ch = {};
  for (const g of reg.filter(g => g.confGame)) { ch[g.home] = (ch[g.home] || 0) + 1; assert.ok(g.slot === 0 ? ['Thu', 'Fri'].includes(g.day) : ['Sat', 'Sun'].includes(g.day), `${g.day} slot ${g.slot}`); }
  for (const t of Object.keys(conf)) assert.ok(Math.abs(ch[t] * 2 - conf[t]) <= 2, `${t} hosts half its conference matches (one off with travel partners and dropped second meetings)`);
  // No doubleheaders: nobody plays twice on one day.
  const day = new Set();
  for (const g of reg) for (const t of [g.home, g.away]) { const k = `${t}|${g.week}|${g.day}`; assert.ok(!day.has(k), `two matches: ${k}`); day.add(k); }
  // Invitationals run Thursday–Saturday or Friday–Sunday.
  for (const id of Object.keys(events)) { const d = [...new Set(reg.filter(g => g.tourney === id).map(g => g.day))].sort((a, b) => DAY_ORDER[a] - DAY_ORDER[b]).join(); assert.ok(['Thu,Fri,Sat', 'Fri,Sat,Sun'].includes(d), d); }
  // Two conference matches a week, on the conference's days.
  const pw = {};
  for (const g of reg.filter(g => g.confGame)) for (const t of [g.home, g.away]) { const k = `${t}|${g.week}`; pw[k] = (pw[k] || 0) + 1; }
  assert.ok(Object.values(pw).every(x => x <= 2));
  // Totals stay within a few matches of each other and under the cap.
  const tot = {};
  for (const g of reg) for (const t of [g.home, g.away]) tot[t] = (tot[t] || 0) + 1;
  const v = Object.values(tot);
  assert.ok(Math.max(...v) <= 30 && Math.min(...v) >= 24, `${Math.min(...v)}–${Math.max(...v)}`);
});

check('conference round robins are fair at every size', () => {
  for (let k = 2; k <= 20; k++) {
    const names = Array.from({ length: k }, (_, i) => `t${i}`);
    const rounds = confRounds(names, 22, rng(k));
    const c = Object.values(confSeriesCounts(rounds, names));
    assert.equal(new Set(c).size, 1, `${k} teams`);
    assert.equal(c[0], Math.min(2 * (k - 1), 18), `${k} teams: everyone twice or 18`);
    assert.ok(rounds.length <= 22);
    // Half at home; a pair that meets twice has one home each.
    const home = {}, pair = {};
    for (const p of rounds) for (const [h, a] of p) if (h && a) { home[h] = (home[h] || 0) + 1; (pair[[h, a].sort().join()] ||= []).push(h); }
    for (const t of names) assert.equal(home[t] || 0, c[0] / 2, `${k} teams: ${t} hosts half`);
    for (const hs of Object.values(pair)) { assert.ok(hs.length <= 2); if (hs.length === 2) assert.notEqual(hs[0], hs[1]); }
    // Nobody meets a team a second time before meeting everyone once.
    if (c[0] >= k - 1) for (const t of names) assert.equal(Object.keys(pair).filter(p => p.split(',').includes(t)).length, k - 1);
  }
  assert.deepEqual(eventSizes(57, 17).reduce((a, b) => a + b), 57);
});

check('a game is at the home team\'s arena; week names', () => {
  const g = reg.find(x => !x.neutral);
  assert.equal(gameVenue(s, g).stadium, s.teams[g.home].stadium);
  assert.equal(weekName(1, s), 'Week 1');
});

check('NCAA format checks', () => {
  assert.deepEqual(ncaaProblems(DEFAULT_NCAA, 57), []);
  assert.equal(fieldSize(DEFAULT_NCAA), 32);
  assert.ok(ncaaProblems({ regionals: 16, perRegional: 4, wsSize: 4 }, 57).length);
  assert.deepEqual(ncaaProblems({ regionals: 4, perRegional: 4, wsSize: 4 }, 57), []);
  assert.deepEqual(ncaaProblems({ regionals: 4, perRegional: 6, wsSize: 4 }, 57), []);
  assert.deepEqual(ncaaProblems({ regionals: 8, perRegional: 4, wsSize: 4 }, 57), []);
});

// A conference tournament for the Ivy League (most conferences have none).
s.settings.confTourney = { 'Ivy League': 4 };

simGames(s, g => g.type === 'regular');
check('16 teams a region: a 64-team field plays through to a champion', () => {
  assert.deepEqual(ncaaProblems({ regionals: 4, perRegional: 16, wsSize: 4 }, 72), []);
  assert.ok(ncaaProblems({ regionals: 4, perRegional: 17, wsSize: 4 }, 90).length);
  const L = newLeague({ side: 'women' }), s = currentSeason(L);
  s.settings.ncaa = { ...(s.settings.ncaa || {}), regionals: 4, perRegional: 16, wsSize: 4 };
  simGames(s, () => true, { autoLock: true });
  assert.equal(s.phase, 'complete');
  assert.equal(s.post.field.length, 64);
  assert.equal(s.games.filter(g => g.type === 'regional').length, 60);
  const labels = new Set(s.post.regionals[0].nodes.map(n => n.label));
  assert.ok(labels.has('Regional final') && labels.has('Regional semifinal'), [...labels].join(', '));
});

check('regular season results', () => {
  assert.ok(reg.every(isFinal));
  const recs = records(s), r = rpi(s);
  assert.ok(Object.values(recs).every(x => x.w + x.l >= 24));
  assert.ok(Object.values(r).every(x => x.rpi > 0 && x.rpi < 1));
  assert.ok(confStandings(s, 'Big Ten').length === 11);
  assert.ok(Object.keys(s.polls).length >= 10, 'weekly polls');
});

simGames(s, undefined, { autoLock: true });
check('postseason: conference tournament, 4 regionals of 8, Final Four', () => {
  const p = s.post;
  assert.equal(s.phase, 'complete');
  assert.ok(p.confT['Ivy League'] && p.confT['Ivy League'].champion);
  assert.equal(Object.keys(p.confT).length, 1, 'only the Ivy League held a tournament');
  assert.equal(p.field.length, 32);
  const autos = p.field.filter(f => f.bid === 'auto');
  assert.ok(autos.some(f => f.team === p.confT['Ivy League'].champion), 'the tournament champion gets the bid');
  assert.equal(p.regionals.length, 4);
  assert.ok(!p.supers, 'regional winners go straight to the Final Four');
  // Regional k is hosted by national seed k + 1, its regional 1 seed.
  const nat = t => p.field.find(f => f.team === t).seed;
  p.regionals.forEach((ev, k) => { assert.equal(ev.seeds.length, 8); assert.equal(ev.host, ev.seeds[0]); assert.equal(nat(ev.host), k + 1); assert.ok(ev.champion); });
  assert.equal(regionalSeed(s, p.regionals[2].seeds[5]), 6);
  // Three rounds in each regional: 1 v 8, 4 v 5, 2 v 7, 3 v 6 first.
  const r1 = s.games.filter(g => g.type === 'regional' && g.event === p.regionals[0].id && g.node?.startsWith('R1-'));
  assert.deepEqual(r1.map(g => regionalSeed(s, g.home) + regionalSeed(s, g.away)).sort(), [9, 9, 9, 9]);
  assert.equal(wsTeams(s).length, 4);
  // Final Four: the regional hosted by the 1 seed meets the 4 seed's, 2 meets 3.
  const path = t => p.regionals.findIndex(ev => ev.seeds.includes(t));
  const semi = s.games.filter(g => g.type === 'mcws' && g.node?.startsWith('R1-'));
  assert.equal(semi.length, 2);
  for (const g of semi) assert.equal(path(g.home) + path(g.away), 3, 'semifinals: 1 v 4 and 2 v 3');
  // Every NCAA match is one match.
  for (const g of s.games.filter(g => ['regional', 'super', 'mcws'].includes(g.type))) assert.ok(isFinal(g) && !g.series);
  assert.ok(p.champion && p.runnerUp && p.champion !== p.runnerUp);
  const places = mcwsPlaces(s);
  assert.equal(places[p.champion].place, 1);
  assert.equal(Object.values(places).filter(x => x.place === 3).length, 2);
  assert.equal(postseasonFinish(s, p.champion), 'National champion');
  assert.equal(postseasonFinish(s, p.runnerUp), 'National runner-up');
  const out1 = p.regionals[0].seeds.find(t => t !== p.regionals[0].champion);
  assert.ok(['National Tournament', 'Sweet 16', 'Elite Eight'].includes(postseasonFinish(s, out1)));
  const finalist = s.games.find(g => g.event === p.regionals[1].id && g.node === 'R3-1');
  assert.equal(postseasonFinish(s, finalist.home === p.regionals[1].champion ? finalist.away : finalist.home), 'Elite Eight');
  assert.match(postseasonDetail(s, out1).text, /Regional · out in the (first|second|third) round/);
  assert.ok(s.polls.final, 'final poll');
  assert.equal(s.polls.final.ranks[0].team, p.champion, 'the champion is #1 in the final poll');
});

check('record book', () => {
  const B = recordBook(league);
  assert.ok(B.games.length > 800 && B.games.every(g => g.homeLine.length >= 3));
  assert.ok(B.programs.some(x => x.titles === 1));
});

check('offseason and the next season', () => {
  beginOffseason(league);
  assert.ok(Array.isArray(draftWarnings(league)));
  addConference(league, 'Pacific Coast', { abbr: 'PAC', color: '#123456' });
  for (const t of ['UCLA', 'USC', 'Stanford', 'California', 'Oregon', 'Washington', 'Arizona', 'Arizona State', 'Utah', 'Colorado']) league.draft.teams[t].conference = 'Pacific Coast';
  const s2 = startNextSeason(league);
  assert.equal(s2.year, 2031);
  const conf = s2.games.filter(g => g.confGame && s2.teams[g.home].conference === 'Pacific Coast');
  assert.ok(conf.length > 0);
  const c = {};
  for (const g of conf) for (const t of [g.home, g.away]) c[t] = (c[t] || 0) + 1;
  assert.equal(new Set(Object.values(c)).size, 1, 'the new conference plays a fair schedule');
  rebuildSchedule(s2, s);
  assert.ok(s2.games.some(g => g.type === 'regular'));
});

check('a saved league loads again', () => {
  const copy = JSON.parse(JSON.stringify(league));
  migrateLeague(copy);
  assert.equal(copy.currentYear, 2031);
});

console.log(`${n} checks ok in ${Date.now() - t0} ms`);

// ---- Regionals keep conference rivals apart in the first round ----
{
  const P = await import('../js/postseason.js');
  const lg = newLeague({ side: 'women' }), s = currentSeason(lg);
  simGames(s, g => g.type === 'regular' || g.type === 'conf', { max: 15000 });
  if (!s.post?.field) P.proposeField(s);
  const cfg = P.ncaaConfig(s);
  if (cfg.regionals) {
    const field = [...s.post.field].sort((a, b) => a.seed - b.seed);
    const plain = P.pods(field, cfg.regionals), fixed = P.pods(field, cfg.regionals, s);
    assert.ok(P.confClashes(fixed, s).length <= P.confClashes(plain, s).length, 'never more first-round rivals than the plain serpentine');
    assert.deepEqual(fixed.map(t => t[0]), plain.map(t => t[0]), 'the top line stays put');
    assert.deepEqual(fixed.flat().sort(), plain.flat().sort(), 'same teams');
    P.lockField(s);
    assert.deepEqual(s.post.regionals.map(ev => ev.seeds), fixed, 'the announced regionals match the preview');
  }
  console.log('conference matchups ok');
}

// A realignment from AAU Dynasty's Realignment page: moves, a school that
// plays this sport joining, a new conference with its logo; applied once.
{
  const store = {};
  globalThis.localStorage = { getItem: k => store[k] ?? null, setItem: (k, v) => (store[k] = String(v)), removeItem: k => delete store[k] };
  const R = await import('../js/realign.js');
  const { AAU_SCHOOLS: SCH, AAU_PROGRAMS: PROG } = await import('../js/aau-schools.js');
  const LG = await import('../js/league.js');
  const assert2 = (await import('node:assert/strict')).default;
  const d = LG.newLeague({ side: 'women' });
  d.draft = { year: d.currentYear + 1, teams: structuredClone(d.seasons[d.currentYear].teams), removed: {}, moves: [] };
  const T = d.draft.teams, names = Object.keys(T);
  const mover = names[0], joiner = Object.keys(PROG['women'] || {}).find(x => !T[x] && SCH[x]);
  const schools = Object.fromEntries(names.map(n => [n, T[n].conference]));
  schools[mover] = 'Greater South Conference';
  if (joiner) schools[joiner] = 'Greater South Conference';
  store['aau-realignment'] = JSON.stringify({ id: 't1', saved: new Date().toISOString(), schools, conferences: { 'Greater South Conference': { abbr: 'GSC', color: '#14284B', logo: 'img/conf/gsc.svg' } }, joins: joiner ? [joiner] : [], left: [], info: {} });
  const r = R.realignmentFor(d);
  assert2.equal(r.moves.length, 1); assert2.deepEqual(r.newConfs, ['Greater South Conference']);
  R.applyRealignment(d, r, new Set([mover, ...(joiner ? [joiner] : [])]));
  assert2.equal(T[mover].conference, 'Greater South Conference');
  assert2.equal(d.conferences['Greater South Conference'].logo, 'img/conf/gsc.svg');
  if (joiner) assert2.equal(T[joiner].conference, 'Greater South Conference');
  assert2.equal(R.realignmentFor(d), null, 'applied once');
  console.log('realignment ok' + (joiner ? ` (${joiner} joins)` : ''));
}

// Travel partners: in conferences of four or more, a team that plays two
// conference games away in a weekend plays its two hosts, who are partners;
// every team plays the same number of conference games; partners can be
// changed by hand and turned off.
{
  const assert3 = (await import('node:assert/strict')).default;
  const LG = await import('../js/league.js'), SCH = await import('../js/schedule.js'), PT = await import('../js/partners.js');
  for (const side of ['women', 'men']) {
    let s; try { s = LG.currentSeason(LG.newLeague({ side })); } catch { continue; }
    const games = SCH.generateSchedule(s, 21).filter(g => g.confGame);
    assert3.ok(s.partnerConfs.length > 0, `${side}: some conferences travel in pairs`);
    const byConf = {};
    for (const [t, x] of Object.entries(s.teams)) if (!x.conference.startsWith('Indep')) (byConf[x.conference] ||= []).push(t);
    for (const [c, list] of Object.entries(byConf)) {
      if (list.length < 4) continue;
      const p = PT.partnersOf(s, c, list), mate = {}, used = s.partnerConfs.includes(c);
      for (const [a, b] of p.pairs) { mate[a] = b; mate[b] = a; }
      const mine = games.filter(g => list.includes(g.home));
      const cnt = {}, trips = {};
      for (const g of mine) { for (const t of [g.home, g.away]) cnt[t] = (cnt[t] || 0) + 1; (trips[`${g.away}|${g.week}`] ||= []).push(g.home); }
      assert3.equal(new Set(Object.values(cnt)).size, 1, `${side} ${c}: even conference schedules`);
      // Never more than two conference weekends in a row away from home.
      if (used) for (const t of list) {
        const wk = {};
        for (const g of mine) if (g.home === t || g.away === t) (wk[g.week] ||= []).push(g.home === t);
        let run = 0, prev = null;
        for (const w of Object.keys(wk).map(Number).sort((x, y) => x - y)) {
          run = (prev != null && w - prev > 1) ? 0 : run; prev = w;
          run = wk[w].every(h => !h) ? run + 1 : 0;
          assert3.ok(run <= 2, `${side} ${c}: ${t} away three conference weekends in a row`);
        }
      }
      for (const [k, hosts] of Object.entries(trips)) if (used && hosts.length === 2) assert3.equal(mate[hosts[0]], hosts[1], `${side} ${c}: ${k} visits ${hosts.join(' and ')}, not a pair`);
    }
  }
  const s = LG.currentSeason(LG.newLeague({}));
  const c = Object.values(s.teams)[0].conference, list = Object.keys(s.teams).filter(t => s.teams[t].conference === c);
  const [a, b] = PT.partnersOf(s, c, list).pairs[0], [x] = PT.partnersOf(s, c, list).pairs[1];
  s.settings.partners = { [c]: [[a, x]] };
  assert3.ok(PT.partnersOf(s, c, list).pairs.some(q => q.includes(a) && q.includes(x)), 'a hand-set pair is kept');
  // Two schools set to travel alone: still an even conference schedule.
  s.settings.partners = {}; s.settings.partnerSolos = { [c]: [a, b] };
  assert3.deepEqual(PT.partnersOf(s, c, list).solos.slice(0, 2), [a, b]);
  {
    const g2 = SCH.generateSchedule(s, 5).filter(g => g.confGame && list.includes(g.home)), cnt = {};
    for (const g of g2) for (const t of [g.home, g.away]) cnt[t] = (cnt[t] || 0) + 1;
    assert3.equal(new Set(Object.values(cnt)).size, 1, 'even with two schools alone');
  }
  s.settings.partnersOff = { [c]: true };
  assert3.equal(PT.partnersOf(s, c, list), null, 'turned off');
  console.log('travel partners ok');
}

// Conference home and away (the owner's rule, Nov. 2026): no team plays more
// than two conference weekends in a row away, or three at home, this season
// or the next (when once-a-year pairs swap hosts).
{
  const LG = await import('../js/league.js');
  const SC = await import('../js/schedule.js');
  const { homeAwayRuns, MAX_AWAY, MAX_HOME } = await import('../js/homeaway.js');
  const assert3 = (await import('node:assert/strict')).default;
  for (const side of ['women', 'men']) {
    const s = LG.currentSeason(LG.newLeague({ side }));
    let prev = null, over = 0, teams = 0;
    for (let y = 0; y < 3; y++) {
      const games = SC.generateSchedule(s, 900 + y, prev);
      const runs = homeAwayRuns(games, s.teams);
      const bad = Object.entries(runs).filter(([, v]) => v.away > MAX_AWAY || v.home > MAX_HOME);
      if (!prev) assert3.equal(bad.length, 0, `${side}: ${bad.map(([t, v]) => `${t} ${v.away} away, ${v.home} home`).join('; ')}`);
      over += bad.length; teams += Object.keys(runs).length;
      // A pair that meets twice still plays once at each school.
      const hosts = {};
      for (const g of games) if (g.type === 'regular' && g.confGame && !g.neutral) { const k = [g.home, g.away].sort().join('|'); (hosts[k] ||= new Set()).add(g.home); }
      const twice = {};
      for (const g of games) if (g.type === 'regular' && g.confGame && !g.neutral) { const k = [g.home, g.away].sort().join('|'); (twice[k] ||= new Set()).add(g.week); }
      for (const [k, w] of Object.entries(twice)) if (w.size > 1) assert3.equal(hosts[k].size, 2, `${k} meets twice, once at each school`);
      prev = { games };
    }
    // With last year's hosts swapped, the rule holds for nearly every team.
    assert3.ok(over <= Math.ceil(teams * 0.02), `${side}: ${over} of ${teams} teams over the limit`);
  }
  console.log('conference home and away ok');
}

// Recruiting, the transfer portal, the coaching shortlist, past classes and
// the KPI (from MCS Dynasty, Nov. 2026).
{ const LG = await import('../js/league.js'), RC = await import('../js/recruiting.js'), ST = await import('../js/standings.js');
  const Lr = LG.newLeague(), y0 = Lr.currentYear, s0 = Lr.seasons[y0];
  const n0 = Object.keys(s0.teams).length;
  assert.ok(Object.values(s0.teams).every(t => t.units?.length === 4 && t.units.every(u => u.kind === 'class' && u.rank)), 'a new dynasty starts with four ranked classes on every team');
  assert.deepEqual(Object.values(s0.teams).map(t => t.units.find(u => u.year === y0).rank).sort((a, b) => a - b), Array.from({ length: n0 }, (_, i) => i + 1));
  LG.simGames(s0, undefined, { autoLock: true });
  assert.equal(s0.phase, 'complete');
  // The KPI: every game -1 to +1, averaged; a Rankings tab and a Settings option.
  const K = ST.kpi(s0);
  const played = Object.keys(s0.teams).filter(t => K[t].games);
  assert.ok(played.length === n0 && played.every(t => K[t].kpi >= -1 && K[t].kpi <= 1 && K[t].best >= K[t].worst));
  const top = played.find(t => K[t].rank === 1), bottom = played.find(t => K[t].rank === n0);
  assert.ok(K[top].kpi > 0.2 && K[bottom].kpi < 0, `KPI spreads teams out (${K[top].kpi.toFixed(3)} to ${K[bottom].kpi.toFixed(3)})`);
  const was = s0.settings.index;
  s0.settings.index = 'kpi';
  assert.equal(ST.indexName(s0), 'KPI');
  assert.equal(ST.rating(s0)[top].rank, 1);
  s0.settings.index = was;
  { const PS = await import('../js/postseason.js'); assert.equal(PS.committeeSheet(s0).stat[top].kpiRank, 1); assert.ok(PS.COMMITTEE_TIERS[1].items.some(([k]) => k === 'kpi'), 'the KPI is a Tier 2 criterion'); }
  // The offseason: classes, the portal and development on top.
  const d = LG.beginOffseason(Lr);
  assert.ok(d.plan && Object.keys(d.plan.classes).length === n0, 'every team signs a class');
  assert.ok(Object.values(d.teams).every(t => t.dev.recruit && Math.abs(t.dev.recruit.total) <= 30));
  const vac = Object.keys(d.teams).sort()[0];
  d.teams[vac].coachId = null;
  const sl = LG.coachShortlist(Lr, vac);
  assert.ok(sl.length >= 3 && sl.some(c => c.kind === 'unnamed'), 'an open job gets a shortlist');
  const cand = sl.find(c => c.kind === 'unnamed'), id = LG.hireUnnamed(Lr, vac, cand, 'Pat Example');
  assert.equal(d.teams[vac].coachId, id);
  assert.equal(LG.prestigeOf(Lr, LG.coachResumes(Lr), id), cand.prestige, 'an unnamed hire starts at their pedigree');
  const s1 = LG.startNextSeason(Lr);
  assert.ok(Object.values(s1.teams).every(t => t.units.some(u => u.year === y0 + 1 && u.kind === 'class') && t.units.every(u => RC.lastYear(u) >= y0 + 1)), 'the new class in, the seniors out');
  assert.ok(s1.recruiting?.classes && Array.isArray(s1.recruiting.portal));
  assert.ok(s1.recruiting.portal.every(e => e.reason && e.to), 'each season keeps its portal moves');
  // An older save gets its past classes, ranked, from the season before.
  const old = JSON.parse(JSON.stringify(Lr));
  for (const se of Object.values(old.seasons)) { delete se.recruiting; for (const t of Object.values(se.teams)) delete t.units; }
  delete old.recruitVersion;
  LG.migrateLeague(old);
  for (const se of Object.values(old.seasons)) assert.ok(Object.values(se.teams).every(t => t.units?.length >= 4) && se.recruiting?.past);
  const c1 = Object.values(old.seasons[y0 + 1].teams).map(t => t.units.find(u => u.year === y0 + 1));
  assert.ok(c1.every(u => u && !u.legacy && u.rank >= 1), 'later classes come from the season before');
  console.log(`  recruiting ok: KPI ${top} ${K[top].kpi.toFixed(3)}, ${d.plan.entries.filter(e => e.to).length} transfers`);
}

// Custom brackets from AAU Dynasty's bracket editor (the owner's ask, Dec. 2026):
// pool play to semifinals, and double elimination with an if-necessary game.
{ const LG = await import('../js/league.js'), PS = await import('../js/postseason.js'), CB = await import('../js/custom-bracket.js'), ST = await import('../js/standings.js');
  const L = LG.newLeague(), s = LG.currentSeason(L);
  const confs = [...new Set(Object.values(s.teams).map(t => t.conference))].map(c => [c, Object.values(s.teams).filter(t => t.conference === c).length]).sort((a, b) => b[1] - a[1]);
  const nPool = confs[0][1] >= 8 ? 8 : 6, nDe = Math.min(6, confs[1][1]);
  const pool = CB.finish({ ...CB.poolPlayTemplate({ teams: nPool, pools: 2, advance: 'semis' }), id: 'b-pool' }, 'Pool play');
  const de = CB.finish({ ...CB.doubleElimTemplate({ teams: nDe }), id: 'b-de' }, 'Double elimination');
  assert.equal(CB.validate(pool).errors.length + CB.validate(de).errors.length, 0);
  s.settings.customBrackets = { [pool.id]: pool, [de.id]: de };
  s.settings.confFormat ||= {};
  s.settings.confFormat[confs[0][0]] = 'custom:b-pool';
  s.settings.confFormat[confs[1][0]] = 'custom:b-de';
  LG.simGames(s, g => g.type === 'regular');
  const evP = s.post.confT[confs[0][0]], evD = s.post.confT[confs[1][0]];
  assert.equal(evP.kind, 'custom'); assert.equal(evP.seeds.length, nPool); assert.equal(evD.kind, 'custom'); assert.equal(evD.seeds.length, nDe);
  LG.simGames(s, g => g.type === 'conf');
  for (const ev of [evP, evD]) {
    assert.ok(ev.champion && ev.seeds.includes(ev.champion), `${ev.bracketName} crowns a champion`);
    assert.ok(PS.runnerUp(ev) && PS.runnerUp(ev) !== ev.champion, 'and a runner-up');
    const games = s.games.filter(g => g.event === ev.id);
    assert.ok(games.every(g => ST.isFinal(g)));
    for (const g of games) assert.equal(g.day, ev.nodes.find(n => n.key === g.node).day, 'games on the bracket\'s days');
  }
  const perPool = pool.pools.reduce((a, p) => a + p.seeds.length * (p.seeds.length - 1) / 2, 0);
  assert.equal(s.games.filter(g => g.event === evP.id && evP.nodes.find(n => n.key === g.node).pool).length, perPool, 'a round robin in each pool');
  const sf = s.games.find(g => g.event === evP.id && g.node === 'SF1');
  const stA = CB.poolStandings(evP, 'A'), stB = CB.poolStandings(evP, 'B');
  assert.deepEqual(new Set([sf.home, sf.away]), new Set([stA.teams[0].team, stB.teams[1].team]), 'A1 v B2');
  const ifn = s.games.find(g => g.event === evD.id && g.node === 'IF'), ch = s.games.find(g => g.event === evD.id && g.node === 'CH');
  assert.equal(!!ifn, ST.winnerOf(ch) !== evD.nodes.find(n => n.code === 'W-Final').winner, 'the if-necessary game only when needed');
  console.log('  custom brackets ok');
}

// Travel partners carry from year to year while a conference doesn't change
// (the owner's ask, Dec. 2026), and follow a renamed school or conference.
{ const LG = await import('../js/league.js'), P = await import('../js/partners.js');
  const L = LG.newLeague(), s = LG.currentSeason(L);
  const conf = Object.keys(s.settings.partnersKept || {}).find(c => (s.settings.partnersKept[c].pairs || []).length >= 2);
  assert.ok(conf, 'the schedule keeps the pairs it used');
  const list = Object.values(s.teams).filter(t => t.conference === conf).map(t => t.school);
  const before = JSON.stringify(P.partnersOf(s, conf, list).pairs);
  const next = LG.newSeason(s.year + 1, s.teams, s.settings);
  assert.equal(JSON.stringify(P.partnersOf(next, conf, list).pairs), before, 'the same pairs next season');
  const t0 = list[0], city = s.teams[t0].city;
  s.teams[t0].city = s.teams[list[list.length - 1]].city; // distances change, the kept pairs don't
  assert.equal(JSON.stringify(P.partnersOf(s, conf, list).pairs), before);
  s.teams[t0].city = city;
  const fewer = list.slice(1), p2 = P.partnersOf(s, conf, fewer); // a school leaves: paired again
  assert.ok(p2.pairs.flat().every(t => fewer.includes(t)) && p2.pairs.flat().length + p2.solos.length === fewer.length);
  LG.renameTeam(L, s, t0, `${t0} X`);
  LG.renameConference(L, conf, `${conf} Y`);
  assert.ok(s.settings.partnersKept[`${conf} Y`] && !s.settings.partnersKept[conf], 'kept pairs follow the conference');
  const list2 = list.map(t => (t === t0 ? `${t0} X` : t));
  assert.equal(JSON.stringify(P.partnersOf(s, `${conf} Y`, list2).pairs), before.replaceAll(JSON.stringify(t0), JSON.stringify(`${t0} X`)), 'and the renamed school');
  console.log('  travel partners carry over ok');
}

// Regional hosts (the owner's rule, Dec. 2026): early rounds at the highest
// seed in each group, the last two rounds the week after at the highest seed
// left in the region.
{ const LG = await import('../js/league.js'), PS = await import('../js/postseason.js'), ST = await import('../js/standings.js');
  for (const per of [16, 12, 8]) {
    const L = LG.newLeague({ side: 'women' }), s = LG.currentSeason(L);
    s.settings.ncaa = { ...(s.settings.ncaa || {}), regionals: 4, perRegional: per, wsSize: 4 };
    LG.simGames(s, () => true, { autoLock: true });
    assert.equal(s.phase, 'complete');
    const W = PS.postWeeks(s), rounds = Math.ceil(Math.log2(per));
    for (const ev of s.post.regionals) {
      assert.ok(ev.podHosts, 'the rule is on for a new field');
      const games = s.games.filter(g => g.event === ev.id), seedOf = t => ev.seeds.indexOf(t);
      const round = g => +/^R(\d+)-/.exec(g.node)[1], last = Math.max(...games.map(round));
      const at = g => PS.gameVenue(s, g).host;
      const stage = games.filter(g => round(g) >= last - 1), early = games.filter(g => round(g) < last - 1);
      const entrants = [...new Set(stage.filter(g => round(g) === last - 1).flatMap(g => [g.home, g.away]))];
      const best = entrants.reduce((b, t) => (seedOf(t) < seedOf(b) ? t : b));
      for (const g of stage) { assert.equal(at(g), best, `${per}: last two rounds at the highest seed left`); assert.equal(g.week, W.regional2); }
      for (const g of early) {
        assert.equal(g.week, W.regional);
        const host = at(g);
        if (rounds === 3) assert.equal(host, seedOf(g.home) < seedOf(g.away) ? g.home : g.away, 'first round at the higher seed');
        else assert.ok(seedOf(host) <= Math.min(seedOf(g.home), seedOf(g.away)), `${per}: early rounds at the group's highest seed`);
      }
      if (rounds === 4) { // four groups: each early match's host is the best seed of its group
        const hosts = new Set(early.map(at)); assert.ok(hosts.size <= 4, 'four group hosts');
      }
    }
  }
  console.log('  regional hosts ok');
}
