// ============================================================
//  UniScout — background.js  (Service Worker / MV3)
// ============================================================

"use strict";

/* ── Utilities ─────────────────────────────────────────────── */

const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

function openTab(url) {
  return new Promise((resolve, reject) => {
    chrome.tabs.create({ url, active: false }, tab => {
      if (chrome.runtime.lastError) {
        reject(new Error(chrome.runtime.lastError.message));
      } else {
        resolve(tab.id);
      }
    });
  });
}

function closeTab(tabId) {
  return new Promise(resolve => {
    chrome.tabs.remove(tabId, () => {
      // Ignore errors silently (tab may already be closed)
      void chrome.runtime.lastError;
      resolve();
    });
  });
}

/**
 * Wait for a tab to finish loading, with a configurable timeout.
 * Resolves early if the tab is already complete.
 */
function waitForTabLoad(tabId, maxWaitMs = 10000) {
  return new Promise(resolve => {
    let done = false;

    function finish() {
      if (done) return;
      done = true;
      chrome.tabs.onUpdated.removeListener(onUpdated);
      clearTimeout(timer);
      resolve();
    }

    const timer = setTimeout(finish, maxWaitMs);

    function onUpdated(id, changeInfo) {
      if (id === tabId && changeInfo.status === "complete") {
        finish();
      }
    }

    chrome.tabs.onUpdated.addListener(onUpdated);

    // Check immediately in case the tab is already loaded
    chrome.tabs.get(tabId, tab => {
      if (chrome.runtime.lastError) { finish(); return; }
      if (tab && tab.status === "complete") finish();
    });
  });
}

/**
 * Execute the extractAll function inside a tab.
 * Returns extracted data object or null on failure.
 */
async function scrapeTab(tabId) {
  // Wait for the page to load
  await waitForTabLoad(tabId, 12000);

  // Small extra pause for JS-heavy pages
  await wait(800);

  if (!chrome.scripting) {
    console.error("[UniScout] chrome.scripting is undefined — reload extension!");
    return null;
  }

  return new Promise(resolve => {
    chrome.scripting.executeScript(
      { target: { tabId }, func: extractAll },
      results => {
        if (chrome.runtime.lastError) {
          console.warn("[UniScout] executeScript error:", chrome.runtime.lastError.message);
          resolve(null);
        } else if (!results || !results[0] || results[0].result === undefined) {
          console.warn("[UniScout] executeScript returned empty results for tab", tabId);
          resolve(null);
        } else {
          resolve(results[0].result);
        }
      }
    );
  });
}

/* ── Relevant sub-page discovery ───────────────────────────── */

function getRelevantSubpages(mainUrl, links) {
  let parsedMain;
  try { parsedMain = new URL(mainUrl); } catch (e) { return []; }
  const mainHost = parsedMain.hostname.replace("www.", "");

  const categories = [
    { keywords: ["admission", "apply", "eligibility", "merit", "entry-test", "requirement"] },
    { keywords: ["fee", "tuition", "cost", "charges", "semester-fee"] },
    { keywords: ["department", "faculty", "program", "academic", "school"] },
    { keywords: ["hostel", "accommodation", "housing", "dorm"] }
  ];

  const selected = new Set();

  for (const cat of categories) {
    if (selected.size >= 3) break;
    for (const link of links) {
      if (selected.size >= 3) break;
      try {
        const u = new URL(link.href);
        const linkHost = u.hostname.replace("www.", "");
        if (!linkHost.includes(mainHost) && !mainHost.includes(linkHost)) continue;
        if (u.pathname === "/" || u.pathname === parsedMain.pathname) continue;

        const href = link.href.toLowerCase();
        const text = (link.text || "").toLowerCase();
        if (cat.keywords.some(kw => href.includes(kw) || text.includes(kw))) {
          selected.add(link.href);
          break;
        }
      } catch (_) { /* bad URL */ }
    }
  }

  return Array.from(selected);
}

