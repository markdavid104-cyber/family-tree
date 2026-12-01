import { initializeApp } from "https://www.gstatic.com/firebasejs/12.19.0/firebase-app.js";
import {
  getAuth, GoogleAuthProvider, signInWithPopup, signInWithRedirect,
  signOut, onAuthStateChanged,
} from "https://www.gstatic.com/firebasejs/12.19.0/firebase-auth.js";
import {
  getFirestore, collection, doc, getDoc, getDocs, setDoc, deleteDoc, onSnapshot,
  serverTimestamp, writeBatch, query, orderBy, limit, where, Timestamp,
} from "https://www.gstatic.com/firebasejs/12.19.0/firebase-firestore.js";

const firebaseConfig = {
  apiKey: "AIzaSyBkMe2b2rFcr8_-9YHVQD6CBt22S7J8CLw",
  authDomain: "family-tree-1e3db.firebaseapp.com",
  projectId: "family-tree-1e3db",
  storageBucket: "family-tree-1e3db.firebasestorage.app",
  messagingSenderId: "907453025881",
  appId: "1:907453025881:web:351f55ad5e83cc7af1ab48",
};
const ADMIN_EMAIL = "markdavid104@gmail.com";

const fbApp = initializeApp(firebaseConfig);
const auth = getAuth(fbApp);
const db = getFirestore(fbApp);

