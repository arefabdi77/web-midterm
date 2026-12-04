// api addresses
const GEO_URL = "https://geocoding-api.open-meteo.com/v1/search";
const WEATHER_URL = "https://api.open-meteo.com/v1/forecast";

// storage keys and cache life
const CACHE_KEY = "weather-cache";
const RECENT_KEY = "weather-recent";
const UNIT_KEY = "weather-unit";
const CACHE_TIME = 30 * 60 * 1000;

// place type from geocoding feature_code -> [persian label, priority]
// lower priority number means a more important place (city before village)
const PLACE_TYPES = {
  PPLC: ["پایتخت", 0],
  PPLA: ["مرکز استان", 1],
  PPLA2: ["مرکز شهرستان", 2],
  PPLA3: ["مرکز بخش", 3],
  PPLA4: ["مرکز دهستان", 4],
  PPL: ["شهر", 5],
  PPLX: ["محله", 6],
  PPLL: ["آبادی", 6],
  ADM1: ["استان", 7],
  ADM2: ["شهرستان", 8],
  ADM3: ["بخش", 9],
  MT: ["کوه", 10],
  MTS: ["کوه", 10],
  AIRP: ["فرودگاه", 10],
};

// find persian label and priority for a place type
function placeType(code) {
  return PLACE_TYPES[code] || ["", 10];
}

// important places first
function byPlaceType(a, b) {
  return placeType(a.feature_code)[1] - placeType(b.feature_code)[1];
}

// drop near-duplicates of the same place, keeping the most important one
// ponytail: 0.25 degree box, widen if villages with one name in one province get merged
function uniquePlaces(cities) {
  const kept = [];
  cities.forEach((city) => {
    const near = kept.some(
      (other) =>
        other.name === city.name &&
        other.admin1 === city.admin1 &&
        other.country === city.country &&
        Math.abs(other.latitude - city.latitude) < 0.25 &&
        Math.abs(other.longitude - city.longitude) < 0.25
    );
    if (!near) kept.push(city);
  });
  return kept;
}

// weather code -> [persian text, icon]
const CODES = {
  0: ["صاف", "☀️"],
  1: ["کمی ابری", "🌤️"],
  2: ["کمی ابری", "⛅"],
  3: ["ابری", "☁️"],
  45: ["مه", "🌫️"],
  48: ["مه", "🌫️"],
  51: ["نم نم باران", "🌦️"],
  53: ["نم نم باران", "🌦️"],
  55: ["نم نم باران", "🌧️"],
  56: ["نم نم باران", "🌧️"],
  57: ["نم نم باران", "🌧️"],
  61: ["باران", "🌧️"],
  63: ["باران", "🌧️"],
  65: ["باران", "🌧️"],
  66: ["باران", "🌧️"],
  67: ["باران", "🌧️"],
  71: ["برف", "🌨️"],
  73: ["برف", "❄️"],
  75: ["برف", "❄️"],
  77: ["برف", "🌨️"],
  80: ["رگبار باران", "🌦️"],
  81: ["رگبار باران", "🌧️"],
  82: ["رگبار باران", "⛈️"],
  85: ["رگبار برف", "🌨️"],
  86: ["رگبار برف", "❄️"],
  95: ["رعد و برق", "⛈️"],
  96: ["رعد و برق", "⛈️"],
  99: ["رعد و برق", "⛈️"],
};

// page state
const state = {
  unit: "c",
  city: null,
  data: null,
  age: null,
  stale: false,
};

// small helper for elements
function el(id) {
  return document.getElementById(id);
}

// find text and icon for a code
function weatherInfo(code) {
  return CODES[code] || ["نامشخص", "❔"];
}

// show or hide the search button loader
function setLoading(loading) {
  el("search-btn").disabled = loading;
  el("search-btn").textContent = loading ? "..." : "جستجو";
}

// show one message on the page
function showMessage(text) {
  el("message").textContent = text;
  el("message").hidden = false;
}

// hide the page message
function hideMessage() {
  el("message").hidden = true;
}