/* ── Data merging / deduplication ──────────────────────────── */

function mergeUniversityPages(pagesData) {
  const valid = pagesData.filter(Boolean);
  if (valid.length === 0) return null;
  if (valid.length === 1) return valid[0];

  const base = JSON.parse(JSON.stringify(valid[0]));

  const uniq = (a, b) =>
    [...new Set([...(a || []), ...(b || [])].map(s => String(s).trim()).filter(Boolean))];

  const mergeObj = (o1, o2, keys) => {
    const out = {};
    for (const k of keys) out[k] = uniq(o1 && o1[k], o2 && o2[k]);
    return out;
  };

  for (let i = 1; i < valid.length; i++) {
    const p = valid[i];
    base.admission   = uniq(base.admission,   p.admission);
    base.fees        = mergeObj(base.fees,        p.fees,        ["lines", "amounts"]);
    base.hostels     = uniq(base.hostels,     p.hostels);
    base.departments = uniq(base.departments, p.departments);
    base.schedule    = uniq(base.schedule,    p.schedule);
    base.scholarships= uniq(base.scholarships,p.scholarships);
    base.deadlines   = mergeObj(base.deadlines,   p.deadlines,   ["lines", "dates"]);
    base.contact     = mergeObj(base.contact,     p.contact,     ["lines", "emails", "phones"]);
    base.location    = uniq(base.location,    p.location);
    base.ranking     = uniq(base.ranking,     p.ranking);
    base.links       = uniq(base.links,       p.links);
  }

  base.meta.elapsedMs = valid.reduce((s, p) => s + ((p.meta && p.meta.elapsedMs) || 0), 0);
  return base;
}

function createEmptyResult(url) {
  let host = url;
  try { host = new URL(url).hostname; } catch (_) {}
  return {
    meta: { university: host, description: "Failed to load page content.", url, logo: null,
            extractedAt: new Date().toISOString(), elapsedMs: 0 },
    admission: [], fees: { lines: [], amounts: [] }, hostels: [], departments: [],
    schedule: [], scholarships: [], deadlines: { lines: [], dates: [] },
    contact: { lines: [], emails: [], phones: [] }, location: [], ranking: [], links: []
  };
}

/* ── Send progress (fire-and-forget, suppress errors) ──────── */

function reportProgress(status, percent) {
  try {
    chrome.runtime.sendMessage({ type: "CRAWL_PROGRESS", status, percent }, () => {
      void chrome.runtime.lastError; // suppress "receiving end does not exist"
    });
  } catch (_) { /* popup may be closed */ }
}

