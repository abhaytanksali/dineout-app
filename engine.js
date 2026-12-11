/* Dine-out picker: scoring engine. Plain rules, no AI, runs on the device.
   Ported from the dineout-recommendation-engine skill (Steps 1c, 3 and the hard rules). */
(function (root) {
  'use strict';

  const DAY = 1440, WEEK = 7 * DAY;

  const FAMILIES = {
    north: 'North Indian and modern Indian',
    south: 'South Indian and coastal',
    thali: 'Regional thali',
    asian: 'Pan Asian',
    italian: 'Italian and continental',
    global: 'Global veg mix',
    street: 'Street food and chaat',
    cafe: 'Cafe and desserts',
    bar: 'Bar and brewpub',
    mexican: 'Mexican and Latin',
    mideast: 'Middle Eastern and Mediterranean'
  };

  // Keywords that place a restaurant in a family, checked against types, OSM cuisine and name.
  const FAMILY_WORDS = [
    ['thali', ['thali', 'rajasthani', 'gujarati', 'marwari', 'rajdhani', 'kathiawadi']],
    ['south', ['south_indian', 'udupi', 'dosa', 'darshini', 'tiffin', 'idli', 'kerala', 'andhra', 'chettinad', 'mangalore', 'mangalorean', 'coastal', 'bhavan', 'sagar', 'konkani', 'karnataka', 'tamil', 'hyderabadi', 'telugu', 'malabar']],
    ['asian', ['chinese', 'thai', 'japanese', 'korean', 'asian', 'sushi', 'dim sum', 'dimsum', 'vietnamese', 'burmese', 'ramen', 'indonesian', 'tibetan', 'momo', 'nepalese', 'pan_asian', 'malaysian']],
    ['mexican', ['mexican', 'latin', 'taco', 'peruvian', 'brazilian', 'tex-mex']],
    ['mideast', ['lebanese', 'middle_eastern', 'middle eastern', 'turkish', 'greek', 'mediterranean', 'falafel', 'arab', 'persian', 'mezze']],
    ['italian', ['italian', 'pizza', 'pasta', 'european', 'continental', 'french', 'spanish', 'american', 'burger']],
    ['street', ['chaat', 'street', 'vada pav', 'pav bhaji', 'misal', 'snack', 'fast_food', 'sandwich', 'pani puri', 'golgappa', 'kachori']],
    ['bar', ['bar', 'pub', 'brew', 'lounge', 'taproom', 'biergarten']],
    ['cafe', ['cafe', 'coffee', 'bakery', 'dessert', 'ice_cream', 'ice cream', 'gelato', 'tea', 'patisserie', 'confectionery', 'sweet', 'mithai', 'juice', 'creamery', 'chocolate']],
    ['global', ['fusion', 'global', 'vegan', 'salad', 'health', 'bistro']],
    ['north', ['indian', 'north_indian', 'punjabi', 'mughlai', 'dhaba', 'awadhi', 'bengali', 'modern indian', 'tandoor', 'paneer']]
  ];

  const OCCASIONS = {
    casual: { label: 'Casual catch-up', band: [0, 1500], km: 6, words: ['lively', 'sharing', 'friends', 'group', 'vibe', 'quick service', 'fun'], attrs: ['goodForGroups'] },
    nice: { label: 'Nice dinner', band: [1500, 2500], km: 10, words: ['calm', 'elegant', 'fine dining', 'plating', 'ambience', 'ambiance', 'impeccable'], attrs: ['reservable'] },
    celebration: { label: 'Celebration', band: [2000, 4000], km: 25, drive: true, words: ['celebration', 'birthday', 'anniversary', 'special', 'ambience', 'ambiance', 'dessert'], attrs: ['reservable', 'servesDessert'] },
    family: { label: 'Family with elders', band: [1000, 2000], km: 8, words: ['family', 'parents', 'elders', 'kids', 'thali', 'parking', 'spacious'], attrs: ['goodForChildren'] },
    date: { label: 'Date', band: [1500, 3500], km: 10, words: ['romantic', 'date', 'cozy', 'cosy', 'quiet', 'intimate', 'ambience', 'ambiance'], attrs: ['reservable'] },
    quick: { label: 'Quick bite', band: [0, 800], km: 4, words: ['quick', 'fast', 'value', 'cheap', 'affordable'], attrs: [] },
    adventurous: { label: 'Adventurous', band: [0, 99999], km: 25, drive: true, words: ['authentic', 'unique', 'different', 'first time', 'unusual'], attrs: [] },
    work: { label: 'Work or client', band: [1500, 3000], km: 8, words: ['quiet', 'calm', 'professional', 'meeting', 'valet', 'service'], attrs: ['reservable'] }
  };

  const MODES = {
    meal: { label: 'Proper meal', query: 'pure vegetarian restaurant', types: ['restaurant'], osm: ['restaurant'], words: ['delicious', 'flavour', 'flavor', 'service', 'portion', 'authentic', 'tasty', 'must try', 'chef', 'comfortable'] },
    quick: { label: 'Quick bite', query: 'vegetarian chaat tiffin snacks', types: ['fast_food_restaurant', 'cafe', 'snack_bar', 'sandwich_shop', 'food_court', 'restaurant'], osm: ['fast_food', 'cafe', 'restaurant'], words: ['quick', 'fast', 'value', 'cheap', 'affordable', 'budget', 'crispy', 'takeaway'] },
    cafe: { label: 'Cafe hangout', query: 'cafe', types: ['cafe', 'coffee_shop', 'tea_house', 'cafeteria', 'bakery', 'cat_cafe', 'dog_cafe'], osm: ['cafe'], words: ['wifi', 'wi-fi', 'laptop', 'work', 'quiet', 'cozy', 'cosy', 'coffee', 'sit for hours', 'peaceful', 'calm', 'charging'] },
    drinks: { label: 'Drinks and food', query: 'bar pub with good vegetarian food', types: ['bar', 'pub', 'wine_bar', 'brewery', 'brewpub', 'cocktail_bar', 'lounge_bar', 'sports_bar', 'bar_and_grill'], osm: ['bar', 'pub', 'biergarten'], words: ['veg options', 'vegetarian options', 'veg starters', 'cocktail', 'music', 'beer', 'vibe', 'starters'] },
    dessert: { label: 'Dessert run', query: 'dessert ice cream eggless cakes', types: ['dessert_shop', 'dessert_restaurant', 'ice_cream_shop', 'bakery', 'confectionery', 'chocolate_shop', 'juice_shop', 'candy_store'], osm: ['ice_cream', 'cafe'], words: ['dessert', 'eggless', 'gelato', 'ice cream', 'cheesecake', 'brownie', 'kulfi', 'sweet'] }
  };

  const SLOTS = [
    { id: 'breakfast', label: 'Breakfast', from: 7 * 60, to: 10.5 * 60, def: 9 * 60 },
    { id: 'brunch', label: 'Brunch', from: 10.5 * 60, to: 12 * 60, def: 11.5 * 60 },
    { id: 'lunch', label: 'Lunch', from: 12 * 60, to: 15.5 * 60, def: 13 * 60 },
    { id: 'evening', label: 'Evening', from: 15.5 * 60, to: 19 * 60, def: 17 * 60 },
    { id: 'dinner', label: 'Dinner', from: 19 * 60, to: 22.5 * 60, def: 20 * 60 },
    { id: 'late', label: 'Late night', from: 22.5 * 60, to: 24 * 60, def: 23 * 60 }
  ];

  const MEAT = ['chicken', 'mutton', 'fish', 'prawn', 'prawns', 'beef', 'pork', 'lamb', 'seafood', 'crab', 'bacon', 'ham ', 'keema', 'omelette', 'omelet', 'non veg', 'non-veg', 'nonveg', 'squid', 'lobster', 'salami', 'pepperoni', 'sausage'];
  const EGG = /\beggs?\b/i; // "eggless" does not match
  const COMPLAINTS = ['rude', 'flies', 'bland', 'overpriced', 'cold food', 'dirty', 'unhygienic', 'stale', 'cockroach', 'worst', 'slow service', 'tasteless'];
  const PURE_STRONG = /\bpure\s*veg|\bpure\s*vegetarian|\bvegetarian\b|\bvegan\b|\bveg\b(?!\s*and\s*non)/i;
  const PURE_WEAK = /udupi|bhavan|sagar|darshini|\bjain\b|thali|rajdhani|\bsweets\b|mithai/i;

  function clamp(x, a, b) { return Math.max(a, Math.min(b, x)); }
  function lower(s) { return String(s || '').toLowerCase(); }
  function hits(text, words) { const t = lower(text); return words.filter(w => t.includes(w)); }

  function slotFor(date) {
    const m = date.getHours() * 60 + date.getMinutes();
    const weekend = date.getDay() === 0 || date.getDay() === 6;
    if (m >= 22.5 * 60 || m < 7 * 60) return SLOTS[5];
    for (const s of SLOTS) {
      if (s.id === 'brunch' && !weekend) continue;
      if (m >= s.from && m < s.to) return s;
    }
    return SLOTS[2];
  }

  // Next slot today, else tomorrow breakfast (skill Step 1 defaults).
  function defaultWhen(now) {
    const d = new Date(now);
    const m = d.getHours() * 60 + d.getMinutes();
    const order = [9 * 60, 13 * 60, 17 * 60, 20 * 60];
    const next = order.find(x => x > m + 15);
    if (next === undefined) { d.setDate(d.getDate() + 1); d.setHours(9, 0, 0, 0); }
    else d.setHours(Math.floor(next / 60), next % 60, 0, 0);
    return d;
  }

  function haversineKm(a, b) {
    const R = 6371, rad = x => x * Math.PI / 180;
    const dLat = rad(b.lat - a.lat), dLng = rad(b.lng - a.lng);
    const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
    return 2 * R * Math.asin(Math.sqrt(h));
  }
  function roadKm(a, b) { return haversineKm(a, b) * 1.3; }

  // ---- Opening hours ----
  // Google periods: [{open:{day,hour,minute}, close:{day,hour,minute}}], day 0 = Sunday.
  function googleIntervals(periods) {
    if (!Array.isArray(periods) || !periods.length) return null;
    const out = [];
    for (const p of periods) {
      if (!p || !p.open) continue;
      const o = p.open.day * DAY + (p.open.hour || 0) * 60 + (p.open.minute || 0);
      if (!p.close) { out.push([0, WEEK]); continue; } // open 24 hours
      let c = p.close.day * DAY + (p.close.hour || 0) * 60 + (p.close.minute || 0);
      if (c <= o) c += WEEK;
      out.push([o, c]);
    }
    return out.length ? out : null;
  }

  const OSM_DAYS = { Su: 0, Mo: 1, Tu: 2, We: 3, Th: 4, Fr: 5, Sa: 6 };
  function osmDays(spec) {
    const days = new Set();
    for (const part of spec.split(',')) {
      const m = part.trim().match(/^(Mo|Tu|We|Th|Fr|Sa|Su)(?:-(Mo|Tu|We|Th|Fr|Sa|Su))?$/);
      if (!m) return null;
      const a = OSM_DAYS[m[1]], b = m[2] ? OSM_DAYS[m[2]] : a;
      // Mo=1..Sa=6, Su=0: walk forward from a to b
      let d = a; days.add(d);
      while (d !== b) { d = (d + 1) % 7; days.add(d); }
    }
    return days;
  }
  // Handles the common forms: "24/7", "Mo-Su 11:00-23:00", "Mo-Fr 12:00-15:30,19:00-23:00; Sa,Su 08:00-23:00; Tu off".
  function osmIntervals(str) {
    if (!str) return null;
    const s = String(str).trim();
    if (s === '24/7') return [[0, WEEK]];
    const byDay = {};
    for (let rule of s.split(';')) {
      rule = rule.trim();
      if (!rule || /^PH\b/.test(rule)) continue;
      const m = rule.match(/^((?:(?:Mo|Tu|We|Th|Fr|Sa|Su)(?:-(?:Mo|Tu|We|Th|Fr|Sa|Su))?,?\s*)+)?\s*(.*)$/);
      if (!m) return null;
      const days = m[1] ? osmDays(m[1].replace(/\s+/g, '').replace(/,$/, '')) : new Set([0, 1, 2, 3, 4, 5, 6]);
      if (!days) return null;
      const times = m[2].trim();
      for (const d of days) byDay[d] = [];
      if (/^off|closed$/i.test(times)) continue;
      for (const t of times.split(',')) {
        const tm = t.trim().match(/^(\d{1,2}):(\d{2})\s*-\s*(\d{1,2}):(\d{2})$/);
        if (!tm) return null;
        for (const d of days) {
          const o = d * DAY + (+tm[1]) * 60 + (+tm[2]);
          let c = d * DAY + (+tm[3]) * 60 + (+tm[4]);
          if (c <= o) c += DAY; // past midnight
          byDay[d].push([o, c]);
        }
      }
    }
    const out = [].concat(...Object.values(byDay));
    return out.length ? out : null;
  }

  function weekMinute(date) { return date.getDay() * DAY + date.getHours() * 60 + date.getMinutes(); }
  function fmtTime(min) {
    const m = ((min % DAY) + DAY) % DAY, h = Math.floor(m / 60), mm = m % 60;
    const h12 = h % 12 === 0 ? 12 : h % 12;
    return h12 + (mm ? ':' + String(mm).padStart(2, '0') : '') + (h < 12 ? ' AM' : ' PM');
  }
  // Rule 2: open at arrival with at least `need` minutes of service left.
  function openCheck(intervals, arrival, need) {
    if (!intervals) return { known: false };
    const t = weekMinute(arrival);
    for (const [o, c] of intervals) {
      for (const shift of [0, -WEEK, WEEK]) {
        const oo = o + shift, cc = c + shift;
        if (t >= oo && t + need <= cc) return { known: true, ok: true, until: cc, label: fmtTime(oo) + ' to ' + fmtTime(cc) };
      }
    }
    // Closed or closing too soon: find what is happening that day for the reason line.
    let soon = null;
    for (const [o, c] of intervals) for (const shift of [0, -WEEK, WEEK]) {
      if (t >= o + shift && t < c + shift) soon = c + shift;
    }
    return { known: true, ok: false, reason: soon ? 'closes at ' + fmtTime(soon) : 'closed then' };
  }

  // ---- Place attributes ----
  const PRICE = { INEXPENSIVE: 500, MODERATE: 900, EXPENSIVE: 1800, VERY_EXPENSIVE: 3200, FREE: 0 };
  function costForTwo(p) {
    if (p.costForTwo) return p.costForTwo; // his own entry wins
    if (p.priceLevel) {
      const k = String(p.priceLevel).replace('PRICE_LEVEL_', '');
      if (k in PRICE) return PRICE[k];
    }
    return null;
  }

  function familyOf(p, overrides) {
    if (overrides && overrides.family) return overrides.family;
    const parts = [p.name, (p.types || []).join(' '), p.primaryType, p.osmCuisine].map(lower).join(' ');
    for (const [fam, words] of FAMILY_WORDS) if (words.some(w => parts.includes(w))) return fam;
    return 'north';
  }

  function reviewText(p) { return (p.reviews || []).map(r => r.text || '').join(' \n '); }

  // Veg confidence (10) and the strict veg gate (Rule 1).
  function vegInfo(p, override) {
    if (override === 'pure') return { gate: true, pure: true, points: 10, label: 'Pure veg (your note)', sources: 1 };
    if (override === 'mixed') return { gate: true, pure: false, points: 4, label: 'Serves non-veg (your note)' };
    if (override === 'no') return { gate: false, pure: false, points: 0, label: 'Not for you (your note)' };
    const types = (p.types || []).join(' ');
    if (p.servesVegetarianFood === false || /seafood_restaurant|steak_house|barbecue_restaurant|chicken_restaurant/.test(types) || p.osmVeg === 'no') {
      return { gate: false, pure: false, points: 0, label: 'Little or no veg' };
    }
    const rev = reviewText(p);
    const meat = hits(rev, MEAT).concat(EGG.test(rev) ? ['egg'] : []);
    let sources = 0;
    const googlePure = /vegetarian_restaurant|vegan_restaurant/.test(types) || PURE_STRONG.test(p.name || '') || /pure\s*veg/i.test(rev);
    if (googlePure) sources++;
    if (p.osmVeg === 'only') sources++;
    const weak = PURE_WEAK.test(p.name || '');
    if (sources && !meat.length) {
      return { gate: true, pure: true, points: sources >= 2 ? 10 : 8, label: sources >= 2 ? 'Pure veg (2 signs)' : 'Pure veg', sources };
    }
    if (weak && !meat.length) return { gate: true, pure: true, points: 6, label: 'Likely pure veg, confirm', sources: 0 };
    if (sources && meat.length) return { gate: true, pure: false, points: 4, label: 'Serves non-veg, reviews mention ' + meat.slice(0, 2).join(', ') };
    return { gate: true, pure: false, points: p.servesVegetarianFood ? 4 : 2, label: p.servesVegetarianFood ? 'Serves non-veg, has veg dishes' : 'Veg status unknown, check' };
  }

  function modeEligible(p, mode) {
    const M = MODES[mode];
    if (p.osmAmenity) return M.osm.includes(p.osmAmenity) || (mode === 'dessert' && /ice_cream|dessert|cake|bakery/.test(lower(p.osmCuisine)));
    const t = p.types || [];
    if (mode === 'meal') return t.some(x => x === 'restaurant' || x.endsWith('_restaurant')) && !['cafe', 'coffee_shop', 'bakery', 'ice_cream_shop', 'dessert_shop', 'bar', 'pub'].includes(p.primaryType);
    if (mode === 'drinks') return t.some(x => M.types.includes(x)) || p.servesBeer || p.servesCocktails;
    return t.some(x => M.types.includes(x));
  }

  // Mode and occasion fit (20): 12 for the mode, 8 for the occasion.
  function fitScore(p, mode, occasion) {
    const M = MODES[mode], O = OCCASIONS[occasion];
    const text = reviewText(p) + ' ' + (p.summary || '');
    if (!p.reviews || !p.reviews.length) return { points: 8, matched: [] }; // no reviews to read: a fair middle score
    const mh = hits(text, M.words), oh = hits(text, O.words);
    const typeMatch = M.types.includes(p.primaryType) || (mode === 'meal' && /(^|_)restaurant$/.test(p.primaryType || ''));
    let modePts = (typeMatch ? 6 : 3) + Math.min(6, mh.length * 2);
    let occPts = Math.min(5, oh.length * 2) + Math.min(3, O.attrs.filter(a => p[a]).length * 2);
    return { points: clamp(modePts, 0, 12) + clamp(occPts, 0, 8), matched: [...new Set(mh.concat(oh))].slice(0, 4) };
  }

  function consistency(p) {
    const rv = p.reviews || [];
    if (!rv.length) return { points: 5, issues: [] };
    const neg = rv.filter(r => (r.rating || 5) <= 2).length;
    let pts = neg <= 1 ? 10 : neg === 2 ? 5 : 0;
    const counts = {};
    for (const r of rv) for (const w of hits(r.text, COMPLAINTS)) counts[w] = (counts[w] || 0) + 1;
    const recurring = Object.keys(counts).filter(w => counts[w] >= 2);
    pts -= recurring.length * 2;
    return { points: clamp(pts, 0, 10), issues: recurring };
  }

  function quality(p) {
    if (!p.rating || !p.ratingCount) return 0;
    const n = p.ratingCount, A = (p.rating * n + 4.2 * 300) / (n + 300);
    return clamp((A - 4.0) * 58, 0, 35);
  }

  function distancePts(km, drive) {
    if (drive) return km <= 3 ? 5 : km <= 6 ? 4.5 : km <= 10 ? 3.5 : 2.5;
    return km <= 3 ? 5 : km <= 6 ? 4 : km <= 10 ? 2.5 : 1;
  }

  // Share of each family among places he has been to.
  function familyShares(been) {
    const counts = {}; let total = 0;
    for (const b of been) { if (!b.family) continue; counts[b.family] = (counts[b.family] || 0) + 1; total++; }
    const top = Object.keys(counts).sort((a, b) => counts[b] - counts[a]).slice(0, 2);
    return { share: f => total ? (counts[f] || 0) / total : 0, top, total };
  }
  function noveltyPts(fam, shares) {
    if (!shares.total) return 3;
    if (shares.top.includes(fam)) return 0;
    const s = shares.share(fam);
    return s < 0.10 ? 5 : s <= 0.20 ? 2 : 0;
  }

  function budgetPts(cost, band) {
    if (cost == null) return 5;
    if (cost >= band[0] && cost <= band[1]) return 10;
    if (cost >= band[0] * 0.8 && cost <= band[1] * 1.2) return 6;
    return 0;
  }

  function isNewFind(p) { return p.rating >= 4.5 && p.ratingCount >= 300 && p.ratingCount <= 3000; }

  function daysBetween(a, b) { return Math.abs(new Date(a) - new Date(b)) / 86400000; }

  /* Score one candidate.
     ctx: {mode, occasion, mood, arrival, origin, now, been (map key->entry), wantKeys (Set), wantNames (Set),
           shares, suggested (map key->date), overrides (map key->{veg,family}), cuisineFilter, allowRecent} */
  function scorePlace(p, ctx) {
    const O = OCCASIONS[ctx.occasion];
    const ov = ctx.overrides[p.key] || {};
    const fails = [];
    const been = ctx.been[p.key] || ctx.beenByName[normName(p.name)];

    // Repeat rule and mood
    let regular = false;
    if (been) {
      if (been.verdict === 'Skip') fails.push('you marked it Skip');
      else if ((been.visits || 0) < 3) fails.push('you have been (under 3 visits)');
      else if (ctx.mood === 'newonly') fails.push('a regular, and you asked for new only');
      else regular = true;
    } else if (ctx.mood === 'familiar') fails.push('not one of your regulars');
    const last = ctx.suggested[p.key];
    if (last && !ctx.allowRecent && daysBetween(last, ctx.now) < 14) fails.push('suggested in the last 14 days');

    // Gates
    const veg = vegInfo(p, ov.veg);
    if (!veg.gate) fails.push(veg.label);
    if (!modeEligible(p, ctx.mode)) fails.push('not a fit for ' + MODES[ctx.mode].label.toLowerCase());
    const open = openCheck(p.intervals, ctx.arrival, 60);
    if (open.known && !open.ok) fails.push('not open then (' + open.reason + ')');
    if (p.ratingCount != null) {
      if (p.ratingCount < 100) fails.push('under 100 ratings');
      if (p.ratingCount >= 200 && p.rating < 4.0) fails.push('rated under 4.0');
    }
    if (p.businessStatus && p.businessStatus !== 'OPERATIONAL') fails.push('not operating');

    const km = roadKm(ctx.origin, p);
    if (km > O.km) fails.push('beyond ' + O.km + ' km');
    const fam = familyOf(p, ov);
    if (ctx.cuisineFilter && fam !== ctx.cuisineFilter) fails.push('not the cuisine you asked for');

    const cost = costForTwo(p);
    const fit = fitScore(p, ctx.mode, ctx.occasion);
    const cons = consistency(p);
    const parts = {
      quality: quality(p),
      fit: fit.points,
      consistency: cons.points,
      veg: veg.points,
      distance: distancePts(km, O.drive),
      novelty: ctx.cuisineFilter ? 0 : noveltyPts(fam, ctx.shares),
      budget: budgetPts(cost, O.band),
      deal: 0
    };
    let adj = 0;
    const want = ctx.wantKeys.has(p.key) || ctx.wantNames.has(normName(p.name));
    if (want) adj += 10;
    const newFind = isNewFind(p);
    if (newFind) adj += 4;
    if (regular) {
      if (been.verdict === 'Love') adj += 5;
      if (been.lastVisit && daysBetween(been.lastVisit, ctx.now) < 21) adj -= 8;
    }
    const total = Math.round(Object.values(parts).reduce((a, b) => a + b, 0) + adj);
    return { p, key: p.key, total, parts, adj, fails, veg, open, km, fam, cost, fit, cons, want, newFind, regular };
  }

  function normName(s) { return lower(s).replace(/[^a-z0-9]/g, ''); }

  /* Choose three picks from scored candidates (skill Step 3, "The three picks"). */
  function pickThree(scored, ctx) {
    const ok = scored.filter(s => !s.fails.length);
    // Worth a drive: a place over 10 km must beat the best nearby rating by 0.2.
    const nearBest = Math.max(0, ...ok.filter(s => s.km <= 10 && s.p.rating).map(s => s.p.rating));
    const pool = ok.filter(s => s.km <= 10 || !s.p.rating || s.p.rating >= nearBest + 0.2).sort((a, b) => b.total - a.total);
    const picks = [];
    const used = new Set(), fams = new Set();
    let mixed = 0, regulars = 0;
    const canAdd = s => !used.has(s.key) && (s.veg.pure || mixed < 1) && (!s.regular || regulars < 1);
    const add = (s, slot) => { picks.push({ slot, s }); used.add(s.key); fams.add(s.fam); if (!s.veg.pure) mixed++; if (s.regular) regulars++; };
    const nextFam = (cands, top) => cands.find(s => canAdd(s) && !fams.has(s.fam) && s.total >= top - 12) || cands.find(canAdd);

    // Slot 1: top score (a Want to go place that passes gates takes slot 1 or 2).
    const want = pool.filter(s => s.want && canAdd(s));
    const first = ctx.mood === 'familiar' ? pool.find(canAdd) : (pool.find(s => canAdd(s) && !s.regular) || pool.find(canAdd));
    if (!first) return picks;
    add(first, 'Top score');
    // Slot 2: best mode fit from a new family, or the best Want to go place.
    const byFit = pool.filter(canAdd).sort((a, b) => b.fit.points - a.fit.points || b.total - a.total);
    const second = want.find(canAdd) || byFit.find(s => !fams.has(s.fam) && s.total >= first.total - 25) || byFit[0];
    if (second) add(second, second.want ? 'From your list' : 'Best for ' + MODES[ctx.mode].label.toLowerCase());
    // Slot 3: hidden find from a third family.
    const finds = pool.filter(s => canAdd(s) && s.newFind);
    const third = finds.find(s => !fams.has(s.fam)) || nextFam(pool.filter(canAdd), (second || first).total) || finds[0];
    if (third) add(third, third.newFind ? 'Hidden find' : 'Something different');

    // Variety check: one comfort family and one rarely tried family, when he has history and named no cuisine.
    if (!ctx.cuisineFilter && ctx.shares.total >= 5 && picks.length === 3) {
      const rare = f => ctx.shares.share(f) < 0.10 && !ctx.shares.top.includes(f);
      if (!picks.some(x => rare(x.s.fam))) {
        const alt = pool.find(s => !used.has(s.key) && rare(s.fam) && s.total >= picks[2].s.total - 12 && (s.veg.pure || mixed - (picks[2].s.veg.pure ? 0 : 1) < 1));
        if (alt) { used.delete(picks[2].s.key); picks[2] = { slot: 'New to you', s: alt }; used.add(alt.key); }
      }
      if (!picks.some(x => ctx.shares.top.includes(x.s.fam))) {
        const alt = pool.find(s => !used.has(s.key) && ctx.shares.top.includes(s.fam) && s.total >= picks[1].s.total - 12 && s.veg.pure);
        if (alt) { used.delete(picks[1].s.key); picks[1] = { slot: 'One you know you like', s: alt }; used.add(alt.key); }
      }
    }
    return picks;
  }

  function whyLine(s) {
    const bits = [];
    if (s.fit.matched.length) bits.push('reviews mention ' + s.fit.matched.join(', '));
    if (s.cons.issues.length) bits.push('watch for: ' + s.cons.issues.join(', '));
    if (s.newFind) bits.push('good and not yet famous');
    if (s.want) bits.push('on your Want to go list');
    if (s.regular) bits.push('your regular');
    if (!s.open.known) bits.push('hours not listed, call first');
    if (s.p.ratingCount == null) bits.push('no ratings in OpenStreetMap mode');
    return bits.join('. ');
  }

  const api = { FAMILIES, OCCASIONS, MODES, SLOTS, slotFor, defaultWhen, haversineKm, roadKm, googleIntervals, osmIntervals, openCheck,
    weekMinute, fmtTime, costForTwo, familyOf, vegInfo, modeEligible, fitScore, consistency, quality, familyShares, noveltyPts,
    budgetPts, scorePlace, pickThree, whyLine, normName };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.Engine = api;
})(typeof window !== 'undefined' ? window : globalThis);