// make a short cache key from coordinates
function cacheKey(city) {
  return city.latitude.toFixed(3) + "," + city.longitude.toFixed(3);
}

// read all cached weather
function readCache() {
  try {
    return JSON.parse(localStorage.getItem(CACHE_KEY)) || {};
  } catch {
    return {};
  }
}

// save one weather response with time
function saveCache(key, data) {
  const all = readCache();
  all[key] = { time: Date.now(), data: data };
  localStorage.setItem(CACHE_KEY, JSON.stringify(all));
}

// read recent cities list
function readRecent() {
  try {
    return JSON.parse(localStorage.getItem(RECENT_KEY)) || [];
  } catch {
    return [];
  }
}

// put a city at top of recent list
function saveRecent(city) {
  const key = cacheKey(city);
  const list = readRecent().filter((item) => cacheKey(item) !== key);
  list.unshift(city);
  localStorage.setItem(RECENT_KEY, JSON.stringify(list.slice(0, 5)));
  renderRecent();
}

// show city buttons under the form
function renderRecent() {
  const box = el("recent");
  const list = readRecent();
  box.innerHTML = "";
  box.hidden = list.length === 0;

  list.forEach((city) => {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "recent-btn";
    btn.textContent = city.name;
    btn.addEventListener("click", () => openCity(city));
    box.appendChild(btn);
  });
}

// show city name list for user choice
function renderResults(cities) {
  const list = el("results");
  list.innerHTML = "";

  cities.forEach((city) => {
    const item = document.createElement("li");
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "result-btn";

    const type = placeType(city.feature_code)[0];

    let label = city.name;
    if (type) label += " (" + type + ")";
    if (city.admin1) label += " — " + city.admin1;
    if (city.country) label += "، " + city.country;
    btn.textContent = label;

    btn.addEventListener("click", () => openCity(city));
    item.appendChild(btn);
    list.appendChild(item);
  });

  list.hidden = false;
}

// keep a text as one left to right run
function ltr(text) {
  return "\u2066" + text + "\u2069";
}

// show numbers with persian digits
function fa(value, digits) {
  return Number(value).toLocaleString("fa-IR", { maximumFractionDigits: digits || 0 });
}

// make a temperature text in c or f
function tempText(celsius) {
  const value = state.unit === "f" ? (celsius * 9) / 5 + 32 : celsius;
  return fa(value) + (state.unit === "f" ? "°F" : "°C");
}

// draw the big current weather card
function renderCurrent() {
  const city = state.city;
  const now = state.data.current;
  const info = weatherInfo(now.weather_code);

  el("city-title").textContent = city.name + "، " + (city.country || "");
  el("current-desc").textContent = info[0];
  el("current-icon").textContent = info[1];
  el("current-temp").textContent = ltr(tempText(now.temperature_2m));
  el("current-feels").textContent = "دمای محسوس " + ltr(tempText(now.apparent_temperature));
  el("humidity").textContent = fa(now.relative_humidity_2m) + "٪";
  el("wind").textContent = fa(now.wind_speed_10m, 1) + " کیلومتر بر ساعت";

  const card = el("current");
  card.classList.toggle("day", now.is_day === 1);
  card.classList.toggle("night", now.is_day !== 1);
  card.hidden = false;

  el("stale-badge").hidden = !state.stale;

  const note = el("cache-note");
  if (state.age === null) {
    note.hidden = true;
  } else {
    note.textContent = "این داده از حافظه موقت آمد (" + fa(state.age) + " دقیقه پیش).";
    note.hidden = false;
  }
}

// draw the seven day cards
function renderForecast() {
  const daily = state.data.daily;
  const box = el("forecast");
  box.innerHTML = "";

  daily.time.forEach((day, i) => {
    const info = weatherInfo(daily.weather_code[i]);
    const name =
      i === 0
        ? "امروز"
        : new Date(day + "T00:00:00").toLocaleDateString("fa-IR", { weekday: "long" });

    const card = document.createElement("div");
    card.className = "day-card";
    card.title = info[0];

    const title = document.createElement("span");
    title.className = "day-name";
    title.textContent = name;

    const icon = document.createElement("span");
    icon.className = "day-icon";
    icon.textContent = info[1];

    const temp = document.createElement("span");
    temp.className = "day-temp";
    temp.textContent = ltr(
      tempText(daily.temperature_2m_max[i]) + " / " + tempText(daily.temperature_2m_min[i])
    );

    const rain = document.createElement("span");
    rain.className = "day-rain";
    rain.textContent = "بارش " + fa(daily.precipitation_probability_max[i]) + "٪";

    card.append(title, icon, temp, rain);
    box.appendChild(card);
  });

  el("forecast-wrap").hidden = false;
}