/* ── Message dispatcher ────────────────────────────────────── */

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {

  /* ── Single-page extraction (legacy) ── */
  if (msg.type === "EXTRACT") {
    if (!chrome.scripting) {
      sendResponse({ error: "chrome.scripting undefined. Reload the extension." });
      return true;
    }
    chrome.scripting.executeScript(
      { target: { tabId: msg.tabId }, func: extractAll },
      results => {
        if (chrome.runtime.lastError || !results || !results[0]) {
          sendResponse({ error: (chrome.runtime.lastError && chrome.runtime.lastError.message) || "Extraction failed." });
        } else {
          sendResponse(results[0].result);
        }
      }
    );
    return true;
  }

  /* ── Multi-university parallel crawl ── */
  if (msg.type === "MULTI_CRAWL") {
    (async () => {
      try {
        const urls = (msg.urls || []).map(u => {
          let s = u.trim();
          if (!/^https?:\/\//i.test(s)) s = "https://" + s;
          return s;
        }).filter(Boolean);

        if (urls.length === 0) {
          sendResponse({ error: "No valid URLs provided." });
          return;
        }

        const results = [];

        for (let i = 0; i < urls.length; i++) {
          const url = urls[i];
          reportProgress(`[${i + 1}/${urls.length}] Opening: ${url}`, Math.round((i / urls.length) * 85));

          let mainTabId = null;
          try {
            mainTabId = await openTab(url);
            const mainData = await scrapeTab(mainTabId);
            await closeTab(mainTabId);
            mainTabId = null;

            if (!mainData) {
              console.warn("[UniScout] No data for main page:", url);
              results.push(createEmptyResult(url));
              continue;
            }

            const subUrls = getRelevantSubpages(url, mainData.allHyperlinks || []);
            reportProgress(
              `[${i + 1}/${urls.length}] Crawling ${subUrls.length} subpage(s) for: ${mainData.meta.university}`,
              Math.round(((i + 0.4) / urls.length) * 85)
            );

            // Crawl subpages in parallel (max 3)
            const subResults = await Promise.all(
              subUrls.slice(0, 3).map(async subUrl => {
                let subTabId = null;
                try {
                  subTabId = await openTab(subUrl);
                  const d = await scrapeTab(subTabId);
                  return d;
                } catch (e) {
                  console.warn("[UniScout] Subpage failed:", subUrl, e.message);
                  return null;
                } finally {
                  if (subTabId !== null) await closeTab(subTabId);
                }
              })
            );

            const merged = mergeUniversityPages([mainData, ...subResults]);
            results.push(merged || createEmptyResult(url));

          } catch (e) {
            console.error("[UniScout] Error crawling:", url, e.message);
            if (mainTabId !== null) { try { await closeTab(mainTabId); } catch (_) {} }
            results.push(createEmptyResult(url));
          }
        }

        reportProgress("Crawl complete!", 100);

        sendResponse({
          meta: { totalSites: urls.length, timestamp: new Date().toISOString() },
          universities: results
        });

      } catch (err) {
        console.error("[UniScout] Critical crawl error:", err);
        sendResponse({ error: err.message || "Critical crawling engine error." });
      }
    })();

    return true; // Keep message channel open for async sendResponse
  }
});