(() => {
  "use strict";

  const MONTHS = ["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"];

  // Static place -> [lat, lon] lookup, since the published page can't call a
  // live geocoding API. Seeded with Tamil Nadu towns, major Indian cities,
  // and common diaspora destinations. Add more here as new places appear.
  const PLACE_COORDS = {
    "thiruthangal": [9.4776, 77.8062],
    "sivakasi": [9.4491, 77.7962],
    "rajapalayam": [9.4520, 77.5540],
    "virudhunagar": [9.5851, 77.9573],
    "tenkasi": [8.9598, 77.3152],
    "tirunelveli": [8.7139, 77.7567],
    "nagercoil": [8.1780, 77.4346],
    "kanyakumari": [8.0883, 77.5385],
    "madurai": [9.9252, 78.1198],
    "dindigul": [10.3624, 77.9695],
    "theni": [10.0104, 77.4768],
    "karur": [10.9601, 78.0766],
    "trichy": [10.7905, 78.7047],
    "tiruchirappalli": [10.7905, 78.7047],
    "thanjavur": [10.7870, 79.1378],
    "kumbakonam": [10.9601, 79.3788],
    "kanchipuram": [12.8342, 79.7036],
    "cuddalore": [11.7480, 79.7714],
    "villupuram": [11.9401, 79.4861],
    "namakkal": [11.2189, 78.1677],
    "salem": [11.6643, 78.1460],
    "erode": [11.3410, 77.7172],
    "coimbatore": [11.0168, 76.9558],
    "kotagiri": [11.4237, 76.8647],
    "ooty": [11.4064, 76.6932],
    "udhagamandalam": [11.4064, 76.6932],
    "vellore": [12.9165, 79.1325],
    "thoothukudi": [8.7642, 78.1348],
    "tuticorin": [8.7642, 78.1348],
    "chennai": [13.0827, 80.2707],
    "bangalore": [12.9716, 77.5946],
    "bengaluru": [12.9716, 77.5946],
    "mumbai": [19.0760, 72.8777],
    "delhi": [28.7041, 77.1025],
    "hyderabad": [17.3850, 78.4867],
    "kolkata": [22.5726, 88.3639],
    "pune": [18.5204, 73.8567],
    "kochi": [9.9312, 76.2673],
    "tamil nadu": [11.1271, 78.6569],
    "kerala": [10.8505, 76.2711],
    "india": [20.5937, 78.9629],
    "new york": [40.7128, -74.0060],
    "san francisco": [37.7749, -122.4194],
    "chicago": [41.8781, -87.6298],
    "dallas": [32.7767, -96.7970],
    "houston": [29.7604, -95.3698],
    "london": [51.5074, -0.1278],
    "sydney": [-33.8688, 151.2093],
    "melbourne": [-37.8136, 144.9631],
    "dubai": [25.2048, 55.2708],
    "singapore": [1.3521, 103.8198],
    "toronto": [43.6532, -79.3832],
    "united states": [39.8283, -98.5795],
    "usa": [39.8283, -98.5795],
    "united kingdom": [54.0, -2.0],
    "canada": [56.1304, -106.3468],
    "australia": [-25.2744, 133.7751],
    "uae": [23.4241, 53.8478],
  };

  // Offline fallback only: most specific comma-separated part first ("Chennai"
  // before "Tamil Nadu"), then whole-word matches, so "Indianapolis" can't hit "india".
  function geocodePlace(text) {
    if (!text) return null;
    const has = (k) => Object.prototype.hasOwnProperty.call(PLACE_COORDS, k);
    const parts = text.toLowerCase().split(",").map((s) => s.trim()).filter(Boolean);
    for (const part of parts) if (has(part)) return PLACE_COORDS[part];
    const keys = Object.keys(PLACE_COORDS).sort((a, b) => b.length - a.length);
    for (const part of parts) {
      for (const k of keys) {
        if (new RegExp("\\b" + k.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "\\b").test(part)) return PLACE_COORDS[k];
      }
    }
    return null;
  }

  // Online lookup via OpenStreetMap's Nominatim, used when a place is saved or
  // imported (never on page load). Results are cached and requests are spaced
  // at 1/second, per Nominatim's usage policy.
  const GEOCACHE_KEY = "familyTreeGeocache";
  const SETTLEMENT_TYPES = new Set(["city", "town", "village", "suburb", "hamlet", "locality", "neighbourhood"]);
  let geocacheMem = null;
  let lastGeocodeAt = 0;

  function geocacheLoad() {
    if (geocacheMem) return geocacheMem;
    try { geocacheMem = JSON.parse(localStorage.getItem(GEOCACHE_KEY) || "{}"); } catch (e) { geocacheMem = {}; }
    return geocacheMem;
  }

  async function geocodeOnline(text) {
    const key = (text || "").trim().toLowerCase();
    if (!key) return null;
    const cache = geocacheLoad();
    if (Object.prototype.hasOwnProperty.call(cache, key)) return cache[key];
    const wait = Math.max(0, lastGeocodeAt + 1100 - Date.now());
    if (wait) await new Promise((r) => setTimeout(r, wait));
    lastGeocodeAt = Date.now();
    try {
      const res = await fetch("https://nominatim.openstreetmap.org/search?" + new URLSearchParams({ q: text.trim(), format: "json", limit: "5" }));
      if (!res.ok) return null;
      const results = await res.json();
      const pick = results.find((r) => r.class === "place" && SETTLEMENT_TYPES.has(r.type)) || results[0];
      const out = pick ? { lat: parseFloat(pick.lat), lon: parseFloat(pick.lon), label: pick.display_name } : null;
      cache[key] = out;
      try { localStorage.setItem(GEOCACHE_KEY, JSON.stringify(cache)); } catch (e) {}
      return out;
    } catch (e) {
      return null;
    }
  }

  function coordsFor(p, which) {
    const text = which === "birth" ? p.birthPlace : p.residence;
    const stored = which === "birth" ? p.birthCoords : p.residenceCoords;
    if (!text) return null;
    if (stored && typeof stored.lat === "number" && typeof stored.lon === "number") return [stored.lat, stored.lon];
    return geocodePlace(text);
  }

  let PEOPLE = {};
  let ROOT_ID = "START";
  let GENERATIONS = {};

  const state = {
    view: "explorer",
    focusId: null,
    history: [],
    historyIndex: -1,
    sortKey: "name",
  };

  // ---------------- Utilities ----------------

  function formatDate(d) {
    if (!d) return null;
    const s = String(d).padEnd(8, "0");
    const year = parseInt(s.slice(0, 4), 10);
    const month = parseInt(s.slice(4, 6), 10);
    const day = parseInt(s.slice(6, 8), 10);
    if (!year) {
      // Birthday known without the year, e.g. "12 May".
      if (month >= 1 && month <= 12 && day >= 1 && day <= 31) return `${day} ${MONTHS[month - 1]}`;
      return null;
    }
    if (month >= 1 && month <= 12) {
      if (day >= 1 && day <= 31) return `${day} ${MONTHS[month - 1]} ${year}`;
      return `${MONTHS[month - 1]} ${year}`;
    }
    return `${year}`;
  }

  function yearOf(d) {
    if (!d) return null;
    const y = parseInt(String(d).slice(0, 4), 10);
    return y || null;
  }

  function lifespanText(p) {
    const by = yearOf(p.birthDate);
    const dy = yearOf(p.deathDate);
    if (p.deceased || dy) {
      if (by && dy) return `${by}–${dy}`;
      if (by) return `b. ${by}`;
      if (dy) return `d. ${dy}`;
      return "deceased";
    }
    if (by) return `b. ${by}`;
    const bd = formatDate(p.birthDate);
    if (bd) return `b. ${bd}`;
    return "";
  }

  function shortName(p) {
    if (!p) return "Unknown";
    return p.nickname || p.firstName || "(Unknown)";
  }

  function fullName(p) {
    if (!p) return "Unknown";
    let name = "";
    if (p.title) name += p.title + " ";
    name += p.firstName || "";
    if (p.maidenName) name += p.gender === "f" ? ` (née ${p.maidenName})` : ` (born ${p.maidenName})`;
    if (p.lastName) name += " " + p.lastName;
    return name.trim() || "(Unknown)";
  }

  function personById(id) {
    return id ? PEOPLE[id] : null;
  }

  function getSiblings(id) {
    const p = PEOPLE[id];
    if (!p) return [];
    if (!p.motherId && !p.fatherId) return [];
    const result = new Set();
    Object.values(PEOPLE).forEach((other) => {
      if (other.id === id) return;
      if (
        (p.motherId && other.motherId === p.motherId) ||
        (p.fatherId && other.fatherId === p.fatherId)
      ) {
        result.add(other.id);
      }
    });
    return Array.from(result).sort(byBirth);
  }

  function byBirth(aId, bId) {
    const a = PEOPLE[aId], b = PEOPLE[bId];
    const ay = (a && yearOf(a.birthDate)) || 9999;
    const by_ = (b && yearOf(b.birthDate)) || 9999;
    return ay - by_;
  }

  function computeGenerations() {
    const gen = {};
    const queue = [[ROOT_ID, 0]];
    gen[ROOT_ID] = 0;
    while (queue.length) {
      const [id, g] = queue.shift();
      const p = PEOPLE[id];
      if (!p) continue;
      (p.childrenIds || []).forEach((cid) => {
        if (!(cid in gen)) { gen[cid] = g + 1; queue.push([cid, g + 1]); }
      });
      [p.motherId, p.fatherId].forEach((pid) => {
        if (pid && !(pid in gen)) { gen[pid] = g - 1; queue.push([pid, g - 1]); }
      });
      (p.partners || []).forEach((sp) => {
        if (sp.id && !(sp.id in gen)) { gen[sp.id] = g; queue.push([sp.id, g]); }
      });
    }
    return gen;
  }

  function countDescendants(id, seen) {
    seen = seen || new Set();
    if (seen.has(id)) return 0;
    seen.add(id);
    const p = PEOPLE[id];
    if (!p) return 0;
    let count = 0;
    (p.childrenIds || []).forEach((cid) => {
      count += 1 + countDescendants(cid, seen);
    });
    return count;
  }

  // ---------------- Routing / history ----------------

  function navigateTo(id, opts) {
    opts = opts || {};
    if (!PEOPLE[id]) return;
    if (!opts.silent) {
      state.history = state.history.slice(0, state.historyIndex + 1);
      state.history.push(id);
      state.historyIndex = state.history.length - 1;
    }
    state.focusId = id;
    state.view = "explorer";
    activateViewUI("explorer");
    syncHash();
    render();
  }

  function goBack() {
    if (state.historyIndex > 0) {
      state.historyIndex -= 1;
      state.focusId = state.history[state.historyIndex];
      syncHash();
      render();
    }
  }

  function goForward() {
    if (state.historyIndex < state.history.length - 1) {
      state.historyIndex += 1;
      state.focusId = state.history[state.historyIndex];
      syncHash();
      render();
    }
  }

  function syncHash() {
    const h = `#${state.view}/${state.focusId || ""}`;
    if (location.hash !== h) history.replaceState(null, "", h);
  }

  function readHash() {
    const m = location.hash.match(/^#(\w+)\/([\w-]*)/);
    if (!m) return null;
    return { view: m[1], id: m[2] || null };
  }

  // ---------------- Person card ----------------

  function genderClass(p) {
    if (!p) return "u";
    return p.gender === "m" ? "m" : p.gender === "f" ? "f" : "u";
  }

  function personCard(id, opts) {
    opts = opts || {};
    const p = PEOPLE[id];
    const div = document.createElement("div");
    if (!p) {
      div.className = "person-card ghost";
      div.textContent = "Unknown";
      return div;
    }
    div.className = `person-card gender-${genderClass(p)}${opts.focused ? " focused" : ""}${opts.sibling ? " sibling" : ""}${p.deceased ? " deceased" : ""}`;
    if (THUMBS[id]) {
      const im = document.createElement("img");
      im.className = "pc-photo";
      im.src = THUMBS[id];
      im.alt = "";
      div.appendChild(im);
    }
    const name = document.createElement("div");
    name.className = "pc-name";
    name.textContent = shortName(p);
    const sub = document.createElement("div");
    sub.className = "pc-sub";
    sub.textContent = [p.lastName, lifespanText(p)].filter(Boolean).join(" · ");
    div.appendChild(name);
    div.appendChild(sub);
    const me = knownMeId();
    if (me) {
      const relEl = document.createElement("div");
      relEl.className = "pc-rel";
      if (me === id) relEl.textContent = "You";
      else {
        const w = relationWays(me, id)[0];
        if (w) { relEl.textContent = relCompact(w); relEl.title = "Your " + relShort(w); }
      }
      if (relEl.textContent) div.appendChild(relEl);
    }
    div.addEventListener("click", () => {
      if (opts.focused) openModal(id);
      else navigateTo(id);
    });
    return div;
  }

  function connectorV(height) {
    const d = document.createElement("div");
    d.className = "connector";
    if (height) d.style.height = height + "px";
    return d;
  }

  // ---------------- Explorer view ----------------

  function renderExplorer() {
    const canvas = document.getElementById("explorer-canvas");
    canvas.innerHTML = "";
    const p = PEOPLE[state.focusId];
    if (!p) {
      canvas.innerHTML = '<div class="empty-note">Person not found.</div>';
      return;
    }

    // Parents row
    if (p.motherId || p.fatherId) {
      const row = document.createElement("div");
      row.className = "rel-row parents";
      if (p.motherId) row.appendChild(personCard(p.motherId));
      if (p.fatherId) row.appendChild(personCard(p.fatherId));
      canvas.appendChild(row);
      canvas.appendChild(connectorV(20));
    }

    if (p.additionalParentSets && p.additionalParentSets.length) {
      p.additionalParentSets.forEach((set) => {
        if (!set.motherId && !set.fatherId) return;
        const label = document.createElement("div");
        label.className = "section-label";
        label.textContent = set.type ? `Also (${set.type})` : "Also raised by";
        canvas.appendChild(label);
        const row = document.createElement("div");
        row.className = "rel-row parents";
        if (set.motherId) row.appendChild(personCard(set.motherId));
        if (set.fatherId) row.appendChild(personCard(set.fatherId));
        canvas.appendChild(row);
      });
    }

    // Focus row: the viewed person sits exactly in the middle (so the lines
    // from parents and to children run through them), spouses to their right,
    // and siblings split left and right - elder on the left, younger on the
    // right, with unknown birth order used to balance the two sides.
    const focusRow = document.createElement("div");
    focusRow.className = "focus-grid";
    const leftCol = document.createElement("div");
    leftCol.className = "fg-left";
    const centerCol = document.createElement("div");
    centerCol.className = "fg-center";
    const rightCol = document.createElement("div");
    rightCol.className = "fg-right";
    const spouseBox = document.createElement("div");
    spouseBox.className = "fg-spouses";

    const sibs = getSiblings(state.focusId);
    const elder = [], younger = [], unknown = [];
    sibs.forEach((sid) => {
      const o = birthOrder(sid, state.focusId);
      (o < 0 ? elder : o > 0 ? younger : unknown).push(sid);
    });
    unknown.forEach((sid) => {
      // Spouses already take room on the right, so count them as one slot.
      const rightLoad = younger.length + ((p.partners || []).length ? 1 : 0);
      if (elder.length <= rightLoad) elder.push(sid); else younger.unshift(sid);
    });
    function sibGroup(ids, side) {
      const g = document.createElement("div");
      g.className = "sib-group " + side;
      const lab = document.createElement("div");
      lab.className = "sib-label";
      lab.textContent = "Siblings";
      g.appendChild(lab);
      const cards = document.createElement("div");
      cards.className = "sib-cards";
      ids.forEach((sid) => cards.appendChild(personCard(sid, { sibling: true })));
      g.appendChild(cards);
      return g;
    }
    if (elder.length) leftCol.appendChild(sibGroup(elder, "left"));
    centerCol.appendChild(personCard(state.focusId, { focused: true }));

    (p.partners || []).forEach((sp) => {
      const wrap = document.createElement("div");
      wrap.className = "couple-wrap";
      const line = document.createElement("div");
      line.className = "connector-h";
      line.style.width = "14px";
      wrap.appendChild(line);
      const spouseWrap = document.createElement("div");
      spouseWrap.appendChild(personCard(sp.id));
      const info = document.createElement("div");
      info.className = "marriage-info";
      const bits = [];
      if (formatDate(sp.marriageDate)) bits.push("m. " + formatDate(sp.marriageDate));
      if (sp.weddingPlace) bits.push(sp.weddingPlace);
      info.textContent = bits.join(" · ");
      spouseWrap.appendChild(info);
      wrap.appendChild(spouseWrap);
      spouseBox.appendChild(wrap);
    });

    if (spouseBox.childNodes.length) rightCol.appendChild(spouseBox);
    if (younger.length) rightCol.appendChild(sibGroup(younger, "right"));
    focusRow.appendChild(leftCol);
    focusRow.appendChild(centerCol);
    focusRow.appendChild(rightCol);
    canvas.appendChild(focusRow);

    // Children row
    const children = (p.childrenIds || []).slice().sort(byBirth);
    if (children.length) {
      canvas.appendChild(connectorV(20));
      const label = document.createElement("div");
      label.className = "section-label";
      label.textContent = `Children (${children.length})`;
      canvas.appendChild(label);
      const row = document.createElement("div");
      row.className = "rel-row children";
      children.forEach((cid) => row.appendChild(personCard(cid)));
      canvas.appendChild(row);
    }

    updateBreadcrumb();
  }

  function updateBreadcrumb() {
    const el = document.getElementById("breadcrumb");
    const p = PEOPLE[state.focusId];
    el.textContent = p ? `Viewing: ${fullName(p)}` : "";
    document.getElementById("btn-back").disabled = state.historyIndex <= 0;
    document.getElementById("btn-forward").disabled = state.historyIndex >= state.history.length - 1;
  }

  // ---------------- Modal ----------------

  let currentModalId = null;

  function openModal(id) {
    const p = PEOPLE[id];
    if (!p) return;
    currentModalId = id;
    document.getElementById("modal-edit").style.display = "";
    const body = document.getElementById("modal-body");
    body.innerHTML = "";

    if (THUMBS[id]) {
      const photo = document.createElement("img");
      photo.className = "modal-photo";
      photo.alt = fullName(p);
      photo.src = THUMBS[id];
      body.appendChild(photo);
      getDoc(doc(db, "photos", id)).then((s) => {
        if (s.exists() && currentModalId === id) photo.src = s.data().data;
      }).catch(() => {});
    }

    const title = document.createElement("div");
    title.className = "modal-title";
    title.textContent = fullName(p);
    body.appendChild(title);

    const sub = document.createElement("div");
    sub.className = "modal-sub";
    const genderLabel = p.gender === "m" ? "Male" : p.gender === "f" ? "Female" : "Unknown";
    sub.textContent = `${genderLabel}${p.nickname ? " · called “" + p.nickname + "”" : ""}`;
    body.appendChild(sub);
    body.appendChild(modalIdentityEl(id));

    function section(title, contentEl) {
      const s = document.createElement("div");
      s.className = "modal-section";
      const h = document.createElement("h4");
      h.textContent = title;
      s.appendChild(h);
      s.appendChild(contentEl);
      body.appendChild(s);
    }

    function row(text) {
      const r = document.createElement("div");
      r.className = "modal-row";
      r.textContent = text;
      return r;
    }

    function chipList(ids) {
      const wrap = document.createElement("div");
      wrap.className = "modal-chip-list";
      ids.forEach((cid) => {
        const other = PEOPLE[cid];
        const chip = document.createElement("span");
        chip.className = "modal-chip";
        chip.textContent = other ? `${shortName(other)} ${other.lastName || ""}`.trim() : "Unknown";
        chip.addEventListener("click", () => {
          closeModal();
          navigateTo(cid);
        });
        wrap.appendChild(chip);
      });
      return wrap;
    }

    const lifeWrap = document.createElement("div");
    const bd = formatDate(p.birthDate);
    lifeWrap.appendChild(row(`Born: ${bd || "Unknown"}${bd && !yearOf(p.birthDate) ? " (year unknown)" : ""}${p.birthPlace ? " in " + p.birthPlace : ""}`));
    if (p.residence && !p.deceased) lifeWrap.appendChild(row(`Lives in: ${p.residence}`));
    if (p.deceased) {
      const dd = formatDate(p.deathDate);
      lifeWrap.appendChild(row(`Died: ${dd || "Unknown date"}`));
    }
    section("Life", lifeWrap);

    if (p.bio && p.bio.trim()) {
      const bio = document.createElement("div");
      bio.className = "modal-bio";
      bio.textContent = p.bio.trim();
      section("About", bio);
    }

    if (!p.deceased) {
      const contactWrap = document.createElement("div");
      const contactSection = document.createElement("div");
      contactSection.className = "modal-section hidden";
      const contactHeading = document.createElement("h4");
      contactHeading.textContent = "Contact";
      contactSection.appendChild(contactHeading);
      contactSection.appendChild(contactWrap);
      body.appendChild(contactSection);
      getDoc(doc(db, "contacts", id)).then((s) => {
        if (!s.exists() || currentModalId !== id) return;
        const c = s.data();
        const links = [];
        if (c.phone) links.push(["📞 " + c.phone, "tel:" + c.phone.replace(/[^\d+]/g, "")]);
        if (c.phone) links.push(["WhatsApp", "https://wa.me/" + waNumber(c.phone)]);
        if (c.email) links.push(["✉️ " + c.email, "mailto:" + c.email]);
        links.forEach(([text, href]) => {
          const a = document.createElement("a");
          a.className = "modal-contact-link";
          a.href = href;
          a.textContent = text;
          if (href.startsWith("https://")) { a.target = "_blank"; a.rel = "noopener"; }
          contactWrap.appendChild(a);
        });
        if (links.length) contactSection.classList.remove("hidden");
      }).catch(() => {});
    }

    if (p.motherId || p.fatherId) {
      section("Parents", chipList([p.motherId, p.fatherId].filter(Boolean)));
    }

    const siblings = getSiblings(id);
    if (siblings.length) section("Siblings", chipList(siblings));

    if (p.partners && p.partners.length) {
      const wrap = document.createElement("div");
      p.partners.forEach((sp) => {
        const other = PEOPLE[sp.id];
        const line = document.createElement("div");
        line.className = "modal-row";
        const bits = [shortName(other) + " " + (other ? other.lastName || "" : "")];
        if (formatDate(sp.marriageDate)) bits.push("married " + formatDate(sp.marriageDate) + (yearOf(sp.marriageDate) ? "" : " (year unknown)"));
        if (sp.weddingPlace) bits.push("in " + sp.weddingPlace);
        line.textContent = bits.join(" — ");
        line.style.cursor = "pointer";
        line.addEventListener("click", () => { closeModal(); navigateTo(sp.id); });
        wrap.appendChild(line);
      });
      section("Spouse(s)", wrap);
    }

    if (p.childrenIds && p.childrenIds.length) {
      section("Children", chipList(p.childrenIds));
    }

    document.getElementById("detail-modal").classList.remove("hidden");
  }

  function closeModal() {
    document.getElementById("detail-modal").classList.add("hidden");
  }

  // ---------------- Full tree view ----------------

  function getFounders() {
    return Object.values(PEOPLE)
      .filter((p) => !p.motherId && !p.fatherId)
      .sort((a, b) => countDescendants(b.id) - countDescendants(a.id));
  }

  function findFounderPathTo(id) {
    const path = [id];
    const seen = new Set([id]);
    let cur = PEOPLE[id];
    while (cur && (cur.fatherId || cur.motherId)) {
      const nextId = (cur.fatherId && PEOPLE[cur.fatherId]) ? cur.fatherId
        : (cur.motherId && PEOPLE[cur.motherId] ? cur.motherId : null);
      if (!nextId || seen.has(nextId)) break;
      path.push(nextId);
      seen.add(nextId);
      cur = PEOPLE[nextId];
    }
    return path.reverse();
  }

  let treeRootId = null;
  let lastTreeRootId = null;

  function resetCollapseDefaults(rootId) {
    collapsedNodes.clear();
    const p = PEOPLE[rootId];
    if (!p) return;
    (p.childrenIds || []).forEach((cid) => {
      const c = PEOPLE[cid];
      if (c && (c.childrenIds || []).length) collapsedNodes.add(cid);
    });
  }

  function initTreeView() {
    const select = document.getElementById("tree-root-select");
    select.innerHTML = "";
    const founders = getFounders();
    founders.forEach((f) => {
      const opt = document.createElement("option");
      opt.value = f.id;
      const desc = countDescendants(f.id);
      opt.textContent = `${fullName(f)} (${desc} descendant${desc === 1 ? "" : "s"})`;
      select.appendChild(opt);
    });
    if (!treeRootId && founders.length) treeRootId = founders[0].id;
    if (treeRootId !== lastTreeRootId) {
      resetCollapseDefaults(treeRootId);
      lastTreeRootId = treeRootId;
    }
    select.value = treeRootId;
    select.onchange = () => {
      treeRootId = select.value;
      renderTree();
    };
  }

  // Geometric tree diagram: a real branching chart with connector lines,
  // pan and zoom, instead of an indented list.

  const UNIT_W = 168;
  const ROW_H = 128;
  const NODE_H = 58;

  const collapsedNodes = new Set();
  let treeZoom = 1;

  function computeLayout(rootId) {
    const nodes = {};
    let cursor = 0;
    const visited = new Set();

    function visit(id, depth) {
      const p = PEOPLE[id];
      if (!p || visited.has(id)) { const x = cursor + 0.5; cursor += 1; return x; }
      visited.add(id);

      const spouseIds = (p.partners || []).map((s) => s.id).filter((sid) => PEOPLE[sid]);
      const selfWidth = 1 + spouseIds.length * 0.62;
      const hasChildren = (p.childrenIds || []).length > 0;
      const expanded = hasChildren && !collapsedNodes.has(id);

      let x;
      if (!expanded) {
        x = cursor + selfWidth / 2;
        cursor += selfWidth;
      } else {
        const children = p.childrenIds.slice().sort(byBirth);
        const childXs = children.map((cid) => visit(cid, depth + 1));
        const first = childXs[0], last = childXs[childXs.length - 1];
        x = (first + last) / 2;
        const minCursor = x + selfWidth / 2;
        if (minCursor > cursor) cursor = minCursor;
      }

      nodes[id] = { id, x, depth, y: depth * ROW_H, hasChildren, expanded, spouseIds, width: selfWidth };
      return x;
    }

    visit(rootId, 0);
    return { nodes, totalUnits: cursor };
  }

  function treeLine(x, y, w, h, gray) {
    const d = document.createElement("div");
    d.className = "tree-line" + (gray ? " gray" : "");
    d.style.left = x + "px";
    d.style.top = y + "px";
    d.style.width = Math.max(w, 1) + "px";
    d.style.height = Math.max(h, 1) + "px";
    return d;
  }

  function renderTreeNodeBox(n) {
    const p = PEOPLE[n.id];
    const box = document.createElement("div");
    box.className = "tree-unit";
    box.style.left = (n.x * UNIT_W - (n.width * UNIT_W) / 2) + "px";
    box.style.top = n.y + "px";
    box.style.width = (n.width * UNIT_W) + "px";

    const card = document.createElement("div");
    card.className = `tree-card gender-${genderClass(p)}${p.deceased ? " deceased" : ""}${THUMBS[n.id] ? " has-photo" : ""}`;
    if (THUMBS[n.id]) {
      const im = document.createElement("img");
      im.className = "tc-photo";
      im.src = THUMBS[n.id];
      im.alt = "";
      card.appendChild(im);
    }
    const name = document.createElement("div");
    name.className = "tc-name";
    name.textContent = shortName(p) + (p.lastName ? " " + p.lastName : "");
    const sub = document.createElement("div");
    sub.className = "tc-sub";
    sub.textContent = lifespanText(p);
    const text = document.createElement("div");
    text.className = "tc-text";
    text.appendChild(name);
    text.appendChild(sub);
    card.appendChild(text);
    card.addEventListener("click", () => openModal(n.id));

    if (n.hasChildren) {
      const toggle = document.createElement("button");
      toggle.className = "tree-toggle";
      toggle.type = "button";
      toggle.textContent = n.expanded ? "−" : "+";
      toggle.title = n.expanded ? "Collapse" : "Expand";
      toggle.addEventListener("click", (e) => {
        e.stopPropagation();
        if (collapsedNodes.has(n.id)) collapsedNodes.delete(n.id);
        else collapsedNodes.add(n.id);
        renderTree();
      });
      card.appendChild(toggle);
    }

    box.appendChild(card);

    n.spouseIds.forEach((sid) => {
      const sp = PEOPLE[sid];
      const chip = document.createElement("div");
      chip.className = `tree-spouse-chip gender-${genderClass(sp)}${sp.deceased ? " deceased" : ""}`;
      chip.textContent = shortName(sp);
      chip.title = fullName(sp);
      chip.addEventListener("click", () => openModal(sid));
      box.appendChild(chip);
    });

    return box;
  }

  function renderTree(centerId) {
    initTreeView();
    const canvas = document.getElementById("tree-canvas");
    canvas.innerHTML = "";
    if (!treeRootId) {
      canvas.innerHTML = '<div class="empty-note">No ancestors found.</div>';
      return;
    }

    const { nodes, totalUnits } = computeLayout(treeRootId);
    const maxDepth = Math.max(...Object.values(nodes).map((n) => n.depth));
    canvas.style.width = (totalUnits * UNIT_W + 40) + "px";
    canvas.style.height = ((maxDepth + 1) * ROW_H + NODE_H + 40) + "px";
    canvas.style.transform = `scale(${treeZoom})`;

    // Connector lines first, underneath the node boxes.
    Object.values(nodes).forEach((n) => {
      if (!n.expanded) return;
      const p = PEOPLE[n.id];
      const children = p.childrenIds.slice().sort(byBirth).map((cid) => nodes[cid]).filter(Boolean);
      if (!children.length) return;

      const parentPx = n.x * UNIT_W;
      const parentBottom = n.y + NODE_H;
      const busY = parentBottom + (ROW_H - NODE_H) / 2;
      const childPxs = children.map((c) => c.x * UNIT_W);
      const minX = Math.min(parentPx, ...childPxs);
      const maxX = Math.max(parentPx, ...childPxs);

      canvas.appendChild(treeLine(parentPx, parentBottom, 2, busY - parentBottom));
      if (children.length > 1) canvas.appendChild(treeLine(minX, busY, maxX - minX, 2));
      children.forEach((c) => {
        canvas.appendChild(treeLine(c.x * UNIT_W, busY, 2, c.y - busY));
      });
    });

    Object.values(nodes).forEach((n) => canvas.appendChild(renderTreeNodeBox(n)));

    fitTreeHeight();
    const targetNode = nodes[centerId] || nodes[treeRootId];
    const wrap = document.getElementById("tree-canvas-wrap");
    if (targetNode) {
      const targetPx = targetNode.x * UNIT_W + 20;
      wrap.scrollLeft = Math.max(0, targetPx - wrap.clientWidth / 2);
      wrap.scrollTop = Math.max(0, targetNode.y - wrap.clientHeight / 2 + 20);
    }
  }

  // Stretch the tree area down to the bottom of the window (or the whole
  // screen in full-screen mode) instead of sizing it to the expanded rows.
  function fitTreeHeight() {
    const wrap = document.getElementById("tree-canvas-wrap");
    if (!wrap || !wrap.offsetParent) return;
    const top = wrap.getBoundingClientRect().top;
    wrap.style.height = Math.max(320, window.innerHeight - top - 16) + "px";
  }
  window.addEventListener("resize", () => { if (state.view === "tree") fitTreeHeight(); });

  const treeView = document.getElementById("view-tree");
  const fullscreenBtn = document.getElementById("btn-tree-fullscreen");
  if (fullscreenBtn) {
    if (!document.fullscreenEnabled) fullscreenBtn.classList.add("hidden");
    fullscreenBtn.addEventListener("click", () => {
      if (document.fullscreenElement) document.exitFullscreen();
      else treeView.requestFullscreen().catch(() => {});
    });
    document.addEventListener("fullscreenchange", () => {
      const on = document.fullscreenElement === treeView;
      fullscreenBtn.textContent = on ? "✕ Exit full screen" : "⛶ Full screen";
      setTimeout(fitTreeHeight, 50);
    });
  }

  function setTreeZoom(z) {
    treeZoom = Math.min(1.5, Math.max(0.35, z));
    const canvas = document.getElementById("tree-canvas");
    canvas.style.transform = `scale(${treeZoom})`;
    document.getElementById("btn-zoom-reset").textContent = Math.round(treeZoom * 100) + "%";
  }

  document.getElementById("btn-expand-all").addEventListener("click", () => {
    collapsedNodes.clear();
    renderTree();
  });
  document.getElementById("btn-collapse-all").addEventListener("click", () => {
    const p = PEOPLE[treeRootId];
    if (p) (p.childrenIds || []).forEach((cid) => collapsedNodes.add(cid));
    renderTree();
  });
  document.getElementById("btn-zoom-in").addEventListener("click", () => setTreeZoom(treeZoom + 0.15));
  document.getElementById("btn-zoom-out").addEventListener("click", () => setTreeZoom(treeZoom - 0.15));
  document.getElementById("btn-zoom-reset").addEventListener("click", () => setTreeZoom(1));

  function getMeId() {
    if (MY_CLAIM && PEOPLE[MY_CLAIM]) return MY_CLAIM;
    let stored = null;
    try { stored = localStorage.getItem("familyTreeMeId"); } catch (e) {}
    return (stored && PEOPLE[stored]) ? stored : ROOT_ID;
  }
  function setMeId(id) {
    try { localStorage.setItem("familyTreeMeId", id); } catch (e) {}
  }
  function updateGoToMeLabel() {
    const p = PEOPLE[getMeId()];
    const btn = document.getElementById("btn-go-to-me");
    if (btn && p) btn.textContent = "🎯 Go to " + shortName(p);
  }

  document.getElementById("btn-go-to-me").addEventListener("click", () => {
    const meId = getMeId();
    const path = findFounderPathTo(meId);
    if (!path.length) return;
    treeRootId = path[0];
    lastTreeRootId = treeRootId;
    path.forEach((pid) => collapsedNodes.delete(pid));
    renderTree(meId);
  });

  (function setupTreePan() {
    const wrap = document.getElementById("tree-canvas-wrap");
    let dragging = false, startX = 0, startY = 0, startLeft = 0, startTop = 0;
    wrap.addEventListener("mousedown", (e) => {
      if (e.target.closest(".tree-card, .tree-spouse-chip, .tree-toggle")) return;
      dragging = true;
      wrap.classList.add("grabbing");
      startX = e.clientX; startY = e.clientY;
      startLeft = wrap.scrollLeft; startTop = wrap.scrollTop;
    });
    window.addEventListener("mousemove", (e) => {
      if (!dragging) return;
      wrap.scrollLeft = startLeft - (e.clientX - startX);
      wrap.scrollTop = startTop - (e.clientY - startY);
    });
    window.addEventListener("mouseup", () => { dragging = false; wrap.classList.remove("grabbing"); });
  })();

  // ---------------- Browse all view ----------------

  const browseFilters = { generation: "", decade: "", status: "", gender: "" };

  function decadeOf(birthDate) {
    const y = yearOf(birthDate);
    return y ? Math.floor(y / 10) * 10 : null;
  }

  function populateBrowseFilterOptions() {
    const genSelect = document.getElementById("filter-generation");
    const decSelect = document.getElementById("filter-decade");
    const prevGen = genSelect.value, prevDec = decSelect.value;

    const gens = Array.from(new Set(Object.keys(PEOPLE).map((id) => GENERATIONS[id]).filter((g) => g !== undefined))).sort((a, b) => a - b);
    genSelect.innerHTML = '<option value="">All generations</option>' + gens.map((g) => `<option value="${g}">Generation ${g}</option>`).join("");
    genSelect.value = prevGen;

    const decades = Array.from(new Set(Object.values(PEOPLE).map((p) => decadeOf(p.birthDate)).filter(Boolean))).sort((a, b) => a - b);
    decSelect.innerHTML = '<option value="">All decades</option>' + decades.map((d) => `<option value="${d}">${d}s</option>`).join("");
    decSelect.value = prevDec;
  }

  function renderBrowse() {
    populateBrowseFilterOptions();
    const tbody = document.getElementById("browse-tbody");
    tbody.innerHTML = "";
    let ids = Object.keys(PEOPLE);

    if (browseFilters.generation !== "") ids = ids.filter((id) => String(GENERATIONS[id]) === browseFilters.generation);
    if (browseFilters.decade !== "") ids = ids.filter((id) => String(decadeOf(PEOPLE[id].birthDate)) === browseFilters.decade);
    if (browseFilters.status === "living") ids = ids.filter((id) => !PEOPLE[id].deceased);
    else if (browseFilters.status === "deceased") ids = ids.filter((id) => PEOPLE[id].deceased);
    if (browseFilters.gender) ids = ids.filter((id) => PEOPLE[id].gender === browseFilters.gender);

    if (state.sortKey === "name") {
      ids.sort((a, b) => {
        const pa = PEOPLE[a], pb = PEOPLE[b];
        return (pa.lastName || "").localeCompare(pb.lastName || "") || (pa.firstName || "").localeCompare(pb.firstName || "");
      });
    } else if (state.sortKey === "birth") {
      ids.sort((a, b) => (yearOf(PEOPLE[a].birthDate) || 9999) - (yearOf(PEOPLE[b].birthDate) || 9999));
    } else if (state.sortKey === "generation") {
      ids.sort((a, b) => (GENERATIONS[a] ?? 999) - (GENERATIONS[b] ?? 999));
    }

    const totalCount = Object.keys(PEOPLE).length;
    document.getElementById("browse-count").textContent =
      ids.length === totalCount ? `${totalCount} people` : `${ids.length} of ${totalCount} people`;

    const frag = document.createDocumentFragment();
    ids.forEach((id) => {
      const p = PEOPLE[id];
      const tr = document.createElement("tr");
      tr.dataset.id = id;

      const tdName = document.createElement("td");
      tdName.className = "name-cell";
      tdName.textContent = fullName(p);

      const tdGender = document.createElement("td");
      tdGender.textContent = p.gender === "m" ? "M" : p.gender === "f" ? "F" : "–";

      const tdBorn = document.createElement("td");
      tdBorn.textContent = formatDate(p.birthDate) || "–";

      const tdDied = document.createElement("td");
      tdDied.textContent = p.deceased ? (formatDate(p.deathDate) || "yes") : "–";

      const tdParents = document.createElement("td");
      const parentNames = [p.motherId, p.fatherId].filter(Boolean).map((pid) => PEOPLE[pid] ? shortName(PEOPLE[pid]) : null).filter(Boolean);
      tdParents.textContent = parentNames.join(" & ") || "–";

      tr.appendChild(tdName);
      tr.appendChild(tdGender);
      tr.appendChild(tdBorn);
      tr.appendChild(tdDied);
      tr.appendChild(tdParents);
      tr.addEventListener("click", () => navigateTo(id));
      frag.appendChild(tr);
    });
    tbody.appendChild(frag);
  }

  document.querySelectorAll(".sort-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      document.querySelectorAll(".sort-btn").forEach((b) => b.classList.remove("active"));
      btn.classList.add("active");
      state.sortKey = btn.dataset.sort;
      renderBrowse();
    });
  });

  document.getElementById("filter-generation").addEventListener("change", (e) => { browseFilters.generation = e.target.value; renderBrowse(); });
  document.getElementById("filter-decade").addEventListener("change", (e) => { browseFilters.decade = e.target.value; renderBrowse(); });
  document.getElementById("filter-status").addEventListener("change", (e) => { browseFilters.status = e.target.value; renderBrowse(); });
  document.getElementById("filter-gender").addEventListener("change", (e) => { browseFilters.gender = e.target.value; renderBrowse(); });
  document.getElementById("btn-clear-filters").addEventListener("click", () => {
    browseFilters.generation = ""; browseFilters.decade = ""; browseFilters.status = ""; browseFilters.gender = "";
    document.getElementById("filter-generation").value = "";
    document.getElementById("filter-decade").value = "";
    document.getElementById("filter-status").value = "";
    document.getElementById("filter-gender").value = "";
    renderBrowse();
  });

  // ---------------- Map view (Leaflet + OpenStreetMap) ----------------

  let mapMode = "both";
  document.querySelectorAll('input[name="map-mode"]').forEach((r) => {
    r.addEventListener("change", () => { mapMode = r.value; renderMap(); });
  });

  let leafletMap = null;
  let leafletMarkers = [];

  function ensureLeafletMap() {
    if (leafletMap) return leafletMap;
    leafletMap = L.map("map-container", { worldCopyJump: true }).setView([15, 78], 4);
    L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
      attribution: "&copy; <a href=\"https://www.openstreetmap.org/copyright\">OpenStreetMap</a> contributors",
      maxZoom: 18,
    }).addTo(leafletMap);
    return leafletMap;
  }

  function renderMap() {
    const map = ensureLeafletMap();
    const unplacedEl = document.getElementById("map-unplaced");

    leafletMarkers.forEach((m) => map.removeLayer(m));
    leafletMarkers = [];

    const buckets = {};
    const unplaced = new Set();

    Object.values(PEOPLE).forEach((p) => {
      const entries = [];
      if ((mapMode === "both" || mapMode === "birth") && p.birthPlace) entries.push({ place: p.birthPlace, tag: "born", coords: coordsFor(p, "birth") });
      if ((mapMode === "both" || mapMode === "residence") && p.residence) entries.push({ place: p.residence, tag: "lives", coords: coordsFor(p, "residence") });
      entries.forEach(({ place, tag, coords }) => {
        if (!coords) { unplaced.add(place); return; }
        const key = coords[0] + "," + coords[1];
        if (!buckets[key]) buckets[key] = { lat: coords[0], lon: coords[1], people: [], places: new Set() };
        buckets[key].people.push({ id: p.id, tag });
        buckets[key].places.add(place);
      });
    });

    Object.values(buckets).forEach((bucket) => {
      const icon = L.divIcon({
        className: "",
        html: `<div class="map-pin-marker"><span class="mp-count">${bucket.people.length}</span></div>`,
        iconSize: [26, 26],
        iconAnchor: [13, 31],
        popupAnchor: [0, -31],
      });
      const marker = L.marker([bucket.lat, bucket.lon], { icon }).addTo(map);

      const popupEl = document.createElement("div");
      const title = document.createElement("div");
      title.className = "map-popover-title";
      title.textContent = Array.from(bucket.places).join(" / ");
      popupEl.appendChild(title);
      const subtitle = document.createElement("div");
      subtitle.className = "map-popover-sub";
      subtitle.textContent = `${bucket.people.length} ${bucket.people.length === 1 ? "person" : "people"}`;
      popupEl.appendChild(subtitle);
      bucket.people.forEach((entry) => {
        const person = PEOPLE[entry.id];
        const item = document.createElement("div");
        item.className = "map-popover-item";
        item.innerHTML = `${shortName(person)} ${person.lastName || ""} <span class="mp-tag">(${entry.tag})</span>`;
        item.addEventListener("click", () => { map.closePopup(); openModal(entry.id); });
        popupEl.appendChild(item);
      });
      marker.bindPopup(popupEl);
      leafletMarkers.push(marker);
    });

    if (unplaced.size) {
      unplacedEl.textContent = `Not shown on the map yet (unrecognized place name): ${Array.from(unplaced).join(", ")}. Tell Mark the correct town/city and it can be added.`;
    } else {
      unplacedEl.textContent = "";
    }

    setTimeout(() => map.invalidateSize(), 0);
  }

  // ---------------- Timeline view ----------------

  function computeTimelineEvents() {
    const events = [];
    const seenMarriages = new Set();
    Object.values(PEOPLE).forEach((p) => {
      const by = yearOf(p.birthDate);
      if (by) events.push({ date: p.birthDate, year: by, type: "birth", personIds: [p.id], text: `${fullName(p)} born` });
      if (p.deceased) {
        const dy = yearOf(p.deathDate);
        if (dy) events.push({ date: p.deathDate, year: dy, type: "death", personIds: [p.id], text: `${fullName(p)} died` });
      }
      (p.partners || []).forEach((sp) => {
        if (!sp.marriageDate) return;
        const my = yearOf(sp.marriageDate);
        if (!my) return;
        const pairKey = [p.id, sp.id].sort().join("|") + "|" + sp.marriageDate;
        if (seenMarriages.has(pairKey)) return;
        seenMarriages.add(pairKey);
        const other = PEOPLE[sp.id];
        events.push({
          date: sp.marriageDate, year: my, type: "marriage", personIds: [p.id, sp.id],
          text: `${shortName(p)} & ${other ? shortName(other) : "Unknown"} married${sp.weddingPlace ? " in " + sp.weddingPlace : ""}`,
        });
      });
    });
    events.sort((a, b) => a.date.localeCompare(b.date));
    return events;
  }

  function renderTimeline() {
    const showBirths = document.getElementById("filter-tl-births").checked;
    const showMarriages = document.getElementById("filter-tl-marriages").checked;
    const showDeaths = document.getElementById("filter-tl-deaths").checked;

    const events = computeTimelineEvents().filter((e) =>
      (e.type === "birth" && showBirths) || (e.type === "marriage" && showMarriages) || (e.type === "death" && showDeaths)
    );

    const byDecade = {};
    events.forEach((e) => {
      const decade = Math.floor(e.year / 10) * 10;
      if (!byDecade[decade]) byDecade[decade] = [];
      byDecade[decade].push(e);
    });

    const list = document.getElementById("timeline-list");
    list.innerHTML = "";
    const decades = Object.keys(byDecade).map(Number).sort((a, b) => a - b);

    if (!decades.length) {
      list.innerHTML = '<div class="empty-note">No dated events match these filters.</div>';
      return;
    }

    const currentDecade = Math.floor(new Date().getFullYear() / 10) * 10;

    decades.forEach((decade) => {
      const group = document.createElement("div");
      group.className = "timeline-decade";

      const header = document.createElement("div");
      header.className = "timeline-decade-header";
      const toggle = document.createElement("span");
      toggle.className = "timeline-decade-toggle";
      const isNear = Math.abs(decade - currentDecade) <= 20;
      toggle.textContent = isNear ? "▾" : "▸";
      const title = document.createElement("span");
      title.className = "timeline-decade-title";
      title.textContent = `${decade}s`;
      const count = document.createElement("span");
      count.className = "timeline-decade-count";
      count.textContent = `${byDecade[decade].length} event${byDecade[decade].length === 1 ? "" : "s"}`;
      header.appendChild(toggle); header.appendChild(title); header.appendChild(count);

      const eventsWrap = document.createElement("div");
      eventsWrap.className = "timeline-events";
      if (!isNear) eventsWrap.classList.add("hidden");

      byDecade[decade].forEach((e) => {
        const row = document.createElement("div");
        row.className = "timeline-event";
        const dateEl = document.createElement("span");
        dateEl.className = "timeline-event-date";
        dateEl.textContent = formatDate(e.date) || String(e.year);
        const icon = document.createElement("span");
        icon.className = "timeline-event-icon";
        icon.textContent = e.type === "birth" ? "👶" : e.type === "marriage" ? "💍" : "✦";
        const text = document.createElement("span");
        text.className = "timeline-event-text";
        text.textContent = e.text;
        row.appendChild(dateEl); row.appendChild(icon); row.appendChild(text);
        row.addEventListener("click", () => openModal(e.personIds[0]));
        eventsWrap.appendChild(row);
      });

      header.addEventListener("click", () => {
        eventsWrap.classList.toggle("hidden");
        toggle.textContent = eventsWrap.classList.contains("hidden") ? "▸" : "▾";
      });

      group.appendChild(header);
      group.appendChild(eventsWrap);
      list.appendChild(group);
    });
  }

  ["filter-tl-births", "filter-tl-marriages", "filter-tl-deaths"].forEach((id) => {
    document.getElementById(id).addEventListener("change", renderTimeline);
  });
  document.getElementById("btn-timeline-expand-all").addEventListener("click", () => {
    document.querySelectorAll("#timeline-list .timeline-events").forEach((el) => el.classList.remove("hidden"));
    document.querySelectorAll("#timeline-list .timeline-decade-toggle").forEach((el) => { el.textContent = "▾"; });
  });
  document.getElementById("btn-timeline-collapse-all").addEventListener("click", () => {
    document.querySelectorAll("#timeline-list .timeline-events").forEach((el) => el.classList.add("hidden"));
    document.querySelectorAll("#timeline-list .timeline-decade-toggle").forEach((el) => { el.textContent = "▸"; });
  });

  // ---------------- Dashboard view ----------------

  function computeStats() {
    const people = Object.values(PEOPLE);
    const total = people.length;
    const genderCounts = { m: 0, f: 0, u: 0 };
    let livingCount = 0, deceasedCount = 0;
    let lifespanSum = 0, lifespanCount = 0;
    let oldestLiving = null, oldestLivingAge = -1;
    const firstNameCounts = {}, lastNameCounts = {};
    let biggestFamily = null, biggestFamilyCount = -1;
    let longestMarriage = null;
    const seenPairs = new Set();
    const currentYear = new Date().getFullYear();
    let birthFilled = 0, residenceFilled = 0, onMap = 0;

    people.forEach((p) => {
      genderCounts[p.gender === "m" ? "m" : p.gender === "f" ? "f" : "u"]++;
      if (p.deceased) deceasedCount++; else livingCount++;
      if (p.birthPlace) birthFilled++;
      if (!p.deceased && p.residence) residenceFilled++;
      if (coordsFor(p, "birth") || coordsFor(p, "residence")) onMap++;

      const by = yearOf(p.birthDate);
      if (p.deceased) {
        const dy = yearOf(p.deathDate);
        if (by && dy) { lifespanSum += (dy - by); lifespanCount++; }
      } else if (by) {
        const age = currentYear - by;
        if (age > oldestLivingAge) { oldestLivingAge = age; oldestLiving = p; }
      }

      if (p.firstName) firstNameCounts[p.firstName] = (firstNameCounts[p.firstName] || 0) + 1;
      if (p.lastName) lastNameCounts[p.lastName] = (lastNameCounts[p.lastName] || 0) + 1;

      const childCount = (p.childrenIds || []).length;
      if (childCount > biggestFamilyCount) { biggestFamilyCount = childCount; biggestFamily = p; }

      (p.partners || []).forEach((sp) => {
        if (!sp.marriageDate) return;
        const my = yearOf(sp.marriageDate);
        if (!my) return;
        const pairKey = [p.id, sp.id].sort().join("|");
        if (seenPairs.has(pairKey)) return;
        seenPairs.add(pairKey);
        const other = PEOPLE[sp.id];
        let endYear = currentYear;
        if (p.deceased) endYear = Math.min(endYear, yearOf(p.deathDate) || currentYear);
        if (other && other.deceased) endYear = Math.min(endYear, yearOf(other.deathDate) || currentYear);
        const years = endYear - my;
        if (!longestMarriage || years > longestMarriage.years) {
          longestMarriage = { a: p, b: other, years };
        }
      });
    });

    function topNames(counts, n) {
      return Object.entries(counts).sort((a, b) => b[1] - a[1]).slice(0, n);
    }

    const genValues = Object.values(GENERATIONS);
    const generationSpan = genValues.length ? (Math.max(...genValues) - Math.min(...genValues) + 1) : 0;

    return {
      total, genderCounts, livingCount, deceasedCount, birthFilled, residenceFilled, onMap,
      avgLifespan: lifespanCount ? (lifespanSum / lifespanCount) : null,
      oldestLiving, oldestLivingAge,
      topFirstNames: topNames(firstNameCounts, 5),
      topLastNames: topNames(lastNameCounts, 5),
      biggestFamily, biggestFamilyCount,
      longestMarriage,
      generationSpan,
    };
  }

  function computeUpcoming(withinDays) {
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const items = [];

    function nextOccurrence(monthStr, dayStr) {
      if (!monthStr || !dayStr) return null;
      const month = parseInt(monthStr, 10) - 1;
      const day = parseInt(dayStr, 10);
      let next = new Date(today.getFullYear(), month, day);
      if (next < today) next = new Date(today.getFullYear() + 1, month, day);
      return { daysUntil: Math.round((next - today) / 86400000), year: next.getFullYear() };
    }

    function withYears(item, startYear, occurrenceYear) {
      const y = parseInt(startYear, 10);
      if (y) {
        item.years = occurrenceYear - y;
        item.milestone = isMilestone(item.type, item.years);
      }
      return item;
    }

    Object.values(PEOPLE).forEach((p) => {
      if (p.deceased) return;
      const parts = parseDateParts(p.birthDate);
      const next = nextOccurrence(parts.m, parts.day);
      if (!next) return;
      items.push(withYears({ type: "birthday", personId: p.id, label: `${fullName(p)}'s birthday`, daysUntil: next.daysUntil }, parts.y, next.year));
    });

    Object.values(PEOPLE).forEach((p) => {
      if (p.deceased) return;
      (p.partners || []).forEach((sp) => {
        if (!sp.marriageDate || p.id > sp.id) return;
        const other = PEOPLE[sp.id];
        if (other && other.deceased) return;
        const parts = parseDateParts(sp.marriageDate);
        const next = nextOccurrence(parts.m, parts.day);
        if (!next) return;
        const coupleNames = `${shortName(p)} & ${other ? shortName(other) : "Unknown"}`;
        items.push(withYears({ type: "anniversary", personId: p.id, coupleNames, label: `${coupleNames}'s anniversary`, daysUntil: next.daysUntil }, parts.y, next.year));
      });
    });

    items.sort((a, b) => a.daysUntil - b.daysUntil);
    return items.filter((i) => i.daysUntil <= withinDays);
  }

  function whenText(item, showDate) {
    if (item.daysUntil === 0) return "Today";
    if (item.daysUntil === 1) return "Tomorrow";
    if (!showDate) return `in ${item.daysUntil}d`;
    const d = new Date();
    d.setHours(0, 0, 0, 0);
    d.setDate(d.getDate() + item.daysUntil);
    return `${d.getDate()} ${MONTHS[d.getMonth()]}`;
  }

  function upcomingRow(item, opts) {
    const row = document.createElement("div");
    row.className = "upcoming-row" + (item.daysUntil === 0 ? " today" : "") + (item.milestone ? " milestone" : "");
    const label = document.createElement("span");
    label.className = "upcoming-label";
    label.textContent = (item.milestone ? "🎉 " : "") + item.label;
    if (item.years) {
      const yrs = document.createElement("span");
      yrs.className = "upcoming-years";
      yrs.textContent = item.type === "birthday" ? ` · turns ${item.years}` : ` · ${ordinal(item.years)}`;
      label.appendChild(yrs);
    }
    const days = document.createElement("span");
    days.className = "upcoming-days";
    days.textContent = whenText(item, opts && opts.showDate);
    row.appendChild(label);
    if (item.daysUntil <= 1) row.appendChild(wishButton(item));
    row.appendChild(days);
    row.addEventListener("click", () => openModal(item.personId));
    return row;
  }

  function renderDashboard() {
    const stats = computeStats();
    const container = document.getElementById("dashboard-content");
    container.innerHTML = "";

    function section(titleText, contentEl) {
      const sec = document.createElement("div");
      sec.className = "dashboard-section";
      const h = document.createElement("h3");
      h.textContent = titleText;
      sec.appendChild(h);
      sec.appendChild(contentEl);
      container.appendChild(sec);
    }

    function personLink(p, text) {
      const span = document.createElement("span");
      span.className = "stat-link";
      span.textContent = text;
      span.addEventListener("click", () => openModal(p.id));
      return span;
    }

    function tile(value, label, subEl) {
      const t = document.createElement("div");
      t.className = "stat-tile";
      const v = document.createElement("div");
      v.className = "stat-value";
      v.textContent = value;
      const l = document.createElement("div");
      l.className = "stat-label";
      l.textContent = label;
      t.appendChild(v); t.appendChild(l);
      if (subEl) { subEl.className = "stat-sub"; t.appendChild(subEl); }
      return t;
    }

    const grid = document.createElement("div");
    grid.className = "stat-grid";
    grid.appendChild(tile(stats.total, "People in the tree"));
    grid.appendChild(tile(stats.livingCount, "Living"));
    grid.appendChild(tile(stats.deceasedCount, "Deceased"));
    grid.appendChild(tile(stats.generationSpan, "Generations spanned"));
    grid.appendChild(tile(`${stats.birthFilled} / ${stats.total}`, "Birthplace filled in"));
    grid.appendChild(tile(`${stats.residenceFilled} / ${stats.livingCount}`, "Living people with a residence"));
    grid.appendChild(tile(stats.onMap, "People shown on the map"));
    grid.appendChild(tile(stats.avgLifespan ? Math.round(stats.avgLifespan) : "—", "Average lifespan (yrs)"));
    grid.appendChild(tile(
      `${stats.genderCounts.f} / ${stats.genderCounts.m}`,
      "Female / Male" + (stats.genderCounts.u ? ` (+${stats.genderCounts.u} unknown)` : "")
    ));
    if (stats.oldestLiving) {
      const sub = document.createElement("div");
      sub.appendChild(personLink(stats.oldestLiving, fullName(stats.oldestLiving)));
      grid.appendChild(tile(stats.oldestLivingAge, "Oldest living (age)", sub));
    }
    if (stats.biggestFamily && stats.biggestFamilyCount > 0) {
      const sub = document.createElement("div");
      sub.appendChild(personLink(stats.biggestFamily, fullName(stats.biggestFamily)));
      grid.appendChild(tile(stats.biggestFamilyCount, "Most children", sub));
    }
    if (stats.longestMarriage && stats.longestMarriage.years > 0) {
      const sub = document.createElement("div");
      sub.appendChild(personLink(stats.longestMarriage.a, shortName(stats.longestMarriage.a)));
      sub.appendChild(document.createTextNode(" & "));
      if (stats.longestMarriage.b) sub.appendChild(personLink(stats.longestMarriage.b, shortName(stats.longestMarriage.b)));
      grid.appendChild(tile(stats.longestMarriage.years, "Longest marriage (yrs)", sub));
    }
    section("Overview", grid);

    function upcomingList(items) {
      const list = document.createElement("div");
      list.className = "upcoming-list";
      if (!items.length) {
        const empty = document.createElement("div");
        empty.className = "empty-note";
        empty.textContent = "None in the next 60 days.";
        list.appendChild(empty);
        return list;
      }
      items.forEach((item) => list.appendChild(upcomingRow(item, { showDate: false })));
      return list;
    }

    const upcoming = computeUpcoming(60);
    const upcomingWrap = document.createElement("div");
    upcomingWrap.className = "dashboard-two-col";

    const bWrap = document.createElement("div");
    const bTitle = document.createElement("div");
    bTitle.style.fontWeight = "600"; bTitle.style.marginBottom = "8px";
    bTitle.textContent = "🎂 Upcoming birthdays";
    bWrap.appendChild(bTitle);
    bWrap.appendChild(upcomingList(upcoming.filter((i) => i.type === "birthday").slice(0, 8)));

    const aWrap = document.createElement("div");
    const aTitle = document.createElement("div");
    aTitle.style.fontWeight = "600"; aTitle.style.marginBottom = "8px";
    aTitle.textContent = "💍 Upcoming anniversaries";
    aWrap.appendChild(aTitle);
    aWrap.appendChild(upcomingList(upcoming.filter((i) => i.type === "anniversary").slice(0, 8)));

    upcomingWrap.appendChild(bWrap);
    upcomingWrap.appendChild(aWrap);
    const calBar = document.createElement("div");
    calBar.className = "upcoming-cal-bar";
    const calBtn = document.createElement("button");
    calBtn.type = "button";
    calBtn.className = "ghost-btn";
    calBtn.textContent = "📅 Add birthdays & anniversaries to my calendar";
    calBtn.addEventListener("click", openCalendarPanel);
    calBar.appendChild(calBtn);
    upcomingWrap.appendChild(calBar);
    section("Coming up (next 60 days)", upcomingWrap);

    const bigOnes = computeUpcoming(366).filter((i) => i.milestone);
    if (bigOnes.length) {
      const msList = document.createElement("div");
      msList.className = "upcoming-list";
      bigOnes.slice(0, 12).forEach((item) => msList.appendChild(upcomingRow(item, { showDate: true })));
      section("🎉 Milestones in the next 12 months", msList);
    }

    function nameFreqList(pairs) {
      const wrap = document.createElement("div");
      wrap.className = "name-freq-list";
      const max = pairs.length ? pairs[0][1] : 1;
      pairs.forEach(([name, count]) => {
        const row = document.createElement("div");
        row.className = "name-freq-row";
        const label = document.createElement("span");
        label.className = "name-freq-label";
        label.textContent = name;
        const bar = document.createElement("span");
        bar.className = "name-freq-bar";
        bar.style.width = Math.max(8, (count / max) * 80) + "px";
        const countEl = document.createElement("span");
        countEl.className = "name-freq-count";
        countEl.textContent = count;
        row.appendChild(label); row.appendChild(bar); row.appendChild(countEl);
        wrap.appendChild(row);
      });
      return wrap;
    }

    const namesWrap = document.createElement("div");
    namesWrap.className = "dashboard-two-col";
    const fnWrap = document.createElement("div");
    const fnTitle = document.createElement("div");
    fnTitle.style.fontWeight = "600"; fnTitle.style.marginBottom = "8px";
    fnTitle.textContent = "Most common first names";
    fnWrap.appendChild(fnTitle); fnWrap.appendChild(nameFreqList(stats.topFirstNames));
    const lnWrap = document.createElement("div");
    const lnTitle = document.createElement("div");
    lnTitle.style.fontWeight = "600"; lnTitle.style.marginBottom = "8px";
    lnTitle.textContent = "Most common family names";
    lnWrap.appendChild(lnTitle); lnWrap.appendChild(nameFreqList(stats.topLastNames));
    namesWrap.appendChild(fnWrap);
    namesWrap.appendChild(lnWrap);
    section("Most common names", namesWrap);
  }

  // ---------------- Search ----------------

  const searchInput = document.getElementById("search-input");
  const searchResults = document.getElementById("search-results");

  function matchesQuery(p, q) {
    const hay = [p.firstName, p.lastName, p.nickname, p.maidenName].filter(Boolean).join(" ").toLowerCase();
    return hay.includes(q);
  }

  searchInput.addEventListener("input", () => {
    const q = searchInput.value.trim().toLowerCase();
    if (!q) { searchResults.classList.add("hidden"); searchResults.innerHTML = ""; return; }
    const matches = Object.values(PEOPLE).filter((p) => matchesQuery(p, q)).slice(0, 20);
    searchResults.innerHTML = "";
    if (!matches.length) {
      searchResults.innerHTML = '<div class="search-result-item">No matches</div>';
    } else {
      matches.forEach((p) => {
        const item = document.createElement("div");
        item.className = "search-result-item";

        const nameSpan = document.createElement("span");
        nameSpan.className = "sr-name";
        nameSpan.innerHTML = `${fullName(p)}<span class="sr-life">${lifespanText(p)}</span>`;
        nameSpan.addEventListener("click", () => {
          searchInput.value = "";
          searchResults.classList.add("hidden");
          navigateTo(p.id);
        });

        const setMeBtn = document.createElement("button");
        setMeBtn.type = "button";
        setMeBtn.className = "sr-setme" + (getMeId() === p.id ? " active" : "");
        setMeBtn.textContent = getMeId() === p.id ? "✓ You" : "This is me";
        setMeBtn.addEventListener("click", async (e) => {
          e.stopPropagation();
          if (getMeId() === p.id && MY_CLAIM === p.id) return;
          searchInput.value = "";
          searchResults.classList.add("hidden");
          if (await claimProfile(p.id)) openProfileWelcome();
        });

        item.appendChild(nameSpan);
        item.appendChild(setMeBtn);
        searchResults.appendChild(item);
      });
    }
    searchResults.classList.remove("hidden");
  });

  document.addEventListener("click", (e) => {
    if (!e.target.closest(".search-wrap")) searchResults.classList.add("hidden");
  });

  // ---------------- Activity view ----------------

  const ACTIVITY_ICONS = { edit: "✏️", suggest: "📝", approve: "✅", reject: "✖️", access: "👥", claim: "🙋", unclaim: "↩️", manage: "🤝", unmanage: "🤝" };
  const PAST_TENSE = { Add: "Added", Edit: "Edited", Delete: "Deleted", Change: "Changed", Unlink: "Unlinked", Import: "Imported" };
  let activityEntries = null;

  function pastTense(summary) {
    return String(summary || "").replace(/^(\w+)/, (w) => PAST_TENSE[w] || w);
  }
  function lowerFirst(s) { return s ? s.charAt(0).toLowerCase() + s.slice(1) : s; }
  function activityWho(e) {
    const pid = EMAIL_TO_PERSON[e.by];
    if (pid && PEOPLE[pid]) return fullName(PEOPLE[pid]);
    return e.byName || (e.by || "Someone").split("@")[0];
  }

  function activityText(e) {
    switch (e.type) {
      case "suggest": return `suggested: ${lowerFirst(e.summary)}`;
      case "approve": return `approved ${e.forName || "a"}'s suggestion: ${lowerFirst(e.summary)}`;
      case "reject": return `declined ${e.forName || "a"}'s suggestion: ${lowerFirst(e.summary)}`;
      case "edit": return lowerFirst(pastTense(e.summary));
      default: return lowerFirst(e.summary);
    }
  }

  function dayLabel(d) {
    const today = new Date(); today.setHours(0, 0, 0, 0);
    const that = new Date(d); that.setHours(0, 0, 0, 0);
    const diff = Math.round((today - that) / 86400000);
    if (diff === 0) return "Today";
    if (diff === 1) return "Yesterday";
    const wd = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"][d.getDay()];
    return `${wd} ${d.getDate()} ${MONTHS[d.getMonth()]} ${d.getFullYear()}`;
  }

  async function renderActivity(refetch) {
    const list = document.getElementById("activity-list");
    if (!activityEntries || refetch) {
      list.innerHTML = '<div class="empty-note">Loading…</div>';
      try {
        const snap = await getDocs(query(collection(db, "activity"), orderBy("at", "desc"), limit(300)));
        activityEntries = [];
        snap.forEach((d) => activityEntries.push({ id: d.id, ...d.data() }));
      } catch (e) {
        list.innerHTML = "";
        const note = document.createElement("div");
        note.className = "empty-note";
        note.textContent = e.code === "permission-denied"
          ? "The activity log isn't switched on yet: the database rules need to be updated in Firebase."
          : "Could not load activity: " + e.message;
        list.appendChild(note);
        return;
      }
    }
    if (state.view !== "activity") return;

    const type = document.getElementById("activity-filter").value;
    const q = document.getElementById("activity-search").value.trim().toLowerCase();
    const shown = activityEntries.filter((e) => {
      if (type === "changes" && !(e.type === "edit" || e.type === "approve")) return false;
      if (type === "suggestions" && !["suggest", "approve", "reject"].includes(e.type)) return false;
      if (type === "access" && !["access", "claim", "unclaim", "manage", "unmanage"].includes(e.type)) return false;
      if (q) {
        const hay = [e.summary, activityWho(e), e.forName, ...(e.personIds || []).map((id) => PEOPLE[id] ? fullName(PEOPLE[id]) : "")].join(" ").toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    list.innerHTML = "";
    const count = document.getElementById("activity-count");
    count.textContent = activityEntries.length >= 300 ? `Latest ${shown.length} entries` : `${shown.length} ${shown.length === 1 ? "entry" : "entries"}`;
    if (!shown.length) {
      list.innerHTML = `<div class="empty-note">${activityEntries.length ? "Nothing matches." : "No activity yet. Changes made from now on will appear here."}</div>`;
      return;
    }

    let lastDay = "";
    shown.forEach((e) => {
      const when = e.at && e.at.toDate ? e.at.toDate() : new Date();
      const day = dayLabel(when);
      if (day !== lastDay) {
        const h = document.createElement("div");
        h.className = "activity-day";
        h.textContent = day;
        list.appendChild(h);
        lastDay = day;
      }
      const row = document.createElement("div");
      row.className = "activity-row type-" + e.type;
      const icon = document.createElement("span");
      icon.className = "activity-icon";
      icon.textContent = ACTIVITY_ICONS[e.type] || "•";
      const main = document.createElement("div");
      main.className = "activity-main";
      const text = document.createElement("div");
      text.className = "activity-text";
      const who = document.createElement("strong");
      who.textContent = activityWho(e);
      text.appendChild(who);
      text.appendChild(document.createTextNode(" " + activityText(e)));
      main.appendChild(text);

      const people = (e.personIds || []).filter((id) => PEOPLE[id]).slice(0, 8);
      if (people.length) {
        const chips = document.createElement("div");
        chips.className = "modal-chip-list activity-chips";
        people.forEach((id) => {
          const chip = document.createElement("span");
          chip.className = "modal-chip";
          chip.textContent = fullName(PEOPLE[id]);
          chip.addEventListener("click", () => openModal(id));
          chips.appendChild(chip);
        });
        if ((e.personIds || []).length > people.length) {
          const more = document.createElement("span");
          more.className = "activity-more";
          more.textContent = `+${e.personIds.length - people.length} more`;
          chips.appendChild(more);
        }
        main.appendChild(chips);
      }

      const time = document.createElement("span");
      time.className = "activity-time";
      time.textContent = when.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
      row.appendChild(icon);
      row.appendChild(main);
      row.appendChild(time);
      list.appendChild(row);
    });
  }

  document.getElementById("activity-filter").addEventListener("change", () => renderActivity());
  document.getElementById("activity-search").addEventListener("input", () => renderActivity());
  document.getElementById("btn-activity-refresh").addEventListener("click", () => renderActivity(true));

  // ---------------- What's new banner ----------------
  // Shows what other people changed since this device last opened the app
  // (or in the past week on a first visit), plus today's celebrations.

  const SEEN_KEY = "familyTreeActivitySeen";

  async function showWhatsNew() {
    const banner = document.getElementById("whats-new");
    let lastSeen = 0;
    try { lastSeen = parseInt(localStorage.getItem(SEEN_KEY), 10) || 0; } catch (e) {}
    const since = lastSeen || Date.now() - 7 * 86400000;

    const totals = { added: 0, removed: 0, edited: 0, photos: 0 };
    let changeCount = 0;
    try {
      const snap = await getDocs(query(collection(db, "activity"),
        where("at", ">", Timestamp.fromMillis(since)), orderBy("at", "desc"), limit(200)));
      snap.forEach((d) => {
        const e = d.data();
        if (e.by === currentUserEmail || !(e.type === "edit" || e.type === "approve")) return;
        changeCount += 1;
        Object.keys(totals).forEach((k) => { totals[k] += (e.stats && e.stats[k]) || 0; });
      });
      try { localStorage.setItem(SEEN_KEY, String(Date.now())); } catch (e) {}
    } catch (e) { /* activity log not switched on yet */ }

    const todays = computeUpcoming(0);
    const NUDGE_KEY = "familyTreeGapNudge";
    let gapCount = 0;
    const me = knownMeId();
    let lastNudge = 0;
    try { lastNudge = parseInt(localStorage.getItem(NUDGE_KEY), 10) || 0; } catch (e) {}
    if (me && Date.now() - lastNudge > 3 * 86400000) {
      const byCat = collectGaps(relativesWithin(me, 2));
      gapCount = Object.values(byCat).reduce((n, l) => n + l.length, 0);
    }
    if (!changeCount && !todays.length && !gapCount) return;

    banner.innerHTML = "";
    const close = document.createElement("button");
    close.type = "button";
    close.className = "whats-new-close";
    close.title = "Dismiss";
    close.textContent = "✕";
    close.addEventListener("click", () => {
      banner.classList.add("hidden");
      if (state.view === "tree") fitTreeHeight();
    });
    banner.appendChild(close);

    if (changeCount) {
      const line = document.createElement("div");
      line.className = "whats-new-line";
      const parts = [];
      if (totals.added) parts.push(`${totals.added} ${totals.added === 1 ? "person" : "people"} added`);
      if (totals.photos) parts.push(`${totals.photos} new photo${totals.photos === 1 ? "" : "s"}`);
      const edited = Math.max(0, totals.edited - totals.photos);
      if (edited) parts.push(`${edited} profile${edited === 1 ? "" : "s"} updated`);
      if (totals.removed) parts.push(`${totals.removed} removed`);
      if (!parts.length) parts.push(`${changeCount} change${changeCount === 1 ? "" : "s"}`);
      const strong = document.createElement("strong");
      strong.textContent = lastSeen ? "🆕 Since your last visit: " : "🆕 This week: ";
      line.appendChild(strong);
      line.appendChild(document.createTextNode(parts.join(" · ") + " "));
      const see = document.createElement("button");
      see.type = "button";
      see.className = "whats-new-link";
      see.textContent = "See activity →";
      see.addEventListener("click", () => setView("activity"));
      line.appendChild(see);
      banner.appendChild(line);
    }

    todays.forEach((item) => {
      const line = document.createElement("div");
      line.className = "whats-new-line whats-new-today" + (item.milestone ? " milestone" : "");
      const label = document.createElement("span");
      label.className = "whats-new-label";
      const yrs = item.years ? (item.type === "birthday" ? ` (turns ${item.years})` : ` (${ordinal(item.years)})`) : "";
      label.textContent = `${item.milestone ? "🎉" : item.type === "birthday" ? "🎂" : "💍"} Today: ${item.label}${yrs}`;
      label.addEventListener("click", () => openModal(item.personId));
      line.appendChild(label);
      line.appendChild(wishButton(item));
      banner.appendChild(line);
    });

    if (gapCount) {
      const line = document.createElement("div");
      line.className = "whats-new-line";
      line.appendChild(document.createTextNode(`💡 ${gapCount} gap${gapCount === 1 ? "" : "s"} in your close family. Fill one in 30 seconds `));
      const go = document.createElement("button");
      go.type = "button";
      go.className = "whats-new-link";
      go.textContent = "Help fill →";
      go.addEventListener("click", () => { todoScope = "family"; setView("todo"); });
      line.appendChild(go);
      banner.appendChild(line);
      try { localStorage.setItem(NUDGE_KEY, String(Date.now())); } catch (e) {}
    }

    banner.classList.remove("hidden");
    if (state.view === "tree") fitTreeHeight();
  }

  // ---------------- Relationships ("How are we related?") ----------------
  // Finds the closest shared ancestors of two people, then names the link in
  // English and (where Tamil has a standard word) in Tamil. Elder/younger
  // words come from birth dates; when those are missing both options show.

  let relCacheFor = null;
  let ancCache = new Map();
  let relCache = new Map();
  let KINSHIP_OVERRIDES = {};

  function relCaches() {
    if (relCacheFor !== PEOPLE) { relCacheFor = PEOPLE; ancCache = new Map(); relCache = new Map(); }
  }
  function clearRelCaches() { relCacheFor = null; }

  function ancestorsOf(id) {
    relCaches();
    if (ancCache.has(id)) return ancCache.get(id);
    const m = new Map([[id, { dist: 0, below: null }]]);
    const q = [id];
    while (q.length) {
      const cur = q.shift();
      const p = PEOPLE[cur];
      if (!p) continue;
      [p.fatherId, p.motherId].forEach((par) => {
        if (par && PEOPLE[par] && !m.has(par)) { m.set(par, { dist: m.get(cur).dist + 1, below: cur }); q.push(par); }
      });
    }
    ancCache.set(id, m);
    return m;
  }

  function spousesOf(id) {
    const p = PEOPLE[id];
    return p ? (p.partners || []).map((sp) => sp.id).filter((sid) => PEOPLE[sid]) : [];
  }

  function gOf(id) { return PEOPLE[id] ? PEOPLE[id].gender : null; }
  function gw(id, m, f, n) { const g = gOf(id); return g === "m" ? m : g === "f" ? f : n; }

  // -1 if x was born before y (x is elder), 1 if after, 0 if unknown.
  function birthOrder(x, y) {
    const a = parseDateParts(PEOPLE[x] && PEOPLE[x].birthDate), b = parseDateParts(PEOPLE[y] && PEOPLE[y].birthDate);
    if (!a.y || !b.y) return 0;
    if (a.y !== b.y) return +a.y < +b.y ? -1 : 1;
    if (!a.m || !b.m) return 0;
    const ka = a.m + (a.day || "00"), kb = b.m + (b.day || "00");
    if (ka === kb || !a.day || !b.day) return a.m === b.m ? 0 : (a.m < b.m ? -1 : 1);
    return ka < kb ? -1 : 1;
  }

  function parentWord(id) { return gw(id, "father", "mother", "parent"); }
  function childWord(id) { return gw(id, "son", "daughter", "child"); }
  function spouseWord(id) { return gw(id, "husband", "wife", "spouse"); }
  function siblingWord(y, x, half) {
    const o = birthOrder(y, x);
    return (half ? "half-" : "") + (o < 0 ? "elder " : o > 0 ? "younger " : "") + gw(y, "brother", "sister", "sibling");
  }

  function greats(n) { return n > 0 ? "great-".repeat(n) : ""; }
  function removedText(n) { return n === 1 ? "once removed" : n === 2 ? "twice removed" : `${n} times removed`; }

  function englishBlood(up, down, b, half) {
    if (up === 0) return down === 1 ? childWord(b) : greats(down - 2) + gw(b, "grandson", "granddaughter", "grandchild");
    if (down === 0) return up === 1 ? parentWord(b) : greats(up - 2) + gw(b, "grandfather", "grandmother", "grandparent");
    if (up === 1 && down === 1) return (half ? "half-" : "") + gw(b, "brother", "sister", "sibling");
    if (up === 1) return greats(down - 3) + (down >= 3 ? "grand-" : "") + gw(b, "nephew", "niece", "nephew/niece");
    if (down === 1) return greats(up - 2) + gw(b, "uncle", "aunt", "aunt/uncle");
    const n = Math.min(up, down) - 1, r = Math.abs(up - down);
    return `${half ? "half-" : ""}${ordinal(n)} cousin${r ? " " + removedText(r) : ""}`;
  }

  const T = (en, ta) => ({ en, ta });
  function either(o, elder, younger) {
    return o < 0 ? elder : o > 0 ? younger : T(`${elder.en} or ${younger.en}`, `${elder.ta} / ${younger.ta}`);
  }
  // Word for y, who is a sibling of a's parent x.
  function parentsSiblingTerm(x, y) {
    const o = birthOrder(y, x), gx = gOf(x), gy = gOf(y);
    if (gx === "m" && gy === "m") return either(o, T("Periyappa", "பெரியப்பா"), T("Chithappa", "சித்தப்பா"));
    if (gx === "m" && gy === "f") return T("Athai", "அத்தை");
    if (gx === "f" && gy === "f") return either(o, T("Periyamma", "பெரியம்மா"), T("Chithi", "சித்தி"));
    if (gx === "f" && gy === "m") return T("Mama", "மாமா");
    return null;
  }
  function siblingTerm(b, a) {
    const o = birthOrder(b, a), g = gOf(b);
    if (g === "m") return either(o, T("Annan", "அண்ணன்"), T("Thambi", "தம்பி"));
    if (g === "f") return either(o, T("Akka", "அக்கா"), T("Thangai", "தங்கை"));
    return null;
  }

  function tamilBlood(up, down, a, b, x, y) {
    const g = gOf(b);
    const by = (m, f) => (g === "m" ? m : g === "f" ? f : null);
    if (up === 0 && down === 1) return by(T("Magan", "மகன்"), T("Magal", "மகள்"));
    if (up === 0 && down === 2) return by(T("Peran", "பேரன்"), T("Pethi", "பேத்தி"));
    if (up === 0 && down === 3) return by(T("Kollu peran", "கொள்ளுப் பேரன்"), T("Kollu pethi", "கொள்ளுப் பேத்தி"));
    if (down === 0 && up === 1) return by(T("Appa", "அப்பா"), T("Amma", "அம்மா"));
    if (down === 0 && up === 2) return by(T("Thatha", "தாத்தா"), T("Paati", "பாட்டி"));
    if (down === 0 && up === 3) return by(T("Kollu thatha", "கொள்ளுத் தாத்தா"), T("Kollu paati", "கொள்ளுப் பாட்டி"));
    if (up === 1 && down === 1) return siblingTerm(b, a);
    if (up === 2 && down === 1) return parentsSiblingTerm(x, b);
    if (up === 1 && down === 2) {
      // Your same-gender sibling's children count as your own; the other kind are marumagan/marumagal.
      if (!gOf(a) || !gOf(y)) return null;
      return gOf(a) === gOf(y) ? by(T("Magan", "மகன்"), T("Magal", "மகள்")) : by(T("Marumagan", "மருமகன்"), T("Marumagal", "மருமகள்"));
    }
    if (up === 1 && down === 3) return by(T("Peran", "பேரன்"), T("Pethi", "பேத்தி"));
    if (up === 3 && down === 1) {
      const o = birthOrder(b, x);
      return by(either(o, T("Periya thatha", "பெரிய தாத்தா"), T("Chinna thatha", "சின்ன தாத்தா")),
        either(o, T("Periya paati", "பெரிய பாட்டி"), T("Chinna paati", "சின்ன பாட்டி")));
    }
    if (up === 2 && down === 2) {
      const uncle = parentsSiblingTerm(x, y);
      if (!uncle || !g) return null;
      const desc = T(`${uncle.en} ${g === "m" ? "magan" : "magal"}`, `${uncle.ta} ${g === "m" ? "மகன்" : "மகள்"}`);
      if (gOf(x) === gOf(y)) {
        // Parallel cousins are called brother/sister.
        const called = siblingTerm(b, a);
        return called ? Object.assign({}, called, { desc }) : desc;
      }
      if (g === "m" && gOf(a) === "m") return Object.assign(T("Machan", "மச்சான்"), { desc });
      if (g === "m" && gOf(a) === "f") return Object.assign(T("Athan", "அத்தான்"), { desc });
      return desc;
    }
    return null;
  }

  function bloodWays(a, b) {
    const A = ancestorsOf(a), B = ancestorsOf(b);
    const common = [...A.keys()].filter((k) => B.has(k));
    const lowest = common.filter((c) => !common.some((d) => d !== c && ancestorsOf(d).has(c)));
    const groups = new Map();
    lowest.forEach((c) => {
      const up = A.get(c).dist, down = B.get(c).dist;
      const key = `${up}|${down}|${A.get(c).below}|${B.get(c).below}`;
      if (!groups.has(key)) groups.set(key, { up, down, ancestors: [] });
      groups.get(key).ancestors.push(c);
    });
    const ways = [];
    groups.forEach((gr) => {
      const c = gr.ancestors[0];
      const pathA = []; for (let n = c; n; n = A.get(n).below) pathA.unshift(n);
      const pathB = []; for (let n = c; n; n = B.get(n).below) pathB.push(n);
      const { up, down } = gr;
      const x = up >= 1 ? pathA[up - 1] : null;
      const y = down >= 1 ? pathB[1] : null;
      let half = false;
      if (x && y && gr.ancestors.length === 1) {
        const px = PEOPLE[x], py = PEOPLE[y];
        half = !!(px.fatherId && px.motherId && py.fatherId && py.motherId && (px.fatherId !== py.fatherId || px.motherId !== py.motherId));
      }
      let phrase;
      if (down === 0) phrase = pathA.slice(1).map(parentWord).join("'s ");
      else if (up === 0) phrase = pathB.slice(1).map(childWord).join("'s ");
      else phrase = [...pathA.slice(1, up).map(parentWord), siblingWord(y, x, half), ...pathB.slice(2).map(childWord)].join("'s ");
      ways.push({
        kind: "blood", up, down, steps: up + down, phrase,
        english: englishBlood(up, down, b, half),
        tamil: tamilBlood(up, down, a, b, x, y),
        pathA, pathB, ancestors: gr.ancestors,
      });
    });
    return ways.sort((p, q) => p.steps - q.steps);
  }

  function capFirst(s) { return s ? s.charAt(0).toUpperCase() + s.slice(1) : s; }

  // Tamil words for each step of a relationship phrase: [nominative, genitive ("'s")].
  const TA_STEP = {
    "father": [T("Appa", "அப்பா"), T("Appavin", "அப்பாவின்")],
    "mother": [T("Amma", "அம்மா"), T("Ammavin", "அம்மாவின்")],
    "parent": [T("Petror", "பெற்றோர்"), T("Petrorin", "பெற்றோரின்")],
    "son": [T("Magan", "மகன்"), T("Maganin", "மகனின்")],
    "daughter": [T("Magal", "மகள்"), T("Magalin", "மகளின்")],
    "child": [T("Pillai", "பிள்ளை"), T("Pillaiyin", "பிள்ளையின்")],
    "husband": [T("Kanavar", "கணவர்"), T("Kanavarin", "கணவரின்")],
    "wife": [T("Manaivi", "மனைவி"), T("Manaiviyin", "மனைவியின்")],
    "spouse": [T("Thunaivar", "துணைவர்"), T("Thunaivarin", "துணைவரின்")],
    "elder brother": [T("Annan", "அண்ணன்"), T("Annanin", "அண்ணனின்")],
    "younger brother": [T("Thambi", "தம்பி"), T("Thambiyin", "தம்பியின்")],
    "brother": [T("Sagodharan", "சகோதரன்"), T("Sagodharanin", "சகோதரனின்")],
    "elder sister": [T("Akka", "அக்கா"), T("Akkavin", "அக்காவின்")],
    "younger sister": [T("Thangai", "தங்கை"), T("Thangaiyin", "தங்கையின்")],
    "sister": [T("Sagodhari", "சகோதரி"), T("Sagodhariyin", "சகோதரியின்")],
    "sibling": [T("Udanpirappu", "உடன்பிறப்பு"), T("Udanpirappin", "உடன்பிறப்பின்")],
  };
  // Two steps that Tamil names with one word (father's elder brother = Periyappa, ...).
  const TA_PAIR = [
    [["father"], ["elder brother"], T("Periyappa", "பெரியப்பா"), T("Periyappavin", "பெரியப்பாவின்")],
    [["father"], ["younger brother"], T("Chithappa", "சித்தப்பா"), T("Chithappavin", "சித்தப்பாவின்")],
    [["father"], ["elder sister", "younger sister", "sister"], T("Athai", "அத்தை"), T("Athaiyin", "அத்தையின்")],
    [["mother"], ["elder sister"], T("Periyamma", "பெரியம்மா"), T("Periyammavin", "பெரியம்மாவின்")],
    [["mother"], ["younger sister"], T("Chithi", "சித்தி"), T("Chithiyin", "சித்தியின்")],
    [["mother"], ["elder brother", "younger brother", "brother"], T("Mama", "மாமா"), T("Mamavin", "மாமாவின்")],
    [["father", "mother"], ["father"], T("Thatha", "தாத்தா"), T("Thathavin", "தாத்தாவின்")],
    [["father", "mother"], ["mother"], T("Paati", "பாட்டி"), T("Paatiyin", "பாட்டியின்")],
    [["wife", "husband"], ["father"], T("Mamanar", "மாமனார்"), T("Mamanarin", "மாமனாரின்")],
    [["wife", "husband"], ["mother"], T("Mamiyar", "மாமியார்"), T("Mamiyarin", "மாமியாரின்")],
  ];

  // Builds a Tamil description from the phrase, e.g. "wife's elder brother's
  // daughter" -> Manaiviyin annan magal (மனைவியின் அண்ணன் மகள்).
  function tamilDescriptive(phrase) {
    const steps = String(phrase).replace(/half-/g, "").split("'s ");
    const units = [];
    for (let i = 0; i < steps.length; i++) {
      const pair = i + 1 < steps.length && TA_PAIR.find(([x, y]) => x.includes(steps[i]) && y.includes(steps[i + 1]));
      if (pair) { units.push({ nom: pair[2], gen: pair[3], key: "pair" }); i++; continue; }
      const st = TA_STEP[steps[i]];
      if (!st) return null;
      units.push({ nom: st[0], gen: st[1], key: steps[i] });
    }
    const parts = units.map((u, i) => {
      if (i === units.length - 1) return u.nom;
      const kids = ["son", "daughter", "child"];
      // "annan magal" reads more naturally than "annanin magal", but a child
      // of a child keeps the 's: "magalin magan".
      return kids.includes(units[i + 1].key) && !kids.includes(u.key) ? u.nom : u.gen;
    });
    return {
      en: parts.map((p, i) => (i ? p.en.toLowerCase() : p.en)).join(" "),
      ta: parts.map((p) => p.ta).join(" "),
      descriptive: true,
    };
  }

  // All the ways b is related to a (from a's point of view), closest first.
  function relationWays(a, b) {
    relCaches();
    const key = a + ">" + b;
    if (relCache.has(key)) return relCache.get(key);
    let ways = [];
    if (a === b || !PEOPLE[a] || !PEOPLE[b]) { relCache.set(key, ways); return ways; }

    if (spousesOf(a).includes(b)) {
      ways.push({ kind: "spouse", steps: 0.5, phrase: spouseWord(b), english: spouseWord(b),
        tamil: gw(b, T("Kanavar", "கணவர்"), T("Manaivi", "மனைவி"), null), via: null });
    }
    ways.push(...bloodWays(a, b));

    if (!ways.length) {
      // Only when there's no blood or marriage link: b is married to one of
      // a's blood relatives, or is a blood relative of a's spouse.
      spousesOf(b).forEach((s) => {
        if (s === a) return;
        bloodWays(a, s).slice(0, 1).forEach((w) => {
          const sw = spouseWord(b);
          let english = `${w.english}'s ${sw}`, tamil = null;
          if (w.up === 0 && w.down === 1) { english = gw(b, "son-in-law", "daughter-in-law", "child-in-law"); tamil = gw(b, T("Marumagan", "மருமகன்"), T("Marumagal", "மருமகள்"), null); }
          else if (w.up === 1 && w.down === 1) {
            english = gw(b, "brother-in-law", "sister-in-law", "sibling-in-law");
            const o = birthOrder(s, a);
            if (o < 0 && gOf(s) === "m" && gOf(b) === "f") tamil = T("Anni", "அண்ணி");
            if (o < 0 && gOf(s) === "f" && gOf(b) === "m") tamil = T("Athan", "அத்தான்");
          } else if (w.up === 1 && w.down === 0) { english = gw(b, "stepfather", "stepmother", "step-parent"); }
          else if (w.up === 2 && w.down === 1) {
            english = gw(b, "uncle", "aunt", "aunt/uncle") + " (by marriage)";
            const t = w.tamil;
            if (t && t.en === "Periyappa") tamil = T("Periyamma", "பெரியம்மா");
            else if (t && t.en === "Chithappa") tamil = T("Chithi", "சித்தி");
            else if (t && t.en === "Periyamma") tamil = T("Periyappa", "பெரியப்பா");
            else if (t && t.en === "Chithi") tamil = T("Chithappa", "சித்தப்பா");
            else if (t && t.en === "Athai") tamil = T("Mama", "மாமா");
            else if (t && t.en === "Mama") tamil = T("Athai", "அத்தை");
          }
          ways.push(Object.assign({}, w, { kind: "inlaw", via: s, viaSide: "theirs", steps: w.steps + 1,
            phrase: `${w.phrase}'s ${sw}`, english, tamil }));
        });
      });
      spousesOf(a).forEach((s) => {
        if (s === b) return;
        bloodWays(s, b).slice(0, 1).forEach((w) => {
          const sw = spouseWord(s);
          let english = `${sw}'s ${w.english}`, tamil = null;
          if (w.up === 1 && w.down === 0) { english = gw(b, "father-in-law", "mother-in-law", "parent-in-law"); tamil = gw(b, T("Mamanar", "மாமனார்"), T("Mamiyar", "மாமியார்"), null); }
          else if (w.up === 0 && w.down === 1) { english = gw(b, "stepson", "stepdaughter", "stepchild"); }
          else if (w.up === 1 && w.down === 1) {
            english = gw(b, "brother-in-law", "sister-in-law", "sibling-in-law");
            const o = birthOrder(b, s);
            if (gOf(a) === "m" && gOf(b) === "m") tamil = T("Machan", "மச்சான்");
            else if (gOf(a) === "m" && gOf(b) === "f" && o > 0) tamil = T("Machini", "மச்சினி");
            else if (gOf(a) === "f" && gOf(b) === "f") tamil = T("Nathanar", "நாத்தனார்");
            else if (gOf(a) === "f" && gOf(b) === "m" && o > 0) tamil = T("Kozhundhan", "கொழுந்தன்");
          }
          ways.push(Object.assign({}, w, { kind: "inlaw", via: s, viaSide: "mine", steps: w.steps + 1,
            phrase: `${sw}'s ${w.phrase}`, english, tamil }));
        });
      });
    }
    if (!ways.length) {
      // Married into the family on both sides, e.g. husband's brother's wife.
      spousesOf(a).forEach((s) => spousesOf(b).forEach((t) => {
        if (s === t || t === a) return;
        bloodWays(s, t).slice(0, 1).forEach((w) => {
          let tamil = null;
          if (w.up === 1 && w.down === 1 && gOf(a) === "f" && gOf(b) === "f") tamil = T("Ooragathi", "ஓரகத்தி");
          if (w.up === 1 && w.down === 1 && gOf(a) === "m" && gOf(b) === "m") tamil = T("Sagalai", "சகலை");
          ways.push(Object.assign({}, w, { kind: "inlaw2", via: s, via2: t, steps: w.steps + 2,
            phrase: `${spouseWord(s)}'s ${w.phrase}'s ${spouseWord(b)}`,
            english: `${spouseWord(s)}'s ${w.english}'s ${spouseWord(b)}`, tamil }));
        });
      }));
    }
    ways.sort((p, q) => p.steps - q.steps);
    ways = ways.slice(0, 3);
    ways.forEach((w) => {
      if (!w.tamil || !w.tamil.en) {
        const d = tamilDescriptive(w.phrase);
        if (d) w.tamil = Object.assign(d, w.tamil && w.tamil.desc ? { desc: w.tamil.desc } : {});
      }
      const o = KINSHIP_OVERRIDES[w.phrase];
      if (o) w.tamil = Object.assign({}, w.tamil || {}, { en: o.en || (w.tamil && w.tamil.en) || "", ta: o.ta || o.en || "", custom: true });
    });
    relCache.set(key, ways);
    return ways;
  }

  // The Tamil word, in Tamil script.
  function taWord(w) {
    return w && w.tamil ? (w.tamil.ta || w.tamil.en || "") : "";
  }
  // Full label: "பெரியப்பா · uncle".
  function relShort(w) {
    if (!w) return "";
    const ta = taWord(w);
    return ta ? `${ta} · ${w.english}` : w.english;
  }
  // Compact label for small spaces: "பெரியப்பா (uncle)".
  function relCompact(w) {
    if (!w) return "";
    const ta = taWord(w);
    return ta ? `${ta} (${w.english})` : w.english;
  }

  function knownMeId() {
    if (MY_CLAIM && PEOPLE[MY_CLAIM]) return MY_CLAIM;
    let stored = null;
    try { stored = localStorage.getItem("familyTreeMeId"); } catch (e) {}
    return stored && PEOPLE[stored] ? stored : null;
  }

  function pathNode(id, note) {
    const n = document.createElement("div");
    n.className = "rel-node" + (note === "shared" ? " shared" : "");
    const name = document.createElement("span");
    name.className = "rel-node-name";
    name.textContent = PEOPLE[id] ? fullName(PEOPLE[id]) : "Unknown";
    name.addEventListener("click", () => openModal(id));
    n.appendChild(name);
    if (note && note !== "shared") {
      const s = document.createElement("span");
      s.className = "rel-node-note";
      s.textContent = note;
      n.appendChild(s);
    }
    return n;
  }
  function pathArrow(text) {
    const d = document.createElement("div");
    d.className = "rel-arrow";
    d.textContent = text;
    return d;
  }

  function renderWay(w, a, b, container) {
    const youTag = a === knownMeId() ? "you" : null;
    const card = document.createElement("div");
    card.className = "rel-way";
    const head = document.createElement("div");
    head.className = "rel-way-head";
    head.textContent = taWord(w) || capFirst(w.english);
    card.appendChild(head);
    if (w.tamil && w.tamil.desc) {
      const d = document.createElement("div");
      d.className = "rel-way-sub";
      d.textContent = w.tamil.desc.ta;
      card.appendChild(d);
    }
    const en = document.createElement("div");
    en.className = "rel-way-sub";
    en.textContent = `${capFirst(w.english)} · ${w.phrase}`;
    card.appendChild(en);

    const path = document.createElement("div");
    path.className = "rel-path";
    if (w.kind === "spouse") {
      path.appendChild(pathNode(a, youTag));
      path.appendChild(pathArrow("⇄ " + spouseWord(b)));
      path.appendChild(pathNode(b));
    } else {
      if (w.kind === "inlaw2") w = Object.assign({}, w, { viaSide: "both" });
      const start = w.viaSide === "mine" || w.viaSide === "both" ? w.via : a;
      if (w.viaSide === "mine" || w.viaSide === "both") { path.appendChild(pathNode(a, youTag)); path.appendChild(pathArrow("⇄ " + spouseWord(w.via))); }
      w.pathA.forEach((id, i) => {
        if (i === 0) { if (w.viaSide !== "mine" && w.viaSide !== "both") path.appendChild(pathNode(id, youTag)); else path.appendChild(pathNode(id)); return; }
        path.appendChild(pathArrow("↑ " + parentWord(id)));
        if (i === w.pathA.length - 1) {
          const names = w.ancestors.map((c) => PEOPLE[c] ? shortName(PEOPLE[c]) : "").join(" & ");
          const n = pathNode(id, "shared");
          const tag = document.createElement("span");
          tag.className = "rel-node-note";
          tag.textContent = w.ancestors.length > 1 ? `shared ancestors: ${names}` : "shared ancestor";
          n.appendChild(tag);
          path.appendChild(n);
        } else path.appendChild(pathNode(id));
      });
      if (!w.pathA.length) path.appendChild(pathNode(start));
      w.pathB.slice(1).forEach((id) => {
        path.appendChild(pathArrow("↓ " + childWord(id)));
        path.appendChild(pathNode(id));
      });
      if (w.viaSide === "theirs" || w.viaSide === "both") { path.appendChild(pathArrow("⇄ " + spouseWord(b))); path.appendChild(pathNode(b)); }
    }
    card.appendChild(path);

    const fix = document.createElement("button");
    fix.type = "button";
    fix.className = "rel-fix";
    fix.textContent = w.tamil && w.tamil.custom ? "Change the family's word for this" : "Your family uses a different word?";
    fix.addEventListener("click", async () => {
      if (!isApprover) { alert(`Ask an approver to set the word your family uses for "${w.phrase}". It then shows for everyone.`); return; }
      const word = prompt(`What Tamil word does your family use for someone's "${w.phrase}"? (in Tamil, e.g. பெரியப்பா)`, taWord(w));
      if (word === null) return;
      const next = Object.assign({}, KINSHIP_OVERRIDES);
      if (word.trim()) next[w.phrase] = { ta: word.trim() };
      else delete next[w.phrase];
      try {
        await commitWithLog([{ ref: doc(db, "meta", "kinship"), data: { terms: next } }],
          activityEntry("edit", `Set the family word for "${w.phrase}" to ${word.trim() || "(default)"}`, [], {}));
        KINSHIP_OVERRIDES = next;
        clearRelCaches();
        openRelationPanel(a, b);
      } catch (e) { alert("Could not save: " + e.message); }
    });
    card.appendChild(fix);
    container.appendChild(card);
  }

  function relationResult(a, b, container) {
    container.innerHTML = "";
    const pa = PEOPLE[a], pb = PEOPLE[b];
    if (!pa || !pb) return;
    const me = knownMeId();
    const h = document.createElement("div");
    h.className = "modal-title";
    if (a === b) { h.textContent = "That's the same person"; container.appendChild(h); return; }
    const ways = relationWays(a, b);
    if (!ways.length) {
      h.textContent = "No connection found";
      container.appendChild(h);
      const n = document.createElement("div");
      n.className = "edit-note";
      n.textContent = `The tree doesn't link ${shortName(pa)} and ${shortName(pb)} through parents or marriages yet. A missing parent is the usual reason.`;
      container.appendChild(n);
      return;
    }
    const first = ways[0];
    const term = relCompact(first);
    h.textContent = a === me ? `${shortName(pb)} is your ${term}` : `${shortName(pb)} is ${shortName(pa)}'s ${term}`;
    container.appendChild(h);
    if (ways.length > 1) {
      const n = document.createElement("div");
      n.className = "rel-multi";
      n.textContent = `Related in ${ways.length} ways`;
      container.appendChild(n);
    }
    ways.forEach((w) => renderWay(w, a, b, container));
  }

  function openRelationPanel(a, b) {
    showImportPanel((body) => {
      const result = document.createElement("div");
      body.appendChild(result);
      relationResult(a, b, result);
      const more = document.createElement("div");
      more.className = "edit-actions";
      const cmp = document.createElement("button");
      cmp.type = "button";
      cmp.className = "edit-btn-secondary";
      cmp.textContent = "Compare two other people";
      cmp.addEventListener("click", () => openComparePanel(a, b));
      more.appendChild(cmp);
      body.appendChild(more);
    });
  }

  function openComparePanel(a, b) {
    showImportPanel((body) => {
      const h = document.createElement("div");
      h.className = "modal-title";
      h.textContent = "How are two people related?";
      body.appendChild(h);
      const form = document.createElement("div");
      form.className = "rel-compare";
      const la = document.createElement("label"); la.textContent = "Person A";
      const sa = buildPersonSelect(a || knownMeId() || "");
      const lb = document.createElement("label"); lb.textContent = "Person B";
      const sb = buildPersonSelect(b || "");
      [sa, sb].forEach((s) => { s.firstChild.textContent = "Choose someone…"; });
      form.appendChild(la); form.appendChild(sa); form.appendChild(lb); form.appendChild(sb);
      body.appendChild(form);
      const result = document.createElement("div");
      result.className = "rel-compare-result";
      body.appendChild(result);
      function update() {
        if (sa.value && sb.value) relationResult(sa.value, sb.value, result);
        else result.innerHTML = '<div class="empty-note">Pick two people.</div>';
      }
      sa.addEventListener("change", update);
      sb.addEventListener("change", update);
      update();
    });
  }

  // ---------------- Claim your profile ----------------
  // profileOwners/{personId} = { email, managed, name }: who has claimed or
  // looks after each profile. claims/{email} = { personId } keeps it to one
  // claimed profile per Google account. Claims take effect immediately and are
  // logged; edits to your own profile still go through approval.

  let OWNERS = {};
  let MY_CLAIM = null;
  let EMAIL_TO_PERSON = {};

  function applyOwners(map) {
    OWNERS = map;
    MY_CLAIM = null;
    EMAIL_TO_PERSON = {};
    Object.entries(map).forEach(([pid, o]) => {
      if (o.managed) return;
      EMAIL_TO_PERSON[o.email] = pid;
      if (o.email === currentUserEmail) MY_CLAIM = pid;
    });
    updateAccountInfo();
  }

  document.getElementById("btn-my-profile").addEventListener("click", () => {
    document.getElementById("tools-menu").classList.add("hidden");
    if (MY_CLAIM && PEOPLE[MY_CLAIM]) openProfileWelcome(); else openClaimPanel();
  });
  document.getElementById("btn-compare").addEventListener("click", () => {
    document.getElementById("tools-menu").classList.add("hidden");
    openComparePanel(knownMeId(), "");
  });

  function myManagedIds() {
    return Object.keys(OWNERS).filter((pid) => OWNERS[pid].managed && OWNERS[pid].email === currentUserEmail && PEOPLE[pid]);
  }

  function ownerDisplayName(o) {
    const pid = o && EMAIL_TO_PERSON[o.email];
    return pid && PEOPLE[pid] ? fullName(PEOPLE[pid]) : (o && o.name) || "someone";
  }

  async function claimProfile(pid) {
    const p = PEOPLE[pid];
    if (!p) return false;
    const owner = OWNERS[pid];
    if (owner && owner.email !== currentUserEmail) {
      alert(`${fullName(p)} has already been claimed by ${ownerDisplayName(owner)}. If that's wrong, ask an approver to remove the claim.`);
      return false;
    }
    if (owner && !owner.managed) return true;
    if (MY_CLAIM && MY_CLAIM !== pid && !confirm(`Switch your profile from ${fullName(PEOPLE[MY_CLAIM])} to ${fullName(p)}?`)) return false;
    const u = auth.currentUser;
    const ops = [];
    if (MY_CLAIM && MY_CLAIM !== pid) ops.push({ ref: doc(db, "profileOwners", MY_CLAIM), data: null });
    ops.push({ ref: doc(db, "profileOwners", pid), data: { email: currentUserEmail, managed: false, name: (u && u.displayName) || "" } });
    ops.push({ ref: doc(db, "claims", currentUserEmail), data: { personId: pid } });
    try {
      await commitWithLog(ops, activityEntry("claim", `Claimed ${fullName(p)} as their own profile`, [pid], {}));
    } catch (e) {
      alert("Could not claim this profile: " + e.message);
      return false;
    }
    const map = Object.assign({}, OWNERS);
    Object.keys(map).forEach((k) => { if (map[k].email === currentUserEmail && !map[k].managed) delete map[k]; });
    map[pid] = { email: currentUserEmail, managed: false, name: (u && u.displayName) || "" };
    applyOwners(map);
    try { localStorage.setItem("familyTreeMeId", pid); } catch (e) {}
    clearRelCaches();
    updateGoToMeLabel();
    render();
    return true;
  }

  async function setManaged(pid, on) {
    const p = PEOPLE[pid];
    if (!p) return;
    const u = auth.currentUser;
    try {
      await commitWithLog(
        [{ ref: doc(db, "profileOwners", pid), data: on ? { email: currentUserEmail, managed: true, name: (u && u.displayName) || "" } : null }],
        activityEntry(on ? "manage" : "unmanage", on ? `Now looks after ${fullName(p)}'s profile` : `Stopped looking after ${fullName(p)}'s profile`, [pid], {}));
    } catch (e) { alert("Could not save: " + e.message); }
  }

  async function removeClaim(pid) {
    const o = OWNERS[pid];
    const p = PEOPLE[pid];
    if (!o || !p) return;
    if (!confirm(`Remove ${ownerDisplayName(o)}'s claim on ${fullName(p)}? They can claim the right profile afterwards.`)) return;
    const ops = [{ ref: doc(db, "profileOwners", pid), data: null }];
    if (!o.managed) ops.push({ ref: doc(db, "claims", o.email), data: null });
    try {
      await commitWithLog(ops, activityEntry("unclaim", `Removed the claim on ${fullName(p)} (was ${o.email})`, [pid], {}));
    } catch (e) { alert("Could not remove the claim: " + e.message); }
  }

  function claimSuggestions() {
    const u = auth.currentUser;
    const tokens = ((u && u.displayName) || "").toLowerCase().split(/\s+/).filter((t) => t.length > 1);
    if (!tokens.length) return [];
    return Object.values(PEOPLE)
      .filter((p) => !p.deceased && !(OWNERS[p.id] && !OWNERS[p.id].managed))
      .map((p) => {
        let s = 0;
        if (p.firstName && tokens.includes(p.firstName.toLowerCase().split(/\s+/)[0])) s += 3;
        if (p.lastName && tokens.includes(p.lastName.toLowerCase())) s += 2;
        if (p.nickname && tokens.includes(p.nickname.toLowerCase())) s += 2;
        if (p.maidenName && tokens.includes(p.maidenName.toLowerCase())) s += 1;
        return { p, s };
      })
      .filter((x) => x.s >= 3)
      .sort((x, y) => y.s - x.s)
      .slice(0, 5)
      .map((x) => x.p);
  }

  function personHint(p) {
    const bits = [];
    const y = yearOf(p.birthDate);
    if (y) bits.push("b. " + y);
    const parents = [p.fatherId, p.motherId].map((id) => PEOPLE[id] && shortName(PEOPLE[id])).filter(Boolean);
    if (parents.length) bits.push(`${gw(p.id, "son", "daughter", "child")} of ${parents.join(" and ")}`);
    else if (p.partners && p.partners[0] && PEOPLE[p.partners[0].id]) bits.push(`married to ${shortName(PEOPLE[p.partners[0].id])}`);
    return bits.join(" · ");
  }

  function claimCard(p) {
    const card = document.createElement("div");
    card.className = "claim-card";
    const info = document.createElement("div");
    const n = document.createElement("div");
    n.className = "claim-name";
    n.textContent = fullName(p);
    const hint = document.createElement("div");
    hint.className = "claim-hint";
    hint.textContent = personHint(p);
    info.appendChild(n); info.appendChild(hint);
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "edit-btn-primary";
    btn.textContent = "This is me";
    btn.addEventListener("click", async () => {
      btn.disabled = true;
      if (await claimProfile(p.id)) openProfileWelcome();
      else btn.disabled = false;
    });
    card.appendChild(info);
    card.appendChild(btn);
    return card;
  }

  function openClaimPanel() {
    showImportPanel((body) => {
      const u = auth.currentUser;
      const first = ((u && u.displayName) || "").split(/\s+/)[0];
      const h = document.createElement("div");
      h.className = "modal-title";
      h.textContent = first ? `Welcome, ${first}` : "Welcome";
      body.appendChild(h);
      const note = document.createElement("div");
      note.className = "edit-note";
      note.textContent = "Which one is you? Claiming your profile links it to your Google account, so the app knows who you are on every device.";
      body.appendChild(note);

      const sugg = claimSuggestions();
      if (sugg.length) sugg.forEach((p) => body.appendChild(claimCard(p)));

      const search = document.createElement("input");
      search.type = "text";
      search.className = "claim-search";
      search.placeholder = sugg.length ? "Not listed? Search your name" : "Search your name";
      body.appendChild(search);
      const results = document.createElement("div");
      body.appendChild(results);
      search.addEventListener("input", () => {
        results.innerHTML = "";
        const q = search.value.trim().toLowerCase();
        if (q.length < 2) return;
        Object.values(PEOPLE).filter((p) => !p.deceased && matchesQuery(p, q)).slice(0, 8)
          .forEach((p) => results.appendChild(claimCard(p)));
      });

      const notIn = document.createElement("details");
      notIn.className = "claim-notin";
      const sum = document.createElement("summary");
      sum.textContent = "I'm not in the tree yet";
      notIn.appendChild(sum);
      const txt = document.createElement("div");
      txt.className = "edit-note";
      txt.textContent = "Find your mother or father, open them, and use Edit → Children → Add a new child. Once an approver accepts it, come back here (⚙ menu → Claim your profile) and claim it.";
      notIn.appendChild(txt);
      body.appendChild(notIn);

      const actions = document.createElement("div");
      actions.className = "edit-actions";
      const skip = document.createElement("button");
      skip.type = "button";
      skip.className = "edit-btn-secondary";
      skip.textContent = "Skip for now";
      skip.addEventListener("click", () => {
        try { localStorage.setItem("familyTreeClaimSkipped:" + currentUserEmail, "1"); } catch (e) {}
        closeModal();
      });
      actions.appendChild(skip);
      body.appendChild(actions);
    });
  }

  function profileChecklistEl(pid, withHeading) {
    const p = PEOPLE[pid];
    const wrap = document.createElement("div");
    wrap.className = "profile-check";
    const score = completeness(p);
    const top = document.createElement("div");
    top.className = "profile-check-top";
    top.textContent = withHeading ? (pid === MY_CLAIM ? `${fullName(p)} (you)` : fullName(p)) : "Your profile";
    const pct = document.createElement("span");
    pct.textContent = `${Math.round(score * 100)}%`;
    top.appendChild(pct);
    wrap.appendChild(top);
    const bar = document.createElement("div");
    bar.className = "progress-bar";
    const fill = document.createElement("div");
    fill.style.width = `${Math.round(score * 100)}%`;
    bar.appendChild(fill);
    wrap.appendChild(bar);
    const gaps = gapsFor(p, true, pid === MY_CLAIM);
    gaps.forEach((g) => {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "profile-check-item";
      b.textContent = (g.icon || "＋") + " " + g.todo;
      b.addEventListener("click", () => openEditForm(pid));
      wrap.appendChild(b);
    });
    if (!gaps.length) {
      const done = document.createElement("div");
      done.className = "edit-note";
      done.textContent = "Everything's filled in.";
      wrap.appendChild(done);
    }
    return wrap;
  }

  function openProfileWelcome() {
    const pid = MY_CLAIM;
    if (!pid || !PEOPLE[pid]) { openClaimPanel(); return; }
    showImportPanel((body) => {
      const h = document.createElement("div");
      h.className = "modal-title";
      h.textContent = `You're ${fullName(PEOPLE[pid])}`;
      body.appendChild(h);
      ["“Go to me” works on every device you sign in on",
        "Relationships are shown from your point of view",
        "Calendar reminders use your close family"].forEach((t) => {
        const r = document.createElement("div");
        r.className = "claim-benefit";
        r.textContent = "✓ " + t;
        body.appendChild(r);
      });
      body.appendChild(profileChecklistEl(pid, false));
      const managed = myManagedIds();
      if (managed.length) {
        const mh = document.createElement("div");
        mh.className = "claim-subhead";
        mh.textContent = "Profiles you look after";
        body.appendChild(mh);
        managed.forEach((m) => body.appendChild(profileChecklistEl(m, true)));
      }
      const tip = document.createElement("div");
      tip.className = "edit-note";
      tip.textContent = "Looking after a child's or an elder's profile? Open their profile and tap “I look after this profile”. Changes still go to an approver, like any edit.";
      body.appendChild(tip);
      const actions = document.createElement("div");
      actions.className = "edit-actions";
      const go = document.createElement("button");
      go.type = "button"; go.className = "edit-btn-primary"; go.textContent = "Done";
      go.addEventListener("click", closeModal);
      const sw = document.createElement("button");
      sw.type = "button"; sw.className = "edit-btn-secondary"; sw.textContent = "That's not me";
      sw.addEventListener("click", openClaimPanel);
      actions.appendChild(go); actions.appendChild(sw);
      body.appendChild(actions);
    });
  }

  // Relationship + ownership block for the person popup.
  function modalIdentityEl(id) {
    const wrap = document.createElement("div");
    wrap.className = "modal-identity";
    const me = knownMeId();
    if (id === me) {
      const chip = document.createElement("span");
      chip.className = "rel-chip";
      chip.textContent = MY_CLAIM === id ? "✓ This is you" : "This is you (on this device)";
      wrap.appendChild(chip);
    } else if (me) {
      const ways = relationWays(me, id);
      if (ways.length) {
        const chip = document.createElement("span");
        chip.className = "rel-chip";
        chip.textContent = "Your " + relShort(ways[0]);
        wrap.appendChild(chip);
        const ph = document.createElement("div");
        ph.className = "rel-phrase";
        ph.textContent = capFirst(ways[0].phrase) + (ways.length > 1 ? ` · related ${ways.length} ways` : "");
        wrap.appendChild(ph);
      }
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "rel-btn";
      btn.textContent = "🔗 How are we related?";
      btn.addEventListener("click", () => openRelationPanel(me, id));
      wrap.appendChild(btn);
    }

    const o = OWNERS[id];
    const line = document.createElement("div");
    line.className = "modal-owner";
    if (o && !o.managed && o.email !== currentUserEmail) {
      line.textContent = `✓ Claimed by ${o.name || "a family member"}`;
    } else if (o && o.managed) {
      line.textContent = o.email === currentUserEmail ? "You look after this profile" : `Looked after by ${ownerDisplayName(o)}`;
      if (o.email === currentUserEmail) {
        const stop = document.createElement("button");
        stop.type = "button"; stop.className = "rel-link"; stop.textContent = "Stop";
        stop.addEventListener("click", async () => { await setManaged(id, false); openModal(id); });
        line.appendChild(document.createTextNode(" · "));
        line.appendChild(stop);
      }
    } else if (!o && !PEOPLE[id].deceased) {
      const claimBtn = document.createElement("button");
      claimBtn.type = "button"; claimBtn.className = "rel-link"; claimBtn.textContent = "This is me";
      claimBtn.addEventListener("click", async () => { if (await claimProfile(id)) openProfileWelcome(); });
      line.appendChild(claimBtn);
      if (MY_CLAIM) {
        const manageBtn = document.createElement("button");
        manageBtn.type = "button"; manageBtn.className = "rel-link"; manageBtn.textContent = "I look after this profile";
        manageBtn.title = "For children, or elders without a Google account";
        manageBtn.addEventListener("click", async () => { await setManaged(id, true); openModal(id); });
        line.appendChild(document.createTextNode(" · "));
        line.appendChild(manageBtn);
      }
    }
    if (o && isApprover && o.email !== currentUserEmail) {
      const rm = document.createElement("button");
      rm.type = "button"; rm.className = "rel-link"; rm.textContent = "Remove claim";
      rm.addEventListener("click", async () => { await removeClaim(id); openModal(id); });
      line.appendChild(document.createTextNode(" · "));
      line.appendChild(rm);
    }
    if (line.childNodes.length) wrap.appendChild(line);
    return wrap;
  }

  // ---------------- Help fill the tree ----------------

  const TODO_HIDDEN_KEY = "familyTreeTodoHidden";
  let todoScope = "family";
  let todoStatus = "";
  const todoOpen = new Set(["birth"]);
  const TODO_CAT_NOTES = {
    birth: "Most useful: add the day and month so their birthday shows up. Add the year too if you know it.",
    birthdm: "Add the day and month so their birthday shows up in reminders.",
    birthyear: "Their birthday already shows up. Add the year if anyone knows it.",
    wedding: "Day and month are enough for anniversary reminders; add the year if known.",
  };

  function todoHidden() {
    try { return new Set(JSON.parse(localStorage.getItem(TODO_HIDDEN_KEY) || "[]")); } catch (e) { return new Set(); }
  }
  function hideTodo(key) {
    const s = todoHidden();
    s.add(key);
    try { localStorage.setItem(TODO_HIDDEN_KEY, JSON.stringify([...s])); } catch (e) {}
  }

  // Each gap: { cat, key, todo, partial, ... }. withBio adds the "About" line (own profile only).
  function gapsFor(p, withBio, self) {
    if (!p) return [];
    const gaps = [];
    const bd = parseDateParts(p.birthDate);
    const hasDayMonth = !!(bd.m && bd.day);
    if (!hasDayMonth && !bd.y) gaps.push({ cat: "birth", key: `birth:${p.id}`, todo: self ? "Add your birthday" : "Add birthday", icon: "🎂" });
    else if (!hasDayMonth) gaps.push({ cat: "birthdm", key: `birth:${p.id}`, todo: "Add the birthday's day and month", partial: true, note: "only " + bd.y, icon: "🎂" });
    else if (!bd.y) gaps.push({ cat: "birthyear", key: `birthyear:${p.id}`, todo: "Add the birth year, if known", partial: true, note: formatDate(p.birthDate) + " known", icon: "📅" });
    if (!p.birthPlace) gaps.push({ cat: "birthplace", key: `birthplace:${p.id}`, todo: "Add birthplace", icon: "📍" });
    if (!p.deceased && !p.residence) gaps.push({ cat: "residence", key: `residence:${p.id}`, todo: self ? "Add where you live" : "Add where they live", icon: "🏠" });
    if (!THUMBS[p.id]) gaps.push({ cat: "photo", key: `photo:${p.id}`, todo: "Add a photo", icon: "📷" });
    if (p.deceased && !parseDateParts(p.deathDate).y) gaps.push({ cat: "death", key: `death:${p.id}`, todo: "Add when they passed away", icon: "🕊" });
    (p.partners || []).forEach((sp) => {
      if (!PEOPLE[sp.id]) return;
      const md = parseDateParts(sp.marriageDate);
      const hasDM = !!(md.m && md.day);
      if (hasDM && md.y) return;
      // Day + month is what anniversary reminders need; the year is a bonus.
      const note = hasDM ? formatDate(sp.marriageDate) + " known" : md.y ? "only " + md.y : "";
      gaps.push({ cat: "wedding", key: `wedding:${[p.id, sp.id].sort().join("|")}`, todo: `Add wedding date with ${shortName(PEOPLE[sp.id])}`,
        other: sp.id, icon: "💍", partial: hasDM || !!md.y, note });
    });
    if (withBio && !(p.bio && p.bio.trim())) gaps.push({ cat: "bio", key: `bio:${p.id}`, todo: self ? "Write a line about you" : "Write a line about them", icon: "📝" });
    return gaps;
  }

  function completeness(p) {
    const total = 4 + (p.partners || []).filter((sp) => PEOPLE[sp.id]).length;
    let missing = 0;
    gapsFor(p, false).forEach((g) => { missing += g.partial ? 0.5 : 1; });
    return total ? Math.max(0, (total - missing) / total) : 1;
  }

  const TODO_CATS = [
    ["birth", "🎂 Birthday missing"],
    ["birthdm", "🎂 Only the birth year known"],
    ["photo", "📷 Photos"],
    ["birthplace", "📍 Birthplaces"],
    ["residence", "🏠 Where they live"],
    ["wedding", "💍 Wedding dates"],
    ["death", "🕊 When they passed away"],
    ["birthyear", "📅 Birth year missing"],
  ];

  function todoScopeIds() {
    const me = knownMeId();
    if (todoScope === "family" && me) return relativesWithin(me, 4);
    return new Set(Object.keys(PEOPLE));
  }

  function collectGaps(ids) {
    const hidden = todoHidden();
    const byCat = {};
    TODO_CATS.forEach(([c]) => { byCat[c] = []; });
    const seen = new Set();
    ids.forEach((id) => {
      gapsFor(PEOPLE[id], false).forEach((g) => {
        if (hidden.has(g.key) || seen.has(g.key)) return;
        seen.add(g.key);
        byCat[g.cat].push(Object.assign({ id }, g));
      });
    });
    const me = knownMeId();
    Object.values(byCat).forEach((list) => list.sort((x, y) => {
      const rx = me ? (relationWays(me, x.id)[0] || { steps: 99 }).steps : 0;
      const ry = me ? (relationWays(me, y.id)[0] || { steps: 99 }).steps : 0;
      return rx - ry;
    }));
    return byCat;
  }

  function dateInputs(existing) {
    const parts = parseDateParts(existing);
    const wrap = document.createElement("span");
    wrap.className = "qf-date";
    const mk = (ph, val, w) => {
      const i = document.createElement("input");
      i.type = "text"; i.inputMode = "numeric"; i.placeholder = ph; i.value = val || ""; i.style.width = w;
      wrap.appendChild(i);
      return i;
    };
    const y = mk("Year", parts.y, "62px"), m = mk("Mon", parts.m, "48px"), d = mk("Day", parts.day, "44px");
    return { wrap, value: () => combineDateParts(y.value, m.value, d.value) };
  }

  async function quickSave(ids, mutate, summary, statusEl) {
    statusEl.textContent = "Saving…";
    mutate();
    ids.forEach((id) => markDirty(id));
    const res = await refreshAfterEdit(summary, { quiet: true });
    if (res === "submitted") todoStatus = `Sent for approval: ${summary}. It'll appear once an approver accepts it.`;
    else if (res === "saved") todoStatus = `Saved: ${summary}.`;
    else todoStatus = "";
    if (state.view === "todo") renderTodo();
  }

  function todoRow(g) {
    const p = PEOPLE[g.id];
    const row = document.createElement("div");
    row.className = "qf-row";
    const head = document.createElement("div");
    head.className = "qf-head";
    const name = document.createElement("span");
    name.className = "qf-name";
    name.textContent = g.cat === "wedding" ? `${shortName(p)} & ${shortName(PEOPLE[g.other])}` : fullName(p);
    name.addEventListener("click", () => openModal(g.id));
    head.appendChild(name);
    const me = knownMeId();
    const w = me && me !== g.id ? relationWays(me, g.id)[0] : null;
    const rel = document.createElement("span");
    rel.className = "qf-rel";
    rel.textContent = [me === g.id ? "you" : w ? "your " + relCompact(w) : "",
      g.note || ""].filter(Boolean).join(" · ");
    head.appendChild(rel);
    row.appendChild(head);

    const ctl = document.createElement("div");
    ctl.className = "qf-controls";
    const status = document.createElement("span");
    status.className = "qf-status";
    const save = document.createElement("button");
    save.type = "button"; save.className = "edit-btn-primary qf-save"; save.textContent = "Save";
    const nm = fullName(p);

    if (["birth", "birthdm", "birthyear", "death"].includes(g.cat)) {
      const field = g.cat === "death" ? "deathDate" : "birthDate";
      const di = dateInputs(p[field]);
      ctl.appendChild(di.wrap);
      save.addEventListener("click", () => {
        const v = di.value();
        if (!v) { status.textContent = field === "birthDate" ? "Enter the day and month (year optional)." : "Enter at least the year."; return; }
        if (field === "deathDate" && !parseDateParts(v).y) { status.textContent = "Enter at least the year."; return; }
        quickSave([g.id], () => { p[field] = v; if (field === "deathDate") p.deceased = true; },
          `Edit ${nm} (${field === "birthDate" ? "birth date" : "date of death"})`, status);
      });
      ctl.appendChild(save);
    } else if (g.cat === "wedding") {
      const sp = (p.partners || []).find((s) => s.id === g.other);
      const di = dateInputs(sp && sp.marriageDate);
      ctl.appendChild(di.wrap);
      save.addEventListener("click", () => {
        const v = di.value();
        if (!v) { status.textContent = "Enter the day and month (year optional)."; return; }
        quickSave([g.id, g.other], () => {
          [[g.id, g.other], [g.other, g.id]].forEach(([x, y]) => {
            const e = (PEOPLE[x].partners || []).find((s) => s.id === y);
            if (e) e.marriageDate = v;
          });
        }, `Edit ${shortName(p)} & ${shortName(PEOPLE[g.other])}'s wedding date`, status);
      });
      ctl.appendChild(save);
    } else if (g.cat === "birthplace" || g.cat === "residence") {
      const input = document.createElement("input");
      input.type = "text";
      input.className = "qf-text";
      input.placeholder = "Town, district, state";
      ctl.appendChild(input);
      save.addEventListener("click", async () => {
        const v = input.value.trim();
        if (!v) { status.textContent = "Enter a place."; return; }
        status.textContent = "Finding it on the map…";
        const geo = await geocodeOnline(v);
        const coords = geo ? { lat: geo.lat, lon: geo.lon } : null;
        quickSave([g.id], () => {
          if (g.cat === "birthplace") { p.birthPlace = v; p.birthCoords = coords; }
          else { p.residence = v; p.residenceCoords = coords; }
        }, `Edit ${nm} (${g.cat === "birthplace" ? "birthplace" : "residence"})`, status);
      });
      ctl.appendChild(save);
    } else if (g.cat === "photo") {
      const fileIn = document.createElement("input");
      fileIn.type = "file"; fileIn.accept = "image/*"; fileIn.className = "hidden";
      const choose = document.createElement("button");
      choose.type = "button"; choose.className = "edit-btn-primary qf-save"; choose.textContent = "Choose photo";
      choose.addEventListener("click", () => fileIn.click());
      fileIn.addEventListener("change", async () => {
        const f = fileIn.files[0];
        if (!f) return;
        status.textContent = "Preparing photo…";
        try {
          const imgs = await makeProfileImages(f);
          pendingExtras.photos[g.id] = { data: imgs.full };
          pendingExtras.thumbs[g.id] = { data: imgs.thumb };
          quickSave([], () => {}, `Edit ${nm}`, status);
        } catch (e) { status.textContent = "Couldn't read that image."; }
      });
      ctl.appendChild(fileIn);
      ctl.appendChild(choose);
    }
    const dk = document.createElement("button");
    dk.type = "button"; dk.className = "qf-dontknow"; dk.textContent = "Don't know";
    dk.title = "Hide this from your list";
    dk.addEventListener("click", () => { hideTodo(g.key); renderTodo(); });
    ctl.appendChild(dk);
    ctl.appendChild(status);
    row.appendChild(ctl);
    return row;
  }

  function renderTodo() {
    const root = document.getElementById("todo-content");
    root.innerHTML = "";
    const me = knownMeId();
    if (todoScope === "family" && !me) todoScope = "all";

    const allIds = Object.keys(PEOPLE);
    const avg = allIds.length ? allIds.reduce((s, id) => s + completeness(PEOPLE[id]), 0) / allIds.length : 1;
    const top = document.createElement("div");
    top.className = "todo-top";
    const prog = document.createElement("div");
    prog.className = "todo-progress";
    prog.innerHTML = `<div class="todo-progress-label"><span>Whole tree</span><span>${Math.round(avg * 100)}% complete</span></div>`;
    const bar = document.createElement("div");
    bar.className = "progress-bar";
    const fill = document.createElement("div");
    fill.style.width = `${Math.round(avg * 100)}%`;
    bar.appendChild(fill);
    prog.appendChild(bar);
    top.appendChild(prog);

    const seg = document.createElement("div");
    seg.className = "todo-seg";
    [["family", "Your family"], ["all", "Everyone"]].forEach(([v, t]) => {
      const b = document.createElement("button");
      b.type = "button";
      b.textContent = t;
      b.className = todoScope === v ? "active" : "";
      if (v === "family" && !me) { b.disabled = true; b.title = "Claim your profile first (⚙ menu)"; }
      b.addEventListener("click", () => { todoScope = v; renderTodo(); });
      seg.appendChild(b);
    });
    top.appendChild(seg);
    root.appendChild(top);

    if (todoStatus) {
      const st = document.createElement("div");
      st.className = "todo-status";
      st.textContent = todoStatus;
      root.appendChild(st);
    }
    if (!me) {
      const n = document.createElement("div");
      n.className = "todo-claim-note";
      n.textContent = "Claim your profile to see your own family's gaps first. ";
      const b = document.createElement("button");
      b.type = "button"; b.className = "whats-new-link"; b.textContent = "Claim your profile →";
      b.addEventListener("click", openClaimPanel);
      n.appendChild(b);
      root.appendChild(n);
    }

    const mine = [me, ...myManagedIds()].filter((x, i, arr) => x && arr.indexOf(x) === i && MY_CLAIM);
    if (mine.length) {
      const sec = document.createElement("div");
      sec.className = "todo-section";
      sec.innerHTML = `<h3>${mine.length > 1 ? "Your profiles" : "Your profile"}</h3>`;
      const grid = document.createElement("div");
      grid.className = "todo-mine";
      mine.forEach((pid) => grid.appendChild(profileChecklistEl(pid, true)));
      sec.appendChild(grid);
      root.appendChild(sec);
    }

    const ids = todoScopeIds();
    const byCat = collectGaps(ids);
    const sec = document.createElement("div");
    sec.className = "todo-section";
    sec.innerHTML = `<h3>${todoScope === "family" ? "Gaps in your family" : "Gaps in the whole tree"}</h3>`;
    TODO_CATS.forEach(([cat, label]) => {
      const list = byCat[cat];
      if (!list.length) return;
      const det = document.createElement("details");
      det.className = "todo-cat";
      det.open = todoOpen.has(cat);
      det.addEventListener("toggle", () => { if (det.open) todoOpen.add(cat); else todoOpen.delete(cat); });
      const sum = document.createElement("summary");
      const partial = list.filter((g) => g.partial).length;
      sum.innerHTML = `<span>${label}</span><span class="todo-count">${list.length}</span>`;
      if (partial) sum.title = `${partial} only have a year`;
      det.appendChild(sum);
      const body = document.createElement("div");
      body.className = "todo-cat-body";
      if (TODO_CAT_NOTES[cat]) {
        const n = document.createElement("div");
        n.className = "todo-cat-note";
        n.textContent = TODO_CAT_NOTES[cat];
        body.appendChild(n);
      }
      let shown = 0;
      function more() {
        list.slice(shown, shown + 20).forEach((g) => body.insertBefore(todoRow(g), moreBtn));
        shown += 20;
        moreBtn.classList.toggle("hidden", shown >= list.length);
        moreBtn.textContent = `Show more (${Math.max(0, list.length - shown)})`;
      }
      const moreBtn = document.createElement("button");
      moreBtn.type = "button"; moreBtn.className = "ghost-btn";
      moreBtn.addEventListener("click", more);
      body.appendChild(moreBtn);
      more();
      det.appendChild(body);
      sec.appendChild(det);
    });
    if (!TODO_CATS.some(([c]) => byCat[c].length)) {
      const n = document.createElement("div");
      n.className = "empty-note";
      n.textContent = "Nothing missing here.";
      sec.appendChild(n);
    }
    const hiddenCount = todoHidden().size;
    if (hiddenCount) {
      const h = document.createElement("button");
      h.type = "button"; h.className = "rel-link todo-unhide";
      h.textContent = `Show the ${hiddenCount} you marked “Don't know”`;
      h.addEventListener("click", () => { try { localStorage.removeItem(TODO_HIDDEN_KEY); } catch (e) {} renderTodo(); });
      sec.appendChild(h);
    }
    root.appendChild(sec);
  }

  // ---------------- Calendar file (.ics) ----------------
  // A one-time download of yearly repeating events that the phone's own
  // calendar then reminds about. Milestone years are cut out of the repeating
  // event and added as their own highlighted event.

  // Blood relatives within maxSteps parent/child steps of startId, plus spouses.
  function relativesWithin(startId, maxSteps) {
    const dist = new Map([[startId, 0]]);
    const queue = [startId];
    while (queue.length) {
      const id = queue.shift();
      const p = PEOPLE[id];
      if (!p || dist.get(id) >= maxSteps) continue;
      [p.motherId, p.fatherId, ...(p.childrenIds || [])].forEach((nid) => {
        if (nid && PEOPLE[nid] && !dist.has(nid)) { dist.set(nid, dist.get(id) + 1); queue.push(nid); }
      });
    }
    const result = new Set(dist.keys());
    Array.from(dist.keys()).forEach((id) => (PEOPLE[id].partners || []).forEach((sp) => { if (PEOPLE[sp.id]) result.add(sp.id); }));
    return result;
  }

  // Each dated item: { kind, uid, title, milestoneTitle(years), month, day, startYear, description }
  function calendarItems(ids, wantBirthdays, wantAnniversaries) {
    const items = [];
    if (wantBirthdays) {
      ids.forEach((id) => {
        const p = PEOPLE[id];
        if (!p || p.deceased) return;
        const parts = parseDateParts(p.birthDate);
        if (!parts.m || !parts.day) return;
        items.push({
          kind: "birthday", uid: `bday-${id}`,
          title: `🎂 ${fullName(p)}'s birthday`,
          milestoneTitle: (n) => `🎉 ${fullName(p)} turns ${n}`,
          month: +parts.m, day: +parts.day, startYear: +parts.y || 0,
          description: parts.y ? `Born ${formatDate(p.birthDate)}` : "",
        });
      });
    }
    if (wantAnniversaries) {
      const seen = new Set();
      ids.forEach((id) => {
        const p = PEOPLE[id];
        if (!p || p.deceased) return;
        (p.partners || []).forEach((sp) => {
          const other = PEOPLE[sp.id];
          if (!sp.marriageDate || (other && other.deceased)) return;
          const key = [id, sp.id].sort().join("-");
          if (seen.has(key)) return;
          seen.add(key);
          const parts = parseDateParts(sp.marriageDate);
          if (!parts.m || !parts.day) return;
          const names = `${shortName(p)} & ${other ? shortName(other) : "Unknown"}`;
          items.push({
            kind: "anniversary", uid: `anniv-${key}`,
            title: `💍 ${names}'s anniversary`,
            milestoneTitle: (n) => `🎉 ${names}'s ${ordinal(n)} anniversary`,
            month: +parts.m, day: +parts.day, startYear: +parts.y || 0,
            description: parts.y ? `Married ${formatDate(sp.marriageDate)}` : "",
          });
        });
      });
    }
    return items;
  }

  const icsEncoder = new TextEncoder();
  function icsFold(line) {
    const out = [];
    let cur = "", bytes = 0;
    for (const ch of line) {
      const b = icsEncoder.encode(ch).length;
      if (bytes + b > 73) { out.push(cur); cur = " " + ch; bytes = 1 + b; }
      else { cur += ch; bytes += b; }
    }
    out.push(cur);
    return out.join("\r\n");
  }
  function icsText(s) {
    return String(s).replace(/\\/g, "\\\\").replace(/;/g, "\\;").replace(/,/g, "\\,").replace(/\r?\n/g, "\\n");
  }
  function icsDate(y, m, d) {
    return `${y}${String(m).padStart(2, "0")}${String(d).padStart(2, "0")}`;
  }
  // 29 Feb falls back to 28 Feb in non-leap years.
  function dayInYear(y, m, d) {
    const last = new Date(y, m, 0).getDate();
    return Math.min(d, last);
  }

  function buildIcs(items, alarm) {
    const now = new Date();
    const stamp = now.toISOString().replace(/[-:]/g, "").replace(/\.\d+Z$/, "Z");
    const thisYear = now.getFullYear();
    const lines = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//My Family Tree//Dates//EN", "CALSCALE:GREGORIAN",
      "METHOD:PUBLISH", "X-WR-CALNAME:Family birthdays & anniversaries"];
    const alarms = [];
    if (alarm === "day" || alarm === "both") alarms.push("PT9H");
    if (alarm === "before" || alarm === "both") alarms.push("-PT15H");

    function event(uid, title, dateStr, description, rrule, exdates) {
      lines.push("BEGIN:VEVENT", `UID:${uid}@my-family-tree`, `DTSTAMP:${stamp}`,
        `DTSTART;VALUE=DATE:${dateStr}`, `SUMMARY:${icsText(title)}`, "TRANSP:TRANSPARENT");
      if (rrule) lines.push(`RRULE:${rrule}`);
      (exdates || []).forEach((x) => lines.push(`EXDATE;VALUE=DATE:${x}`));
      if (description) lines.push(`DESCRIPTION:${icsText(description)}`);
      alarms.forEach((t) => lines.push("BEGIN:VALARM", "ACTION:DISPLAY", `DESCRIPTION:${icsText(title)}`, `TRIGGER:${t}`, "END:VALARM"));
      lines.push("END:VEVENT");
    }

    items.forEach((it) => {
      const leapDay = it.month === 2 && it.day === 29;
      const rrule = leapDay ? "FREQ=YEARLY;BYMONTH=2;BYMONTHDAY=-1" : "FREQ=YEARLY";
      const start = icsDate(thisYear, it.month, dayInYear(thisYear, it.month, it.day));
      const exdates = [];
      const specials = [];
      if (it.startYear) {
        for (let y = thisYear; y < thisYear + 15; y++) {
          const n = y - it.startYear;
          if (isMilestone(it.kind, n)) {
            const ds = icsDate(y, it.month, dayInYear(y, it.month, it.day));
            exdates.push(ds);
            specials.push({ y, n, ds });
          }
        }
      }
      event(it.uid, it.title, start, it.description, rrule, exdates);
      specials.forEach((s) => event(`${it.uid}-${s.y}`, it.milestoneTitle(s.n), s.ds, `Milestone! ${it.description}`.trim(), null, null));
    });
    lines.push("END:VCALENDAR");
    return lines.map(icsFold).join("\r\n") + "\r\n";
  }

  function openCalendarPanel() {
    showImportPanel((body) => {
      const h = document.createElement("div");
      h.className = "modal-title";
      h.textContent = "📅 Add to my calendar";
      body.appendChild(h);

      const intro = document.createElement("div");
      intro.className = "edit-note";
      intro.textContent = "Downloads a calendar file with every birthday and anniversary as a yearly event. Your phone's calendar then reminds you, even when this app is closed. Big milestones (like a 60th birthday or 25th anniversary) appear as their own 🎉 events.";
      body.appendChild(intro);

      const me = PEOPLE[getMeId()];
      const form = document.createElement("div");
      form.className = "cal-form";

      function radioGroup(name, title, options) {
        const wrap = document.createElement("fieldset");
        wrap.className = "cal-group";
        const lg = document.createElement("legend");
        lg.textContent = title;
        wrap.appendChild(lg);
        options.forEach(([value, text, checked]) => {
          const lab = document.createElement("label");
          lab.className = "cal-option";
          const r = document.createElement("input");
          r.type = "radio"; r.name = name; r.value = value; r.checked = !!checked;
          const span = document.createElement("span");
          span.textContent = text;
          lab.appendChild(r); lab.appendChild(span);
          wrap.appendChild(lab);
        });
        return wrap;
      }

      const meName = me ? fullName(me) : "you";
      form.appendChild(radioGroup("cal-scope", "Whose dates?", [
        ["close", `Close family of ${meName} — parents, children, siblings, grandparents, grandchildren and their spouses`, true],
        ["extended", `Extended family of ${meName} — also aunts, uncles, cousins, nieces and nephews`],
        ["all", "Everyone in the tree"],
      ]));
      const meNote = document.createElement("div");
      meNote.className = "cal-hint";
      meNote.textContent = `Not ${meName}? Search your name at the top and tap "Set as me" first.`;
      form.appendChild(meNote);

      const kinds = document.createElement("fieldset");
      kinds.className = "cal-group";
      const kl = document.createElement("legend");
      kl.textContent = "Include";
      kinds.appendChild(kl);
      const kindBoxes = {};
      [["birthdays", "🎂 Birthdays"], ["anniversaries", "💍 Wedding anniversaries"]].forEach(([k, text]) => {
        const lab = document.createElement("label");
        lab.className = "cal-option";
        const c = document.createElement("input");
        c.type = "checkbox"; c.checked = true;
        kindBoxes[k] = c;
        const span = document.createElement("span");
        span.textContent = text;
        lab.appendChild(c); lab.appendChild(span);
        kinds.appendChild(lab);
      });
      form.appendChild(kinds);

      form.appendChild(radioGroup("cal-alarm", "Remind me", [
        ["day", "On the day, at 9 am", true],
        ["before", "The day before, at 9 am"],
        ["both", "Both"],
      ]));
      body.appendChild(form);

      const count = document.createElement("div");
      count.className = "cal-count";
      body.appendChild(count);

      function currentItems() {
        const scope = form.querySelector('input[name="cal-scope"]:checked').value;
        const ids = scope === "all" ? new Set(Object.keys(PEOPLE)) : relativesWithin(getMeId(), scope === "close" ? 2 : 4);
        return calendarItems(ids, kindBoxes.birthdays.checked, kindBoxes.anniversaries.checked);
      }
      function updateCount() {
        const items = currentItems();
        const b = items.filter((i) => i.kind === "birthday").length;
        const a = items.length - b;
        count.textContent = `${b} birthday${b === 1 ? "" : "s"} and ${a} anniversar${a === 1 ? "y" : "ies"} will be added.`;
        dl.disabled = !items.length;
      }

      const actions = document.createElement("div");
      actions.className = "edit-actions";
      const dl = document.createElement("button");
      dl.type = "button";
      dl.className = "edit-btn-primary";
      dl.textContent = "Download calendar file";
      dl.addEventListener("click", () => {
        const alarm = form.querySelector('input[name="cal-alarm"]:checked').value;
        const ics = buildIcs(currentItems(), alarm);
        const blob = new Blob([ics], { type: "text/calendar;charset=utf-8" });
        const a = document.createElement("a");
        a.href = URL.createObjectURL(blob);
        a.download = "family-birthdays-and-anniversaries.ics";
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(a.href), 10000);
        how.classList.remove("hidden");
      });
      actions.appendChild(dl);
      body.appendChild(actions);

      const how = document.createElement("div");
      how.className = "edit-note hidden";
      how.innerHTML =
        "<strong>Next, open the downloaded file:</strong><br>" +
        "• <strong>iPhone:</strong> tap the file, then <em>Add All</em>.<br>" +
        "• <strong>Android:</strong> open it with Google Calendar, or on a computer go to calendar.google.com → Settings → Import &amp; export.<br>" +
        "• <strong>Computer:</strong> double-click it (Outlook / Apple Calendar), or import it in Google Calendar as above.<br>" +
        "Google Calendar uses its own default reminder for imported events. New people aren't added automatically, so download again now and then.";
      body.appendChild(how);

      form.addEventListener("change", updateCount);
      updateCount();
    });
  }

  // ---------------- View switching ----------------

  document.querySelectorAll(".tab-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      setView(btn.dataset.view);
      document.getElementById("mobile-menu").classList.add("hidden");
    });
  });

  function activateViewUI(view) {
    document.querySelectorAll(".tab-btn").forEach((b) => b.classList.toggle("active", b.dataset.view === view));
    document.querySelectorAll(".view").forEach((v) => v.classList.add("hidden"));
    document.getElementById(`view-${view}`).classList.remove("hidden");
  }

  function setView(view) {
    state.view = view;
    if (view === "activity") activityEntries = null; // fetch fresh each time the page is opened
    activateViewUI(view);
    syncHash();
    render();
  }

  function render() {
    if (state.dataError) return;
    clearRelCaches();
    if (state.view === "explorer") renderExplorer();
    else if (state.view === "tree") renderTree();
    else if (state.view === "browse") renderBrowse();
    else if (state.view === "map") renderMap();
    else if (state.view === "timeline") renderTimeline();
    else if (state.view === "dashboard") renderDashboard();
    else if (state.view === "pending") renderPending();
    else if (state.view === "activity") renderActivity();
    else if (state.view === "todo") renderTodo();
  }

  function showDataError(message) {
    state.dataError = message;
    document.querySelectorAll(".view").forEach((v) => {
      v.querySelectorAll(".explorer-canvas, .tree-canvas, #browse-table-wrap, .explorer-toolbar, .tree-toolbar, .browse-toolbar").forEach((el) => el.remove());
      const note = document.createElement("div");
      note.className = "empty-note";
      note.textContent = message;
      v.appendChild(note);
    });
  }

  // ---------------- Toolbar buttons ----------------

  document.getElementById("btn-back").addEventListener("click", goBack);
  document.getElementById("btn-forward").addEventListener("click", goForward);
  document.getElementById("btn-home").addEventListener("click", () => navigateTo(ROOT_ID));
  document.getElementById("modal-close").addEventListener("click", closeModal);
  document.querySelector(".modal-backdrop").addEventListener("click", closeModal);
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") closeModal();
  });

  // ---------------- Editing ----------------

  function genId() {
    let id;
    do { id = "P" + Math.random().toString(36).slice(2, 8).toUpperCase(); } while (PEOPLE[id]);
    return id;
  }

  function blankPerson(id) {
    return {
      id, firstName: "", lastName: "", maidenName: null, nickname: null, title: null,
      gender: null, birthDate: null, deathDate: null, deceased: false, birthPlace: null,
      residence: null, motherId: null, fatherId: null, additionalParentSets: [], partners: [], childrenIds: [],
    };
  }

  function setParentRelation(childId, role, newParentId) {
    const child = PEOPLE[childId];
    if (!child) return;
    const field = role === "mother" ? "motherId" : "fatherId";
    const oldId = child[field];
    if (oldId && PEOPLE[oldId]) {
      PEOPLE[oldId].childrenIds = (PEOPLE[oldId].childrenIds || []).filter((cid) => cid !== childId);
      markDirty(oldId);
    }
    child[field] = newParentId || null;
    markDirty(childId);
    if (newParentId && PEOPLE[newParentId]) {
      if (!PEOPLE[newParentId].childrenIds) PEOPLE[newParentId].childrenIds = [];
      if (!PEOPLE[newParentId].childrenIds.includes(childId)) PEOPLE[newParentId].childrenIds.push(childId);
      markDirty(newParentId);
    }
  }

  function addChildRelation(parentId, childId) {
    const parent = PEOPLE[parentId];
    if (!parent) return;
    const role = parent.gender === "f" ? "mother" : "father";
    setParentRelation(childId, role, parentId);
  }

  function removeChildRelation(parentId, childId) {
    const child = PEOPLE[childId];
    const parent = PEOPLE[parentId];
    if (!parent) return;
    if (child) {
      if (child.motherId === parentId) child.motherId = null;
      if (child.fatherId === parentId) child.fatherId = null;
      markDirty(childId);
    }
    parent.childrenIds = (parent.childrenIds || []).filter((cid) => cid !== childId);
    markDirty(parentId);
  }

  function addSpouseRelation(idA, idB) {
    const a = PEOPLE[idA], b = PEOPLE[idB];
    if (!a || !b) return;
    if (!a.partners) a.partners = [];
    if (!b.partners) b.partners = [];
    if (!a.partners.some((sp) => sp.id === idB)) {
      a.partners.push({ id: idB, marriageDate: null, weddingPlace: null, extraType: null, isPrimary: a.partners.length === 0 });
    }
    if (!b.partners.some((sp) => sp.id === idA)) {
      b.partners.push({ id: idA, marriageDate: null, weddingPlace: null, extraType: null, isPrimary: b.partners.length === 0 });
    }
    markDirty(idA);
    markDirty(idB);
  }

  function removeSpouseRelation(idA, idB) {
    if (PEOPLE[idA]) PEOPLE[idA].partners = (PEOPLE[idA].partners || []).filter((sp) => sp.id !== idB);
    if (PEOPLE[idB]) PEOPLE[idB].partners = (PEOPLE[idB].partners || []).filter((sp) => sp.id !== idA);
    markDirty(idA);
    markDirty(idB);
  }

  function removePerson(id) {
    if (id === ROOT_ID) {
      alert(`${shortName(PEOPLE[id])} is this tree's starting person and can't be deleted.`);
      return false;
    }
    Object.entries(PEOPLE).forEach(([pid, person]) => {
      if (pid === id) return;
      const before = JSON.stringify(person);
      person.partners = (person.partners || []).filter((sp) => sp.id !== id);
      person.childrenIds = (person.childrenIds || []).filter((cid) => cid !== id);
      if (person.motherId === id) person.motherId = null;
      if (person.fatherId === id) person.fatherId = null;
      (person.additionalParentSets || []).forEach((set) => {
        if (set.motherId === id) set.motherId = null;
        if (set.fatherId === id) set.fatherId = null;
      });
      if (JSON.stringify(person) !== before) markDirty(pid);
    });
    delete PEOPLE[id];
    markDirty(id, "delete");
    return true;
  }

  // ---------------- Firestore sync ----------------

  let currentUserEmail = null;
  let isApprover = false;
  let dirtyIds = new Map(); // id -> "upsert" | "delete"

  function markDirty(id, action) {
    if (!id) return;
    dirtyIds.set(id, action || "upsert");
  }

  function sanitizeForFirestore(obj) {
    return JSON.parse(JSON.stringify(obj));
  }

  async function loadPeopleFromFirestore() {
    const snap = await getDocs(collection(db, "people"));
    const data = {};
    snap.forEach((d) => { data[d.id] = d.data(); });
    PEOPLE = data;
    SAVED_IDS = new Set(Object.keys(data));
  }

  // IDs that exist in the database (as opposed to people only added locally),
  // used to tell "added" from "edited" in the activity log.
  let SAVED_IDS = new Set();

  // Photos, thumbnails and contact details live in their own collections so
  // they can have their own read rules and aren't downloaded with every person.
  // Queued here by the edit form; value null means "delete".
  let THUMBS = {};
  let pendingExtras = { photos: {}, thumbs: {}, contacts: {} };
  const EXTRA_COLLECTIONS = ["photos", "thumbs", "contacts"];

  function takeExtras() {
    const e = pendingExtras;
    pendingExtras = { photos: {}, thumbs: {}, contacts: {} };
    return e;
  }

  function extrasEmpty(e) {
    return EXTRA_COLLECTIONS.every((c) => !Object.keys(e[c] || {}).length);
  }

  function writeExtras(e) {
    const writes = [];
    EXTRA_COLLECTIONS.forEach((col) => {
      Object.entries(e[col] || {}).forEach(([id, val]) => {
        writes.push(val === null ? deleteDoc(doc(db, col, id)) : setDoc(doc(db, col, id), val));
      });
    });
    return writes;
  }

  // Same as writeExtras, but as batch operations ({ ref, data }; data null = delete).
  function extrasOps(e) {
    const ops = [];
    EXTRA_COLLECTIONS.forEach((col) => {
      Object.entries(e[col] || {}).forEach(([id, val]) => ops.push({ ref: doc(db, col, id), data: val }));
    });
    return ops;
  }

  // ---------------- Activity log ----------------
  // Every change is written in the same atomic batch as its log entry, so a
  // change made through the app can't land without being recorded. The
  // database rules make entries add-only: nobody can edit or delete them, and
  // each entry must carry the signed-in person's own email and the server's
  // clock time.

  let activityRulesLive = true; // false if the database rules haven't been updated yet

  function changeStats(peopleActions, extras) {
    const stats = { added: 0, removed: 0, edited: 0, photos: 0 };
    peopleActions.forEach((action, id) => {
      if (action === "delete") stats.removed += 1;
      else if (SAVED_IDS.has(id)) stats.edited += 1;
      else stats.added += 1;
    });
    Object.values((extras && extras.thumbs) || {}).forEach((v) => { if (v) stats.photos += 1; });
    return stats;
  }

  function extrasSummaryNote(extras) {
    const notes = [];
    const thumbs = Object.values((extras && extras.thumbs) || {});
    if (thumbs.some((v) => v)) notes.push("new photo");
    else if (thumbs.length) notes.push("photo removed");
    if (Object.keys((extras && extras.contacts) || {}).length) notes.push("contact details updated");
    return notes.length ? ` (${notes.join(", ")})` : "";
  }

  function activityEntry(type, summary, personIds, stats, extra) {
    const u = auth.currentUser;
    return Object.assign({
      type,
      summary: String(summary || "").slice(0, 300),
      personIds: (personIds || []).slice(0, 50),
      by: currentUserEmail,
      byName: ((u && u.displayName) || "").slice(0, 100),
      at: serverTimestamp(),
      stats: stats || {},
    }, extra || {});
  }

  // Commits ops ([{ ref, data, merge? }], data null = delete) together with one
  // activity entry. Batches hold up to 500 writes, so very large imports are
  // split and the log entry rides in the final chunk.
  async function commitWithLog(ops, entry) {
    async function run(withLog) {
      const chunks = [];
      for (let i = 0; i < ops.length; i += 450) chunks.push(ops.slice(i, i + 450));
      if (!chunks.length) chunks.push([]);
      for (let c = 0; c < chunks.length; c++) {
        const batch = writeBatch(db);
        chunks[c].forEach((op) => {
          if (op.data === null) batch.delete(op.ref);
          else if (op.merge) batch.set(op.ref, op.data, { merge: true });
          else batch.set(op.ref, op.data);
        });
        if (withLog && c === chunks.length - 1) batch.set(doc(collection(db, "activity")), entry);
        await batch.commit();
      }
    }
    if (entry && activityRulesLive) {
      try { await run(true); return; } catch (e) {
        if (e.code !== "permission-denied") throw e;
        // Either the change itself isn't allowed (the retry below fails too and
        // reports it), or the activity rules haven't been published yet.
        activityRulesLive = false;
        console.warn("Activity log not enabled in the database rules yet; saving without a log entry.");
      }
    }
    await run(false);
  }

  // ---------------- Wishes & milestones ----------------

  const BIRTHDAY_MILESTONES = new Set([1, 18, 21, 25, 75]);
  const ANNIVERSARY_MILESTONES = new Set([1, 5, 10, 15, 20, 25, 30, 40, 50, 60, 70, 75]);

  function isMilestone(type, years) {
    if (!years || years < 1) return false;
    if (type === "birthday") return BIRTHDAY_MILESTONES.has(years) || (years >= 30 && years % 10 === 0);
    return ANNIVERSARY_MILESTONES.has(years);
  }

  function ordinal(n) {
    const s = ["th", "st", "nd", "rd"], v = n % 100;
    return n + (s[(v - 20) % 10] || s[v] || s[0]);
  }

  // WhatsApp needs the full international number. A plain 10-digit number is
  // assumed to be Indian (+91); numbers from other countries should be saved
  // with their + country code.
  function waNumber(phone) {
    if (!phone) return "";
    const trimmed = String(phone).trim();
    let digits = trimmed.replace(/[^\d]/g, "");
    if (trimmed.startsWith("00")) digits = digits.slice(2);
    else if (!trimmed.startsWith("+") && digits.length === 11 && digits.startsWith("0")) digits = "91" + digits.slice(1);
    else if (!trimmed.startsWith("+") && digits.length === 10) digits = "91" + digits;
    return digits;
  }

  function wishMessage(item) {
    const p = PEOPLE[item.personId];
    if (item.type === "birthday") {
      const first = p ? shortName(p) : "";
      return item.milestone
        ? `Happy ${ordinal(item.years)} birthday, ${first}! 🎉🎂`
        : `Happy birthday, ${first}! 🎂`;
    }
    return item.milestone
      ? `Happy ${ordinal(item.years)} anniversary, ${item.coupleNames}! 🎉💍`
      : `Happy anniversary, ${item.coupleNames}! 💍`;
  }

  // Opens WhatsApp with the wish already typed. Approvers can read saved phone
  // numbers, so for them it opens the person's own chat; everyone else picks
  // the chat in WhatsApp.
  function wishButton(item) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "wish-btn";
    btn.textContent = "💬 Wish";
    btn.title = "Send a wish on WhatsApp";
    btn.addEventListener("click", async (e) => {
      e.stopPropagation();
      const text = encodeURIComponent(wishMessage(item));
      const win = window.open("about:blank", "_blank");
      let number = "";
      if (isApprover) {
        try {
          const s = await getDoc(doc(db, "contacts", item.personId));
          if (s.exists()) number = waNumber(s.data().phone);
        } catch (err) { /* fall back to picking the chat */ }
      }
      const url = `https://wa.me/${number}?text=${text}`;
      if (win) win.location.href = url; else window.location.href = url;
    });
    return btn;
  }

  function loadImageFile(file) {
    return new Promise((resolve, reject) => {
      const url = URL.createObjectURL(file);
      const img = new Image();
      img.onload = () => { URL.revokeObjectURL(url); resolve(img); };
      img.onerror = () => { URL.revokeObjectURL(url); reject(new Error("That file couldn't be opened as a picture. Try a JPG or PNG.")); };
      img.src = url;
    });
  }

  function drawToJpeg(img, size, square, quality) {
    const w = img.naturalWidth, h = img.naturalHeight;
    let sx = 0, sy = 0, sw = w, sh = h, dw, dh;
    if (square) {
      const s = Math.min(w, h);
      sx = (w - s) / 2; sy = (h - s) / 2; sw = sh = s;
      dw = dh = Math.min(size, s);
    } else {
      const scale = Math.min(1, size / Math.max(w, h));
      dw = Math.round(w * scale); dh = Math.round(h * scale);
    }
    const canvas = document.createElement("canvas");
    canvas.width = dw; canvas.height = dh;
    const ctx = canvas.getContext("2d");
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, dw, dh);
    ctx.drawImage(img, sx, sy, sw, sh, 0, 0, dw, dh);
    return canvas.toDataURL("image/jpeg", quality);
  }

  // Profile-sized (480px) photo plus a 96px square thumbnail, both small enough
  // to store directly in Firestore on the free plan.
  async function makeProfileImages(file) {
    const img = await loadImageFile(file);
    return { full: drawToJpeg(img, 480, false, 0.82), thumb: drawToJpeg(img, 96, true, 0.75) };
  }

  async function submitPendingChange(summary, proposedPeople, extras, personIds, stats) {
    const changeRef = doc(collection(db, "pendingChanges"));
    const e = extras || { photos: {}, thumbs: {}, contacts: {} };
    const u = auth.currentUser;
    const data = {
      summary,
      proposedPeople: sanitizeForFirestore(proposedPeople),
      proposedPhotos: e.photos,
      proposedThumbs: e.thumbs,
      proposedContacts: e.contacts,
      submittedBy: currentUserEmail,
      submittedByName: (u && u.displayName) || "",
      submittedAt: serverTimestamp(),
      status: "pending",
      personIds: personIds || [],
      stats: stats || {},
    };
    await commitWithLog([{ ref: changeRef, data }],
      activityEntry("suggest", summary, personIds, {}, { changeId: changeRef.id }));
  }

  function updateAccountInfo() {
    const el = document.getElementById("tools-account-info");
    if (!el) return;
    el.innerHTML = `Signed in as<br><strong>${currentUserEmail || ""}</strong><br>${isApprover ? "Approver" : "Viewer (edits need approval)"}`;
    document.getElementById("btn-manage-access").classList.toggle("hidden", !isApprover);
    const prof = document.getElementById("btn-my-profile");
    if (prof) prof.textContent = MY_CLAIM && PEOPLE[MY_CLAIM] ? `🙋 Your profile: ${shortName(PEOPLE[MY_CLAIM])}` : "🙋 Claim your profile";
    document.getElementById("btn-import-places").classList.toggle("hidden", !isApprover);
    document.getElementById("tab-pending").classList.toggle("hidden", !isApprover);
    document.getElementById("tab-pending-mobile").classList.toggle("hidden", !isApprover);
  }

  function localRefresh() {
    GENERATIONS = computeGenerations();
    render();
  }

  // Returns "saved" (approver), "submitted" (sent for approval), "error", or "none".
  async function refreshAfterEdit(summary, opts) {
    const quiet = opts && opts.quiet;
    const changes = new Map(dirtyIds);
    dirtyIds = new Map();
    const extras = takeExtras();
    if (changes.size === 0 && extrasEmpty(extras)) { render(); return "none"; }
    let result = "error";
    changes.forEach((action, id) => {
      if (action === "delete") EXTRA_COLLECTIONS.forEach((col) => { extras[col][id] = null; });
    });

    const fullSummary = (summary || "Change") + extrasSummaryNote(extras);
    const stats = changeStats(changes, extras);
    const personIds = Array.from(new Set([...changes.keys(), ...EXTRA_COLLECTIONS.flatMap((c) => Object.keys(extras[c] || {}))]));

    if (isApprover) {
      const ops = [];
      changes.forEach((action, id) => {
        ops.push({ ref: doc(db, "people", id), data: action === "delete" ? null : sanitizeForFirestore(PEOPLE[id]) });
      });
      ops.push(...extrasOps(extras));
      try { await commitWithLog(ops, activityEntry("edit", fullSummary, personIds, stats)); result = "saved"; }
      catch (e) { alert("Could not save: " + e.message); }
      GENERATIONS = computeGenerations();
      render();
    } else {
      const proposedPeople = {};
      changes.forEach((action, id) => { proposedPeople[id] = action === "delete" ? null : PEOPLE[id]; });
      try {
        await submitPendingChange(fullSummary, proposedPeople, extras, personIds, stats);
        result = "submitted";
        if (!quiet) alert("Your change has been submitted for approval. It won't appear for others until an approver reviews it.");
      } catch (e) {
        alert("Could not submit your change: " + e.message);
      }
      await loadPeopleFromFirestore();
      GENERATIONS = computeGenerations();
      render();
    }
    return result;
  }

  function parseDateParts(d) {
    if (!d) return { y: "", m: "", day: "" };
    const s = String(d).padEnd(8, "0");
    const y = parseInt(s.slice(0, 4), 10);
    const m = parseInt(s.slice(4, 6), 10);
    const day = parseInt(s.slice(6, 8), 10);
    return { y: y ? String(y) : "", m: m ? String(m).padStart(2, "0") : "", day: day ? String(day).padStart(2, "0") : "" };
  }

  function combineDateParts(y, m, day) {
    y = (y || "").trim(); m = (m || "").trim(); day = (day || "").trim();
    // The year is optional: day + month alone is enough for birthday reminders
    // and is stored with year 0000.
    if (!y && !(m && day)) return null;
    const yy = y ? y.padStart(4, "0").slice(-4) : "0000";
    const mm = m ? m.padStart(2, "0") : "00";
    const dd = day ? day.padStart(2, "0") : "00";
    return yy + mm + dd;
  }

  function buildPersonSelect(selectedId, excludeId) {
    const select = document.createElement("select");
    const noneOpt = document.createElement("option");
    noneOpt.value = ""; noneOpt.textContent = "— none —";
    select.appendChild(noneOpt);
    Object.values(PEOPLE)
      .filter((pp) => pp.id !== excludeId)
      .sort((a, b) => (a.lastName || "").localeCompare(b.lastName || "") || (a.firstName || "").localeCompare(b.firstName || ""))
      .forEach((pp) => {
        const opt = document.createElement("option");
        opt.value = pp.id; opt.textContent = fullName(pp);
        if (pp.id === selectedId) opt.selected = true;
        select.appendChild(opt);
      });
    return select;
  }

  function buildAddPersonSelect() {
    const select = document.createElement("select");
    const placeholder = document.createElement("option");
    placeholder.value = ""; placeholder.textContent = "+ Add…"; placeholder.selected = true;
    select.appendChild(placeholder);
    const newOpt = document.createElement("option");
    newOpt.value = "__new__"; newOpt.textContent = "+ Create a new person";
    select.appendChild(newOpt);
    Object.values(PEOPLE)
      .sort((a, b) => (a.lastName || "").localeCompare(b.lastName || "") || (a.firstName || "").localeCompare(b.firstName || ""))
      .forEach((pp) => {
        const opt = document.createElement("option");
        opt.value = pp.id; opt.textContent = fullName(pp);
        select.appendChild(opt);
      });
    return select;
  }

  function openEditForm(id, isNew) {
    const p = PEOPLE[id];
    if (!p) return;
    currentModalId = id;
    document.getElementById("modal-edit").style.display = "none";
    const draft = Object.assign({}, p);

    const body = document.getElementById("modal-body");
    body.innerHTML = "";

    const heading = document.createElement("div");
    heading.className = "modal-title";
    heading.textContent = isNew ? "New person" : ("Edit " + fullName(p));
    body.appendChild(heading);

    const note = document.createElement("div");
    note.className = "edit-note";
    note.textContent = isApprover
      ? "You're an approver, so changes save immediately for everyone."
      : "Your changes will be sent to an approver for review before anyone else sees them.";
    body.appendChild(note);

    // Photo: undefined = unchanged, null = remove, {full, thumb} = new picture.
    let photoChange;
    const photoRow = document.createElement("div");
    photoRow.className = "edit-photo-row";
    const photoPreview = document.createElement("div");
    photoPreview.className = "edit-photo-preview";
    const photoControls = document.createElement("div");
    photoControls.className = "edit-photo-controls";
    const photoInput = document.createElement("input");
    photoInput.type = "file";
    photoInput.accept = "image/*";
    photoInput.className = "hidden";
    const choosePhotoBtn = document.createElement("button");
    choosePhotoBtn.type = "button";
    choosePhotoBtn.className = "edit-btn-secondary";
    const removePhotoBtn = document.createElement("button");
    removePhotoBtn.type = "button";
    removePhotoBtn.className = "rm-btn";
    removePhotoBtn.textContent = "Remove photo";
    const photoStatus = document.createElement("div");
    photoStatus.className = "edit-photo-status";

    function showPhoto(src) {
      photoPreview.innerHTML = "";
      if (src) {
        const im = document.createElement("img");
        im.src = src;
        im.alt = "";
        photoPreview.appendChild(im);
      } else {
        photoPreview.textContent = (shortName(p) || "?").charAt(0).toUpperCase();
      }
      choosePhotoBtn.textContent = src ? "Change photo" : "Add photo";
      removePhotoBtn.classList.toggle("hidden", !src);
    }
    showPhoto(THUMBS[id] || null);
    if (THUMBS[id]) {
      getDoc(doc(db, "photos", id)).then((s) => {
        if (photoChange === undefined && s.exists()) showPhoto(s.data().data);
      }).catch(() => {});
    }

    choosePhotoBtn.addEventListener("click", () => photoInput.click());
    photoInput.addEventListener("change", async () => {
      const file = photoInput.files[0];
      photoInput.value = "";
      if (!file) return;
      photoStatus.textContent = "Preparing photo…";
      try {
        photoChange = await makeProfileImages(file);
        showPhoto(photoChange.full);
        photoStatus.textContent = "";
      } catch (e) {
        photoStatus.textContent = e.message;
      }
    });
    removePhotoBtn.addEventListener("click", () => {
      photoChange = null;
      showPhoto(null);
    });

    photoControls.appendChild(choosePhotoBtn);
    photoControls.appendChild(removePhotoBtn);
    photoControls.appendChild(photoStatus);
    photoRow.appendChild(photoPreview);
    photoRow.appendChild(photoControls);
    photoRow.appendChild(photoInput);
    body.appendChild(photoRow);

    const bioWrap = document.createElement("div");
    bioWrap.className = "edit-form-row";
    const bioLabel = document.createElement("label");
    bioLabel.textContent = "About";
    const bioInput = document.createElement("textarea");
    bioInput.className = "edit-textarea";
    bioInput.rows = 4;
    bioInput.placeholder = "A few lines about this person — work, interests, memories…";
    bioInput.value = draft.bio || "";
    bioInput.addEventListener("input", () => { draft.bio = bioInput.value; });
    bioWrap.appendChild(bioLabel);
    bioWrap.appendChild(bioInput);
    body.appendChild(bioWrap);

    function textField(labelText, value, onInput, placeholder) {
      const wrap = document.createElement("div");
      wrap.className = "edit-form-row";
      const label = document.createElement("label");
      label.textContent = labelText;
      const input = document.createElement("input");
      input.type = "text";
      input.value = value || "";
      if (placeholder) input.placeholder = placeholder;
      wrap.appendChild(label); wrap.appendChild(input);
      return { wrap, input };
    }

    function bindText(labelText, key, placeholder) {
      const { wrap, input } = textField(labelText, draft[key], null, placeholder);
      input.addEventListener("input", () => { draft[key] = input.value; });
      return wrap;
    }

    const twoCol = document.createElement("div");
    twoCol.className = "edit-form-two-col";
    twoCol.appendChild(bindText("Title", "title", "Dr, Mr, …"));
    twoCol.appendChild(bindText("Nickname", "nickname"));
    body.appendChild(twoCol);

    body.appendChild(bindText("First / given name(s)", "firstName"));
    body.appendChild(bindText("Last / family name", "lastName"));
    body.appendChild(bindText("Maiden / birth-family name", "maidenName"));

    const genderWrap = document.createElement("div");
    genderWrap.className = "edit-form-row";
    const genderLabel = document.createElement("label");
    genderLabel.textContent = "Gender";
    const genderSelect = document.createElement("select");
    [["", "Unknown"], ["f", "Female"], ["m", "Male"]].forEach(([val, label]) => {
      const opt = document.createElement("option");
      opt.value = val; opt.textContent = label;
      if ((draft.gender || "") === val) opt.selected = true;
      genderSelect.appendChild(opt);
    });
    genderSelect.addEventListener("change", () => { draft.gender = genderSelect.value || null; });
    genderWrap.appendChild(genderLabel); genderWrap.appendChild(genderSelect);
    body.appendChild(genderWrap);

    function dateFieldGroup(labelText, value, onChange, hint) {
      const wrap = document.createElement("div");
      wrap.className = "edit-form-row";
      const label = document.createElement("label");
      label.textContent = labelText;
      const group = document.createElement("div");
      group.className = "edit-date-group";
      const parts = parseDateParts(value);
      const yInput = document.createElement("input");
      yInput.className = "yr"; yInput.placeholder = "Year"; yInput.value = parts.y; yInput.maxLength = 4; yInput.inputMode = "numeric";
      const mInput = document.createElement("input");
      mInput.className = "mo"; mInput.placeholder = "Month"; mInput.value = parts.m; mInput.maxLength = 2; mInput.inputMode = "numeric";
      const dInput = document.createElement("input");
      dInput.className = "dy"; dInput.placeholder = "Day"; dInput.value = parts.day; dInput.maxLength = 2; dInput.inputMode = "numeric";
      function emit() { onChange(combineDateParts(yInput.value, mInput.value, dInput.value)); }
      yInput.addEventListener("input", emit); mInput.addEventListener("input", emit); dInput.addEventListener("input", emit);
      group.appendChild(yInput); group.appendChild(mInput); group.appendChild(dInput);
      wrap.appendChild(label); wrap.appendChild(group);
      if (hint) {
        const h = document.createElement("div");
        h.className = "edit-hint";
        h.textContent = hint;
        wrap.appendChild(h);
      }
      return wrap;
    }

    body.appendChild(dateFieldGroup("Born (year / month / day)", draft.birthDate, (v) => { draft.birthDate = v; },
      "Year is optional: day and month are enough for birthday reminders."));
    body.appendChild(bindText("Birthplace", "birthPlace"));
    body.appendChild(bindText("Currently residing in", "residence"));

    // Contact details are stored separately (see firestore.rules) and loaded on demand.
    const contactOriginal = { phone: "", email: "" };
    const contactDraft = { phone: "", email: "" };
    const contactRow = document.createElement("div");
    contactRow.className = "edit-form-two-col";
    const phoneField = textField("Phone", "", null, "+91 98765 43210");
    phoneField.input.type = "tel";
    phoneField.input.addEventListener("input", () => { contactDraft.phone = phoneField.input.value; });
    const emailField = textField("Email", "", null, "name@example.com");
    emailField.input.type = "email";
    emailField.input.addEventListener("input", () => { contactDraft.email = emailField.input.value; });
    contactRow.appendChild(phoneField.wrap);
    contactRow.appendChild(emailField.wrap);
    contactRow.style.display = draft.deceased ? "none" : "";
    body.appendChild(contactRow);
    if (!isNew) {
      getDoc(doc(db, "contacts", id)).then((s) => {
        if (!s.exists()) return;
        const c = s.data();
        contactOriginal.phone = c.phone || "";
        contactOriginal.email = c.email || "";
        if (!phoneField.input.value) { phoneField.input.value = contactOriginal.phone; contactDraft.phone = contactOriginal.phone; }
        if (!emailField.input.value) { emailField.input.value = contactOriginal.email; contactDraft.email = contactOriginal.email; }
      }).catch(() => {});
    }

    const deceasedWrap = document.createElement("div");
    deceasedWrap.className = "edit-checkbox-row";
    const deceasedCb = document.createElement("input");
    deceasedCb.type = "checkbox"; deceasedCb.checked = !!draft.deceased; deceasedCb.id = "edit-deceased-cb";
    const deceasedLbl = document.createElement("label");
    deceasedLbl.htmlFor = "edit-deceased-cb"; deceasedLbl.textContent = "Deceased";
    deceasedWrap.appendChild(deceasedCb); deceasedWrap.appendChild(deceasedLbl);
    body.appendChild(deceasedWrap);

    const deathDateRow = dateFieldGroup("Died (year / month / day)", draft.deathDate, (v) => { draft.deathDate = v; });
    deathDateRow.style.display = draft.deceased ? "" : "none";
    deceasedCb.addEventListener("change", () => {
      draft.deceased = deceasedCb.checked;
      deathDateRow.style.display = draft.deceased ? "" : "none";
      contactRow.style.display = draft.deceased ? "none" : "";
    });
    body.appendChild(deathDateRow);

    const parentsSection = document.createElement("div");
    parentsSection.className = "modal-section";
    const parentsHeading = document.createElement("h4");
    parentsHeading.textContent = "Parents";
    parentsSection.appendChild(parentsHeading);

    const motherRow = document.createElement("div");
    motherRow.className = "edit-form-row";
    const motherLabel = document.createElement("label");
    motherLabel.textContent = "Mother";
    const motherSelect = buildPersonSelect(draft.motherId, id);
    motherSelect.addEventListener("change", () => {
      setParentRelation(id, "mother", motherSelect.value || null);
      refreshAfterEdit(`Change ${fullName(p)}'s mother`);
      closeModal();
    });
    motherRow.appendChild(motherLabel); motherRow.appendChild(motherSelect);
    parentsSection.appendChild(motherRow);

    const fatherRow = document.createElement("div");
    fatherRow.className = "edit-form-row";
    const fatherLabel = document.createElement("label");
    fatherLabel.textContent = "Father";
    const fatherSelect = buildPersonSelect(draft.fatherId, id);
    fatherSelect.addEventListener("change", () => {
      setParentRelation(id, "father", fatherSelect.value || null);
      refreshAfterEdit(`Change ${fullName(p)}'s father`);
      closeModal();
    });
    fatherRow.appendChild(fatherLabel); fatherRow.appendChild(fatherSelect);
    parentsSection.appendChild(fatherRow);
    body.appendChild(parentsSection);

    const spouseSection = document.createElement("div");
    spouseSection.className = "modal-section";
    const spouseHeading = document.createElement("h4");
    spouseHeading.textContent = "Spouse(s)";
    spouseSection.appendChild(spouseHeading);
    (p.partners || []).forEach((sp) => {
      const other = PEOPLE[sp.id];
      const row = document.createElement("div");
      row.className = "edit-relation-row";
      const label = document.createElement("span");
      label.textContent = other ? fullName(other) : "Unknown";
      const rm = document.createElement("button");
      rm.className = "rm-btn"; rm.type = "button"; rm.textContent = "Unlink";
      rm.addEventListener("click", () => {
        removeSpouseRelation(id, sp.id);
        refreshAfterEdit(`Unlink ${fullName(p)} and ${fullName(other)} as spouses`);
        closeModal();
      });
      row.appendChild(label); row.appendChild(rm);
      spouseSection.appendChild(row);
    });
    const addSpouseSelect = buildAddPersonSelect();
    addSpouseSelect.addEventListener("change", () => {
      const val = addSpouseSelect.value;
      if (!val) return;
      if (val === "__new__") {
        const newId = genId();
        PEOPLE[newId] = blankPerson(newId);
        addSpouseRelation(id, newId);
        localRefresh();
        openEditForm(newId, true);
      } else {
        addSpouseRelation(id, val);
        refreshAfterEdit(`Add ${fullName(PEOPLE[val])} as ${fullName(p)}'s spouse`);
        closeModal();
      }
    });
    spouseSection.appendChild(addSpouseSelect);
    body.appendChild(spouseSection);

    const childSection = document.createElement("div");
    childSection.className = "modal-section";
    const childHeading = document.createElement("h4");
    childHeading.textContent = "Children";
    childSection.appendChild(childHeading);
    (p.childrenIds || []).forEach((cid) => {
      const other = PEOPLE[cid];
      const row = document.createElement("div");
      row.className = "edit-relation-row";
      const label = document.createElement("span");
      label.textContent = other ? fullName(other) : "Unknown";
      const rm = document.createElement("button");
      rm.className = "rm-btn"; rm.type = "button"; rm.textContent = "Unlink";
      rm.addEventListener("click", () => {
        removeChildRelation(id, cid);
        refreshAfterEdit(`Unlink ${fullName(other)} as ${fullName(p)}'s child`);
        closeModal();
      });
      row.appendChild(label); row.appendChild(rm);
      childSection.appendChild(row);
    });
    const addChildSelect = buildAddPersonSelect();
    addChildSelect.addEventListener("change", () => {
      const val = addChildSelect.value;
      if (!val) return;
      if (val === "__new__") {
        const newId = genId();
        PEOPLE[newId] = blankPerson(newId);
        addChildRelation(id, newId);
        localRefresh();
        openEditForm(newId, true);
      } else {
        addChildRelation(id, val);
        refreshAfterEdit(`Add ${fullName(PEOPLE[val])} as ${fullName(p)}'s child`);
        closeModal();
      }
    });
    childSection.appendChild(addChildSelect);
    body.appendChild(childSection);

    const actions = document.createElement("div");
    actions.className = "edit-actions";
    const saveBtn = document.createElement("button");
    saveBtn.className = "edit-btn-primary"; saveBtn.type = "button"; saveBtn.textContent = "Save";
    saveBtn.addEventListener("click", async () => {
      saveBtn.disabled = true;
      saveBtn.textContent = "Saving…";
      for (const [textKey, coordsKey] of [["birthPlace", "birthCoords"], ["residence", "residenceCoords"]]) {
        const text = (draft[textKey] || "").trim();
        if (!text) { draft[coordsKey] = null; continue; }
        if (text !== (p[textKey] || "").trim() || !draft[coordsKey]) {
          const g = await geocodeOnline(text);
          draft[coordsKey] = g ? { lat: g.lat, lon: g.lon } : null;
        }
      }
      if (photoChange !== undefined) {
        pendingExtras.photos[id] = photoChange ? { data: photoChange.full } : null;
        pendingExtras.thumbs[id] = photoChange ? { data: photoChange.thumb } : null;
      }
      const phone = (contactDraft.phone || "").trim();
      const email = (contactDraft.email || "").trim();
      if (phone !== contactOriginal.phone.trim() || email !== contactOriginal.email.trim()) {
        pendingExtras.contacts[id] = (phone || email) ? { phone, email } : null;
      }
      Object.assign(p, draft);
      markDirty(id);
      refreshAfterEdit(isNew ? `Add ${fullName(p)}` : `Edit ${fullName(p)}`);
      closeModal();
    });
    const cancelBtn = document.createElement("button");
    cancelBtn.className = "edit-btn-secondary"; cancelBtn.type = "button"; cancelBtn.textContent = "Cancel";
    cancelBtn.addEventListener("click", () => {
      if (isNew && !p.firstName) {
        const wasFocused = state.focusId === id;
        removePerson(id);
        dirtyIds = new Map(); // this draft was never synced; discard, don't submit a phantom change
        state.history = state.history.filter((hid) => hid !== id);
        state.historyIndex = Math.min(state.historyIndex, state.history.length - 1);
        if (wasFocused) {
          state.focusId = state.history[state.historyIndex] || ROOT_ID;
          syncHash();
        }
        localRefresh();
      }
      closeModal();
    });
    actions.appendChild(saveBtn);
    actions.appendChild(cancelBtn);

    if (id !== ROOT_ID) {
      const delBtn = document.createElement("button");
      delBtn.className = "edit-btn-danger"; delBtn.type = "button"; delBtn.textContent = "Delete person";
      delBtn.addEventListener("click", () => {
        if (!confirm(`Delete ${fullName(p)}? Their children keep their own record but lose this parent link.`)) return;
        const wasFocused = state.focusId === id;
        removePerson(id);
        state.history = state.history.filter((hid) => hid !== id);
        state.historyIndex = Math.min(state.historyIndex, state.history.length - 1);
        if (wasFocused) {
          state.focusId = state.history[state.historyIndex] || ROOT_ID;
          syncHash();
        }
        refreshAfterEdit(`Delete ${fullName(p)}`);
        closeModal();
      });
      actions.appendChild(delBtn);
    }
    body.appendChild(actions);

    document.getElementById("detail-modal").classList.remove("hidden");
  }

  function openExportPanel() {
    const dataStr = JSON.stringify({ rootId: ROOT_ID, people: PEOPLE }, null, 2);
    currentModalId = null;
    document.getElementById("modal-edit").style.display = "none";
    const body = document.getElementById("modal-body");
    body.innerHTML = "";

    const heading = document.createElement("div");
    heading.className = "modal-title";
    heading.textContent = "Your data, as text";
    body.appendChild(heading);

    const note = document.createElement("div");
    note.className = "edit-note";
    note.textContent = "Copy this and send it back (e.g. paste it in chat) to have your edits published for everyone.";
    body.appendChild(note);

    const textarea = document.createElement("textarea");
    textarea.readOnly = true;
    textarea.value = dataStr;
    textarea.className = "export-textarea";
    body.appendChild(textarea);

    const copyBtn = document.createElement("button");
    copyBtn.className = "edit-btn-primary";
    copyBtn.style.marginTop = "10px";
    copyBtn.type = "button";
    copyBtn.textContent = "Copy to clipboard";
    copyBtn.addEventListener("click", async () => {
      let ok = false;
      try { await navigator.clipboard.writeText(dataStr); ok = true; } catch (e) {}
      if (!ok) {
        try { textarea.select(); ok = document.execCommand("copy"); } catch (e2) {}
      }
      copyBtn.textContent = ok ? "✓ Copied" : "Select the text above and copy manually";
      setTimeout(() => { copyBtn.textContent = "Copy to clipboard"; }, 2500);
    });
    body.appendChild(copyBtn);

    document.getElementById("detail-modal").classList.remove("hidden");
  }

  document.getElementById("modal-edit").addEventListener("click", () => {
    if (currentModalId) openEditForm(currentModalId, false);
  });

  document.getElementById("btn-tools").addEventListener("click", (e) => {
    e.stopPropagation();
    document.getElementById("tools-menu").classList.toggle("hidden");
  });
  document.getElementById("btn-mobile-menu").addEventListener("click", (e) => {
    e.stopPropagation();
    document.getElementById("mobile-menu").classList.toggle("hidden");
  });
  document.addEventListener("click", (e) => {
    if (!e.target.closest(".tools-wrap")) document.getElementById("tools-menu").classList.add("hidden");
    if (!e.target.closest(".mobile-nav-wrap")) document.getElementById("mobile-menu").classList.add("hidden");
  });

  document.getElementById("btn-add-person").addEventListener("click", () => {
    document.getElementById("tools-menu").classList.add("hidden");
    const newId = genId();
    PEOPLE[newId] = blankPerson(newId);
    markDirty(newId);
    localRefresh();
    openEditForm(newId, true);
  });

  document.getElementById("btn-quick-add").addEventListener("click", () => {
    const contextId = PEOPLE[state.focusId] ? state.focusId : getMeId();
    const contextPerson = PEOPLE[contextId];
    const newId = genId();
    PEOPLE[newId] = blankPerson(newId);
    markDirty(newId);
    if (contextPerson) addChildRelation(contextId, newId);
    localRefresh();
    navigateTo(newId);
    openEditForm(newId, true);
  });

  document.getElementById("btn-export-data").addEventListener("click", () => {
    document.getElementById("tools-menu").classList.add("hidden");
    openExportPanel();
  });

  // ---------------- Import places from spreadsheet (approvers) ----------------

  function loadSheetJS() {
    if (window.XLSX) return Promise.resolve(window.XLSX);
    return new Promise((resolve, reject) => {
      const s = document.createElement("script");
      s.src = "https://cdnjs.cloudflare.com/ajax/libs/xlsx/0.18.5/xlsx.full.min.js";
      s.onload = () => resolve(window.XLSX);
      s.onerror = () => reject(new Error("Could not load the spreadsheet reader. Check your connection and try again."));
      document.head.appendChild(s);
    });
  }

  function showImportPanel(build) {
    currentModalId = null;
    document.getElementById("modal-edit").style.display = "none";
    const body = document.getElementById("modal-body");
    body.innerHTML = "";
    build(body);
    document.getElementById("detail-modal").classList.remove("hidden");
  }

  function showImportMessage(title, text) {
    showImportPanel((body) => {
      const h = document.createElement("div");
      h.className = "modal-title";
      h.textContent = title;
      body.appendChild(h);
      const note = document.createElement("div");
      note.className = "edit-note";
      note.textContent = text;
      body.appendChild(note);
    });
  }

  async function importPlacesFromFile(file) {
    if (!isApprover) { alert("Only approvers can import places."); return; }
    showImportMessage("Importing places", "Reading the spreadsheet…");

    let rows;
    try {
      const XLSX = await loadSheetJS();
      const wb = XLSX.read(await file.arrayBuffer(), { type: "array" });
      const ws = wb.Sheets["Fill in places"] || wb.Sheets[wb.SheetNames[0]];
      rows = XLSX.utils.sheet_to_json(ws, { defval: "" });
    } catch (e) {
      showImportMessage("Import failed", "Could not read that file: " + e.message);
      return;
    }

    const changes = [];
    let unmatched = 0;
    rows.forEach((r) => {
      const id = String(r["ID"] || "").trim();
      if (!id) return;
      const person = PEOPLE[id];
      if (!person) { unmatched += 1; return; }
      const birth = String(r["Birthplace"] || "").trim();
      const res = String(r["Currently residing in"] || "").trim();
      const birthChanged = birth && birth !== (person.birthPlace || "").trim();
      const resChanged = res && res !== (person.residence || "").trim();
      if (birthChanged || resChanged) {
        changes.push({ id, person, birth: birthChanged ? birth : null, res: resChanged ? res : null });
      }
    });

    if (!changes.length) {
      showImportMessage("Nothing to import", unmatched
        ? `No new places found, and ${unmatched} row(s) had an ID that isn't in the tree. Make sure you didn't change the ID column.`
        : "No new or changed places found in that file. (Blank cells are ignored, so existing data is never wiped.)");
      return;
    }

    const places = Array.from(new Set(changes.flatMap((c) => [c.birth, c.res]).filter(Boolean)));
    const resolved = {};
    for (let i = 0; i < places.length; i++) {
      showImportMessage("Importing places", `Looking up places on the map… ${i + 1} of ${places.length}`);
      resolved[places[i]] = await geocodeOnline(places[i]);
    }
    const notFound = places.filter((pl) => !resolved[pl]);

    showImportPanel((body) => {
      const h = document.createElement("div");
      h.className = "modal-title";
      h.textContent = "Review before saving";
      body.appendChild(h);

      const note = document.createElement("div");
      note.className = "edit-note";
      note.textContent = `${changes.length} people will be updated. ${places.length} places looked up; ${notFound.length} could not be found on the map` +
        (notFound.length ? " (they'll still be saved as text, just without a pin — check the spelling)." : ".") +
        (unmatched ? ` ${unmatched} row(s) skipped (unknown ID).` : "");
      body.appendChild(note);

      const list = document.createElement("div");
      list.style.maxHeight = "320px";
      list.style.overflowY = "auto";
      changes.forEach((c) => {
        [["Born", c.birth], ["Lives", c.res]].forEach(([label, text]) => {
          if (!text) return;
          const g = resolved[text];
          const row = document.createElement("div");
          row.className = "edit-relation-row";
          const left = document.createElement("span");
          left.textContent = `${fullName(c.person)} — ${label}: ${text}`;
          const right = document.createElement("span");
          right.style.fontSize = "11px";
          right.style.color = g ? "var(--text-dim)" : "var(--female)";
          right.textContent = g ? "✓ " + g.label.split(",").slice(0, 3).join(",") : "✗ not found";
          row.appendChild(left);
          row.appendChild(right);
          list.appendChild(row);
        });
      });
      body.appendChild(list);

      const actions = document.createElement("div");
      actions.className = "edit-actions";
      const applyBtn = document.createElement("button");
      applyBtn.className = "edit-btn-primary";
      applyBtn.type = "button";
      applyBtn.textContent = `Save ${changes.length} updates`;
      applyBtn.addEventListener("click", async () => {
        applyBtn.disabled = true;
        applyBtn.textContent = "Saving…";
        changes.forEach((c) => {
          if (c.birth) {
            const g = resolved[c.birth];
            c.person.birthPlace = c.birth;
            c.person.birthCoords = g ? { lat: g.lat, lon: g.lon } : null;
          }
          if (c.res) {
            const g = resolved[c.res];
            c.person.residence = c.res;
            c.person.residenceCoords = g ? { lat: g.lat, lon: g.lon } : null;
          }
          markDirty(c.id);
        });
        closeModal();
        await refreshAfterEdit(`Import places for ${changes.length} people`);
      });
      const cancelBtn = document.createElement("button");
      cancelBtn.className = "edit-btn-secondary";
      cancelBtn.type = "button";
      cancelBtn.textContent = "Cancel";
      cancelBtn.addEventListener("click", closeModal);
      actions.appendChild(applyBtn);
      actions.appendChild(cancelBtn);
      body.appendChild(actions);
    });
  }

  document.getElementById("btn-import-places").addEventListener("click", () => {
    document.getElementById("tools-menu").classList.add("hidden");
    document.getElementById("places-file").click();
  });
  document.getElementById("places-file").addEventListener("change", (e) => {
    const file = e.target.files[0];
    e.target.value = "";
    if (file) importPlacesFromFile(file);
  });

  // ---------------- Pending changes (approvers) ----------------

  function setPendingBadge(count) {
    [document.getElementById("pending-count-badge"), document.getElementById("pending-count-badge-mobile")].forEach((badge) => {
      if (count) { badge.textContent = count; badge.classList.remove("hidden"); }
      else badge.classList.add("hidden");
    });
  }

  function renderPending() {
    const list = document.getElementById("pending-list");
    list.innerHTML = "";
    getDocs(collection(db, "pendingChanges")).then((snap) => {
      const pending = [];
      snap.forEach((d) => { if (d.data().status === "pending") pending.push({ id: d.id, ...d.data() }); });

      setPendingBadge(pending.length);

      if (!pending.length) {
        list.innerHTML = '<div class="empty-note">No pending changes to review.</div>';
        return;
      }

      pending.sort((a, b) => (b.submittedAt?.seconds || 0) - (a.submittedAt?.seconds || 0));
      pending.forEach((change) => {
        const card = document.createElement("div");
        card.className = "pending-card";
        const summary = document.createElement("div");
        summary.className = "pending-card-summary";
        summary.textContent = change.summary || "Requested change";
        const meta = document.createElement("div");
        meta.className = "pending-card-meta";
        meta.textContent = `Submitted by ${change.submittedByName ? change.submittedByName + " (" + change.submittedBy + ")" : change.submittedBy || "someone"}`;
        card.appendChild(summary);
        card.appendChild(meta);

        const affected = Object.keys(change.proposedPeople || {});
        const chipWrap = document.createElement("div");
        chipWrap.className = "modal-chip-list";
        chipWrap.style.marginBottom = "10px";
        affected.forEach((pid) => {
          const proposed = change.proposedPeople[pid];
          const chip = document.createElement("span");
          chip.className = "modal-chip";
          chip.textContent = proposed ? fullName(proposed) : `(remove ${fullName(PEOPLE[pid]) || pid})`;
          chipWrap.appendChild(chip);
        });
        card.appendChild(chipWrap);

        const changeExtras = {
          photos: change.proposedPhotos || {},
          thumbs: change.proposedThumbs || {},
          contacts: change.proposedContacts || {},
        };
        const extraNotes = [];
        Object.entries(changeExtras.thumbs).forEach(([pid, val]) => {
          if (val && val.data) {
            const im = document.createElement("img");
            im.className = "pending-photo";
            im.src = val.data;
            im.alt = "New photo";
            card.appendChild(im);
          } else if (PEOPLE[pid]) {
            extraNotes.push(`remove ${shortName(PEOPLE[pid])}'s photo`);
          }
        });
        Object.entries(changeExtras.contacts).forEach(([pid, val]) => {
          if (!PEOPLE[pid] && !change.proposedPeople?.[pid]) return;
          extraNotes.push(val ? `contact: ${[val.phone, val.email].filter(Boolean).join(", ")}` : "remove contact details");
        });
        if (extraNotes.length) {
          const en = document.createElement("div");
          en.className = "pending-card-meta";
          en.textContent = extraNotes.join(" · ");
          card.appendChild(en);
        }

        const actions = document.createElement("div");
        actions.className = "pending-card-actions";
        const approveBtn = document.createElement("button");
        approveBtn.className = "edit-btn-primary"; approveBtn.type = "button"; approveBtn.textContent = "Approve";
        approveBtn.addEventListener("click", async () => {
          approveBtn.disabled = true;
          try {
            const ops = affected.map((pid) => {
              const proposed = change.proposedPeople[pid];
              return { ref: doc(db, "people", pid), data: proposed ? sanitizeForFirestore(proposed) : null };
            });
            ops.push(...extrasOps(changeExtras));
            ops.push({ ref: doc(db, "pendingChanges", change.id), data: { status: "approved", reviewedBy: currentUserEmail, reviewedAt: serverTimestamp() }, merge: true });
            const peopleActions = new Map(affected.map((pid) => [pid, change.proposedPeople[pid] ? "upsert" : "delete"]));
            const ids = Array.from(new Set([...affected, ...EXTRA_COLLECTIONS.flatMap((c) => Object.keys(changeExtras[c] || {}))]));
            await commitWithLog(ops, activityEntry("approve", change.summary || "Requested change", ids,
              changeStats(peopleActions, changeExtras), { changeId: change.id, forName: submitterName(change) }));
            await loadPeopleFromFirestore();
            GENERATIONS = computeGenerations();
            renderPending();
          } catch (e) {
            alert("Could not approve: " + e.message);
            approveBtn.disabled = false;
          }
        });
        const rejectBtn = document.createElement("button");
        rejectBtn.className = "edit-btn-secondary"; rejectBtn.type = "button"; rejectBtn.textContent = "Reject";
        rejectBtn.addEventListener("click", async () => {
          rejectBtn.disabled = true;
          try {
            await commitWithLog(
              [{ ref: doc(db, "pendingChanges", change.id), data: { status: "rejected", reviewedBy: currentUserEmail, reviewedAt: serverTimestamp() }, merge: true }],
              activityEntry("reject", change.summary || "Requested change", change.personIds || affected, {},
                { changeId: change.id, forName: submitterName(change) }));
            renderPending();
          } catch (e) {
            alert("Could not reject: " + e.message);
            rejectBtn.disabled = false;
          }
        });
        actions.appendChild(approveBtn);
        actions.appendChild(rejectBtn);
        card.appendChild(actions);
        list.appendChild(card);
      });
    });
  }

  function submitterName(change) {
    return (change.submittedByName || (change.submittedBy || "someone").split("@")[0]).slice(0, 100);
  }

  function refreshPendingBadge() {
    if (!isApprover) return;
    getDocs(collection(db, "pendingChanges")).then((snap) => {
      let count = 0;
      snap.forEach((d) => { if (d.data().status === "pending") count += 1; });
      setPendingBadge(count);
    });
  }

  // ---------------- Access management (approvers) ----------------

  function openAccessModal() {
    const body = document.getElementById("access-modal-body");
    body.innerHTML = "";
    const title = document.createElement("div");
    title.className = "modal-title";
    title.textContent = "Manage approvers";
    body.appendChild(title);
    const note = document.createElement("div");
    note.className = "edit-note";
    note.textContent = `Anyone who signs in with Google can view the tree — no approval needed for that. Approvers are the people below (plus ${ADMIN_EMAIL}, the permanent owner): they can edit directly and review everyone else's suggested changes.`;
    body.appendChild(note);

    const listEl = document.createElement("div");
    body.appendChild(listEl);

    function draw(rows) {
      listEl.innerHTML = "";
      if (!rows.length) {
        const empty = document.createElement("div");
        empty.className = "empty-note";
        empty.textContent = "No other approvers yet.";
        listEl.appendChild(empty);
        return;
      }
      rows.forEach((r) => {
        const row = document.createElement("div");
        row.className = "access-list-row";
        const label = document.createElement("span");
        label.textContent = r.id;
        const rm = document.createElement("button");
        rm.className = "rm-btn"; rm.type = "button"; rm.textContent = "Remove";
        rm.addEventListener("click", async () => {
          if (!confirm(`Remove approver access for ${r.id}? They can still view the tree, just not edit directly or approve changes.`)) return;
          try {
            await commitWithLog([{ ref: doc(db, "allowlist", r.id), data: null }],
              activityEntry("access", `Removed ${r.id} as an approver`, [], {}));
          } catch (e) { alert("Could not remove: " + e.message); }
          openAccessModal();
        });
        row.appendChild(label);
        row.appendChild(rm);
        listEl.appendChild(row);
      });
    }

    getDocs(collection(db, "allowlist")).then((snap) => {
      const rows = [];
      snap.forEach((d) => { if (d.data().isApprover) rows.push({ id: d.id, ...d.data() }); });
      draw(rows);
    });

    const addRow = document.createElement("div");
    addRow.className = "access-add-row";
    const emailInput = document.createElement("input");
    emailInput.type = "text";
    emailInput.placeholder = "someone@gmail.com";
    const addBtn = document.createElement("button");
    addBtn.className = "edit-btn-primary"; addBtn.type = "button"; addBtn.textContent = "Make approver";
    addBtn.addEventListener("click", async () => {
      const email = emailInput.value.trim().toLowerCase();
      if (!email || !email.includes("@")) return;
      try {
        await commitWithLog([{ ref: doc(db, "allowlist", email), data: { email, isApprover: true }, merge: true }],
          activityEntry("access", `Made ${email} an approver`, [], {}));
      } catch (e) { alert("Could not add: " + e.message); return; }
      emailInput.value = "";
      openAccessModal();
    });
    addRow.appendChild(emailInput);
    addRow.appendChild(addBtn);
    body.appendChild(addRow);

    document.getElementById("access-modal").classList.remove("hidden");
  }

  document.getElementById("btn-manage-access").addEventListener("click", () => {
    document.getElementById("tools-menu").classList.add("hidden");
    openAccessModal();
  });
  document.getElementById("access-modal-close").addEventListener("click", () => {
    document.getElementById("access-modal").classList.add("hidden");
  });
  document.querySelector("#access-modal .modal-backdrop").addEventListener("click", () => {
    document.getElementById("access-modal").classList.add("hidden");
  });

  // ---------------- Import starter data (admin, first run only) ----------------

  async function maybeOfferImport() {
    if (currentUserEmail !== ADMIN_EMAIL) return;
    const existing = await getDocs(collection(db, "people"));
    if (!existing.empty) return;
    if (!confirm("This family tree's database is empty. Import the starter data (family-data.json) now?")) return;
    try {
      const res = await fetch("family-data.json");
      if (!res.ok) throw new Error(`family-data.json not found here (status ${res.status}). Run this import from your local server, not the public site.`);
      const data = await res.json();
      const writes = Object.entries(data.people).map(([id, person]) => setDoc(doc(db, "people", id), person));
      await Promise.all(writes);
      await setDoc(doc(db, "meta", "config"), { rootId: data.rootId }, { merge: true });
      await loadPeopleFromFirestore();
      GENERATIONS = computeGenerations();
      render();
      alert("Starter data imported.");
    } catch (e) {
      alert("Import failed: " + e.message);
    }
  }

  // ---------------- Auth flow ----------------

  function showSignInScreen() {
    document.getElementById("auth-gate").classList.remove("hidden");
    document.getElementById("app-header").classList.add("hidden");
    document.getElementById("app-main").classList.add("hidden");
  }

  document.getElementById("btn-google-signin").addEventListener("click", async () => {
    const provider = new GoogleAuthProvider();
    try {
      await signInWithPopup(auth, provider);
    } catch (e) {
      if (e.code === "auth/popup-blocked" || e.code === "auth/cancelled-popup-request") {
        signInWithRedirect(auth, provider);
      } else if (e.code !== "auth/popup-closed-by-user") {
        alert("Sign-in failed: " + e.message);
      }
    }
  });

  document.getElementById("btn-signout").addEventListener("click", () => {
    document.getElementById("tools-menu").classList.add("hidden");
    signOut(auth);
  });

  async function startAppFor(user) {
    currentUserEmail = user.email;

    if (user.email === ADMIN_EMAIL) {
      isApprover = true;
    } else {
      const allowDoc = await getDoc(doc(db, "allowlist", user.email));
      isApprover = allowDoc.exists() && allowDoc.data().isApprover === true;
    }

    document.getElementById("auth-gate").classList.add("hidden");
    document.getElementById("app-header").classList.remove("hidden");
    document.getElementById("app-main").classList.remove("hidden");
    updateAccountInfo();

    await maybeOfferImport();
    await loadPeopleFromFirestore();
    const metaSnap = await getDoc(doc(db, "meta", "config"));
    if (metaSnap.exists() && metaSnap.data().rootId) ROOT_ID = metaSnap.data().rootId;
    GENERATIONS = computeGenerations();
    refreshPendingBadge();

    onSnapshot(collection(db, "thumbs"), (snap) => {
      const t = {};
      snap.forEach((d) => { if (d.data().data) t[d.id] = d.data().data; });
      THUMBS = t;
      render();
    }, () => {});

    onSnapshot(collection(db, "people"), (snap) => {
      const data = {};
      snap.forEach((d) => { data[d.id] = d.data(); });
      PEOPLE = data;
      SAVED_IDS = new Set(Object.keys(data));
      GENERATIONS = computeGenerations();
      render();
    });
    if (isApprover) {
      onSnapshot(collection(db, "pendingChanges"), () => refreshPendingBadge());
    }
    try {
      const ownersSnap = await getDocs(collection(db, "profileOwners"));
      const map = {};
      ownersSnap.forEach((d) => { map[d.id] = d.data(); });
      applyOwners(map);
    } catch (e) { /* claims not switched on in the rules yet */ }
    onSnapshot(collection(db, "profileOwners"), (snap) => {
      const map = {};
      snap.forEach((d) => { map[d.id] = d.data(); });
      applyOwners(map);
      updateGoToMeLabel();
      render();
    }, () => {});
    getDoc(doc(db, "meta", "kinship")).then((s) => {
      if (s.exists()) { KINSHIP_OVERRIDES = s.data().terms || {}; render(); }
    }).catch(() => {});

    const hashState = readHash();
    const startId = (hashState && PEOPLE[hashState.id]) ? hashState.id : ROOT_ID;
    const startView = (hashState && ["explorer", "tree", "browse", "map", "timeline", "dashboard", "activity", "todo", "pending"].includes(hashState.view)) ? hashState.view : "explorer";

    state.history = [startId];
    state.historyIndex = 0;
    state.focusId = startId;

    setView(startView);
    updateGoToMeLabel();
    showWhatsNew();
    let skipped = false;
    try { skipped = !!localStorage.getItem("familyTreeClaimSkipped:" + currentUserEmail); } catch (e) {}
    if (!MY_CLAIM && !skipped && Object.keys(PEOPLE).length) openClaimPanel();
  }

  onAuthStateChanged(auth, (user) => {
    if (user) startAppFor(user);
    else showSignInScreen();
  });

  if ("serviceWorker" in navigator) {
    window.addEventListener("load", () => {
      navigator.serviceWorker.register("sw.js").catch(() => {});
    });
  }
})();