// hide the weather parts
function hideWeather() {
  el("current").hidden = true;
  el("cache-note").hidden = true;
  el("forecast-wrap").hidden = true;
}

// paint data for one city
function showCity(city, data, age, stale) {
  state.city = city;
  state.data = data;
  state.age = age;
  state.stale = stale;
  renderCurrent();
  renderForecast();
}

// get city list from the first api
async function searchCity(name) {
  const url = GEO_URL + "?name=" + encodeURIComponent(name) + "&count=10&language=fa";
  const res = await fetch(url);
  if (!res.ok) throw new Error("bad response");
  const json = await res.json();
  return uniquePlaces((json.results || []).sort(byPlaceType));
}

// get weather from the second api
async function loadWeather(city) {
  const url =
    WEATHER_URL +
    "?latitude=" + city.latitude +
    "&longitude=" + city.longitude +
    "&current=temperature_2m,apparent_temperature,relative_humidity_2m,wind_speed_10m,weather_code,is_day" +
    "&daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max" +
    "&timezone=auto&forecast_days=7";
  const res = await fetch(url);
  if (!res.ok) throw new Error("bad response");
  return res.json();
}

// load one city, from cache or api
async function openCity(city) {
  hideMessage();
  el("results").hidden = true;
  el("city-input").value = city.name;
  setLoading(true);

  const key = cacheKey(city);
  const entry = readCache()[key];
  const fresh = entry && Date.now() - entry.time < CACHE_TIME;

  state.city = city;
  saveRecent(city);

  if (fresh) {
    const age = Math.floor((Date.now() - entry.time) / 60000);
    showCity(city, entry.data, age, false);
    setLoading(false);
    return;
  }

  try {
    const data = await loadWeather(city);
    saveCache(key, data);
    showCity(city, data, null, false);
  } catch {
    if (entry) {
      const age = Math.floor((Date.now() - entry.time) / 60000);
      showCity(city, entry.data, age, true);
      showMessage("سرویس در دسترس نیست، داده‌ی قدیمی را می‌بینید.");
    } else {
      showMessage("گرفتن اطلاعات هوا ممکن نشد. دوباره تلاش کنید.");
    }
  } finally {
    setLoading(false);
  }
}

// search on form submit
el("search-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  hideMessage();
  el("results").hidden = true;

  const name = el("city-input").value.trim();
  if (!name) {
    showMessage("نام شهر را وارد کنید.");
    return;
  }

  setLoading(true);
  hideWeather();

  try {
    const cities = await searchCity(name);

    if (cities.length === 0) {
      showMessage("شهری با این نام پیدا نشد.");
    } else if (cities.length === 1) {
      await openCity(cities[0]);
    } else {
      renderResults(cities);
    }
  } catch {
    showMessage("جستجوی شهر ممکن نشد. اتصال اینترنت را بررسی کنید.");
  } finally {
    setLoading(false);
  }
});

// show the active unit on the button
function renderUnit() {
  el("unit-btn").textContent = state.unit === "c" ? "°C" : "°F";
}

// change unit and repaint
el("unit-btn").addEventListener("click", () => {
  state.unit = state.unit === "c" ? "f" : "c";
  localStorage.setItem(UNIT_KEY, state.unit);
  renderUnit();

  if (state.data) {
    renderCurrent();
    renderForecast();
  }
});

// start the app
function init() {
  state.unit = localStorage.getItem(UNIT_KEY) === "f" ? "f" : "c";
  renderUnit();
  renderRecent();
}

init();