// ============================================================
//  extractAll — injected into each page via chrome.scripting
//  IMPORTANT: This function runs in the PAGE context, not the
//  service worker. It must be completely self-contained.
// ============================================================
function extractAll() {
  try {
    const t0 = performance.now();
    const bodyText = document.body ? document.body.innerText : "";
    const lines = bodyText.split("\n").map(l => l.trim()).filter(l => l.length > 2);
    const lower = lines.map(l => l.toLowerCase());

    const uniq = arr => [...new Set((arr || []).filter(Boolean))];

    const scoreAndPick = (keywords, limit) => {
      const seen = new Set();
      const out = [];
      for (let i = 0; i < lines.length; i++) {
        const l = lower[i];
        if (keywords.some(kw => l.includes(kw)) && !seen.has(lines[i])) {
          seen.add(lines[i]);
          out.push(lines[i]);
          if (out.length >= limit) break;
        }
      }
      return out;
    };

    const admission = scoreAndPick([
      "admission", "apply now", "eligibility", "merit", "entry test",
      "last date", "application form", "admission criteria",
      "bs admission", "ms admission", "phd admission", "mba admission"
    ], 30);

    const fees = scoreAndPick([
      "fee", "tuition", "cost", "charges", "per semester",
      "annual fee", "registration fee", "per credit", "voucher",
      "fee structure", "dues", "financial"
    ], 25);

    const hostels = scoreAndPick([
      "hostel", "dormitory", "accommodation", "boys hostel", "girls hostel",
      "resident", "on-campus housing", "boarding", "mess"
    ], 20);

    const departments = scoreAndPick([
      "department", "faculty", "program", "school of", "college of",
      "institute of", "bachelor", "master", "bs ", "ms ", "phd",
      "be ", "bba", "mba", "llb", "mbbs", "d.pharm"
    ], 40);

    const schedule = scoreAndPick([
      "exam", "class schedule", "timetable", "semester", "calendar",
      "date sheet", "midterm", "final exam", "spring", "fall",
      "academic calendar", "class timing"
    ], 25);

    const scholarships = scoreAndPick([
      "scholarship", "financial aid", "stipend", "grant", "merit scholarship",
      "need-based", "hec", "fully funded", "bursary", "award"
    ], 25);

    const deadlines = scoreAndPick([
      "deadline", "last date", "due date", "apply by", "closing date",
      "registration closes", "form submission", "open until"
    ], 20);

    const contacts_raw = scoreAndPick([
      "@", "contact", "phone", "email", "call us", "reach us",
      "helpline", "whatsapp", "fax", "registrar", "office"
    ], 20);

    const locations = scoreAndPick([
      "address", "located", "campus", "road", "city", "karachi",
      "lahore", "islamabad", "rawalpindi", "peshawar", "quetta",
      "faisalabad", "multan", "hyderabad", "abbottabad", "sialkot"
    ], 15);

    const rankings = scoreAndPick([
      "ranking", "ranked", "qs ranking", "hec ranking", "world rank",
      "top university", "accredited", "recognized", "w4 category", "category w"
    ], 15);

    const emails     = uniq(bodyText.match(/[a-zA-Z0-9._%+\-]+@[a-zA-Z0-9.\-]+\.[a-z]{2,}/g) || []);
    const phones     = uniq(bodyText.match(/(\+92[\s\-]?\d{10}|\(?0\d{2,3}\)?[\s\-]?\d{6,8})/g) || []);
    const urls       = uniq((bodyText.match(/https?:\/\/[^\s"'<>]{8,80}/g) || []).slice(0, 15));
    const feeAmounts = uniq((bodyText.match(/(?:Rs\.?|PKR)\s?[\d,]+/gi) || []).slice(0, 20));
    const dates      = uniq((bodyText.match(/\b(\d{1,2}[\s\-\/]\w+[\s\-\/]\d{2,4}|\w+ \d{1,2},?\s?\d{4}|\d{4}-\d{2}-\d{2})\b/g) || []).slice(0, 20));

    const h1s = Array.from(document.querySelectorAll("h1"))
      .map(e => e.innerText.trim()).filter(Boolean);
    const metaDesc = (document.querySelector('meta[name="description"]') || {}).content || "";
    const logoEl   = document.querySelector('img[alt*="logo"], img[class*="logo"], header img');
    const logo     = logoEl ? logoEl.src : null;

    const allHyperlinks = Array.from(document.querySelectorAll("a"))
      .map(a => ({ text: (a.innerText || "").trim(), href: a.href }))
      .filter(l => l.href && (l.href.startsWith("http://") || l.href.startsWith("https://")));

    const elapsed = Math.round(performance.now() - t0);

    return {
      meta: {
        university: h1s[0] || document.title || window.location.hostname,
        description: metaDesc,
        url: window.location.href,
        logo,
        extractedAt: new Date().toISOString(),
        elapsedMs: elapsed
      },
      admission,
      fees:      { lines: fees, amounts: feeAmounts },
      hostels,
      departments,
      schedule,
      scholarships,
      deadlines: { lines: deadlines, dates },
      contact:   { lines: contacts_raw, emails, phones },
      location:  locations,
      ranking:   rankings,
      links:     urls,
      allHyperlinks
    };
  } catch (e) {
    return {
      meta: {
        university: (document && document.title) || "Unknown",
        description: "Extraction error: " + e.message,
        url: (window && window.location && window.location.href) || "",
        logo: null,
        extractedAt: new Date().toISOString(),
        elapsedMs: 0
      },
      admission: [], fees: { lines: [], amounts: [] }, hostels: [], departments: [],
      schedule: [], scholarships: [], deadlines: { lines: [], dates: [] },
      contact: { lines: [], emails: [], phones: [] }, location: [], ranking: [],
      links: [], allHyperlinks: []
    };
  }
}