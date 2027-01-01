import { D, LOCALE, h, icon, t, weatherCity } from '../main.js';

const HOUR = 3600000;
const clock = stamp => new Date(stamp).toISOString().slice(11, 16);
const dateLabel = (stamp, options) => new Date(stamp).toLocaleDateString(LOCALE, { timeZone: 'UTC', ...options });
const word = key => t('w.stars.' + key);
const percent = n => Number.isFinite(n) && n >= 0 && n <= 100 ? n : null;

// Open-Meteo's times are wall-clock labels at the chosen city. UTC here is just arithmetic on those labels,
// independent of the phone's zone. Step through real hours so a spring clock change isn't a missing forecast.
function localClock(weather, now) {
  if (weather.timezone) {
    try {
      const fmt = new Intl.DateTimeFormat('en-GB', { timeZone: weather.timezone, year: 'numeric', month: '2-digit',
        day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
      return ms => {
        const p = {};
        for (const part of fmt.formatToParts(ms)) p[part.type] = Number(part.value);
        return Date.UTC(p.year, p.month - 1, p.day, p.hour % 24, p.minute);
      };
    } catch (_) { /* A WebView may lack this time zone. Use the forecast's current local time. */ }
  }
  const offset = Date.parse(weather.current?.time + 'Z') - now;
  return ms => ms + offset;
}

export function nights(weather) {
  const hr = weather.hourly;
  if (!Array.isArray(hr?.time) || !hr.time.length) return [];
  const now = Date.now(), local = localClock(weather, now), here = local(now);
  const first = Date.parse(hr.time[0] + 'Z'), end = Date.parse(hr.time[hr.time.length - 1] + 'Z');
  if (![first, end, here].every(Number.isFinite)) return [];
  const rows = new Map(), groups = new Map();
  hr.time.forEach((time, i) => {
    const stamp = Date.parse(time + 'Z');
    if (!rows.has(stamp)) rows.set(stamp, []);
    rows.get(stamp).push(i);
  });

  // Group noon to noon. A real hole in the time axis must break a run just like a null percentage.
  const start = now - here % HOUR;
  // During the second occurrence of a repeated hour, its first reading has already passed.
  if (local(start - HOUR) === local(start)) rows.get(local(start))?.shift();
  for (let j = 0; j < 7 * 24 + 1; j++) {
    const ms = start + j * HOUR, stamp = local(ms);
    if (stamp > end) break;
    if (stamp < first) continue;
    const i = rows.get(stamp)?.shift();
    if (hr.is_day?.[i] === 1) continue;
    const key = Math.floor((stamp - 12 * HOUR) / (24 * HOUR)) * 24 * HOUR;
    const cloud = percent(hr.cloud_cover?.[i]), rain = percent(hr.precipitation_probability?.[i]);
    const missing = hr.is_day?.[i] !== 0 || cloud == null || rain == null;
    const until = local(ms + HOUR);
    // A window ending at the same clock reading would look like zero minutes at the autumn change.
    const good = !missing && cloud <= 30 && rain <= 20 && until > stamp;
    if (!groups.has(key)) groups.set(key, { key, hours: [], best: [], missing: false });
    const night = groups.get(key);
    night.hours.push({ stamp, until, cloud, rain, missing, good });
    if (missing) night.missing = true;
  }
  for (const night of groups.values()) {
    let run = [];
    for (const hour of night.hours) {
      if (!hour.good || (run.length && run[run.length - 1].until !== hour.stamp)) run = [];
      if (hour.good) run.push(hour);
      if (run.length > night.best.length) night.best = run;
    }
  }
  return [...groups.values()];
}

function button(cls, label, action, ...kids) {
  const el = h('button', cls, kids);
  el.setAttribute('aria-label', label);
  el.onclick = action;
  return el;
}

export function stargazing(box) {
  box.classList.add('fc-stars');
  const head = h('div', 'w-title'), nav = h('div', 'stars-nav');
  const summary = h('div', 'stars-summary'), chart = h('div', 'stars-chart');
  box.append(head, nav, summary, chart);
  let selected, nightsHere = [];
  summary.setAttribute('aria-live', 'polite');

  function draw(night) {
    selected = night.key;
    const at = nightsHere.indexOf(night);
    const day = n => dateLabel(n.key, { weekday: 'short', day: 'numeric', month: 'short' });
    const step = delta => {
      const dest = nightsHere[(at + delta + nightsHere.length) % nightsHere.length];
      const arrow = button('stars-step', day(dest), () => draw(dest), delta < 0 ? '‹' : '›');
      arrow.disabled = nightsHere.length === 1;
      return arrow;
    };
    nav.replaceChildren(step(-1), h('b', 'stars-date', day(night)), ...nightsHere.map(n => {
      const chip = button('stars-night', day(n), () => draw(n),
        dateLabel(n.key, { weekday: 'short', day: 'numeric' }));
      chip.setAttribute('aria-pressed', String(n === night));
      chip.classList.toggle('has-window', n.best.length > 0);
      return chip;
    }), step(1));
    const { hours, best } = night;
    const value = n => n == null ? '—' : n + '%';
    const details = (cloud, rain, limit) => {
      const mark = limit ? ' ≤ ' : ' ';
      return word('cloud') + mark + value(cloud) + ' · ' + word('rain') + mark + value(rain);
    };
    let picked;
    function describe(hour) {
      if (picked) picked.setAttribute('aria-pressed', 'false');
      picked = null;
      let label, reason;
      if (hour) {
        label = dateLabel(hour.stamp, { day: 'numeric', month: 'short' }) + ' · ' + clock(hour.stamp);
        reason = hour.missing ? word('missing') : details(hour.cloud, hour.rain, false);
      } else if (best.length) {
        label = clock(best[0].stamp) + '–' + clock(best[best.length - 1].until);
        reason = details(Math.max(...best.map(s => s.cloud)), Math.max(...best.map(s => s.rain)), true);
      } else {
        label = word(night.missing ? 'missing' : 'poor');
      }
      summary.replaceChildren(h('strong', '', label), h('span', hour?.missing ? 'stars-alert' : '', reason));
      summary.classList.toggle('suggested', !hour && !!best.length);
    }
    describe();
    const columns = hours.map(hour => {
      const time = clock(hour.stamp);
      const label = dateLabel(hour.stamp, { weekday: 'long', day: 'numeric', month: 'long' }) + ' ' + time + ' · ' +
        (hour.missing ? word('missing') : details(hour.cloud, hour.rain, false));
      const fill = h('i');
      if (!hour.missing) fill.style.height = hour.cloud + '%';
      const cell = button('stars-hour', label, () => {
        if (picked === cell) { describe(); return; }
        describe(hour);
        picked = cell;
        cell.setAttribute('aria-pressed', 'true');
      }, h('b', '', time), h('div', 'stars-bar', hour.missing ? null : fill),
        h('span', '', icon('cloudy'), value(hour.cloud)), h('span', 'stars-rain', icon('droplet'), value(hour.rain)));
      cell.title = label;
      cell.classList.toggle('in-window', best.includes(hour));
      cell.classList.toggle('unknown', hour.missing);
      cell.setAttribute('aria-pressed', 'false');
      return cell;
    });
    chart.replaceChildren(...columns);
    // Keep the suggested hours in view even on a narrow card.
    const focus = chart.querySelector('.in-window');
    chart.scrollLeft = focus ? Math.max(0, focus.offsetLeft - chart.clientWidth / 3) : 0;
    chart.scrollTop = focus ? Math.max(0, focus.offsetTop - chart.clientHeight / 3) : 0;
  }
  return {
    needs: ['weather', 'cloudCover'],
    update(kind) {
      if (kind === 'cloudCover') return;
      const w = D.weather;
      head.replaceChildren(icon('moon'), word('title'), h('span', 'w-sub', weatherCity()));
      nightsHere = w ? nights(w) : [];
      if (nightsHere.length) draw(nightsHere.find(n => n.key === selected) || nightsHere[0]);
      else {
        nav.replaceChildren();
        chart.replaceChildren();
        const flags = w?.hourly?.is_day;
        const daylight = flags?.length && flags.length === w.hourly.time?.length && flags.every(v => v === 1);
        summary.replaceChildren(w ? word(daylight ? 'daylight' : 'missing')
          : t(w === null ? 'w.loading' : 'w.weatherUnavailable'));
      }
    },
  };
}
